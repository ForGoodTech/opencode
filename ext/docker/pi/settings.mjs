import {setTimeout as delay} from 'node:timers/promises';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { randomUUID } from 'node:crypto';

const socketPath = '/run/surestinfo-connections/github-mcp.sock';
const states = new Set(['connected','disabled','failed','needs_auth','needs_client_registration']);

// The native client uses a private loopback endpoint. Only the gateway
// authorizes the project UID and adds a PAT to requests for GitHub.
export async function github() {
    const key = randomUUID();
    const server = createServer((req,res)=>{
        if (req.headers.authorization!==key || req.headers.origin || req.url!=='/') return res.writeHead(403).end();
        const headers = {...req.headers};
        delete headers.authorization;
        const upstream = request({socketPath,method:req.method,headers}, reply=>{
            res.writeHead(reply.statusCode,reply.headers);
            reply.pipe(res);
            reply.on('error',()=>res.destroy());
        });
        upstream.on('error',()=>res.headersSent ? res.destroy() : res.writeHead(502).end());
        res.on('close',()=>upstream.destroy());
        req.pipe(upstream);
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    server.unref();
    return revision=>({type:'remote',url:'http://127.0.0.1:'+server.address().port+'/',oauth:false,
        headers:{Authorization:key,'X-SurestInfo-MCP-Revision':revision},timeout:6000});
}

export function configureMcp(options, config, git) {
    const mcp = options.mcp = {...options.mcp};
    const defaults = !config.permission && !config.tools && !config.agent?.build?.permission && !config.agent?.build?.tools;
    const grants = {};
    if (!Object.hasOwn(mcp,'playwright')) {
        mcp.playwright = {type:'local',command:['playwright-mcp','--headless','--isolated',
            '--executable-path','/usr/bin/chromium','--no-sandbox'],timeout:6000};
        grants['playwright_*'] = 'allow';
        // Playwright's Node-code tool would bypass OpenCode's shell policy.
        grants['playwright_browser_run_code*'] = 'deny';
    }
    if (!Object.hasOwn(mcp,'chrome_devtools')) {
        mcp.chrome_devtools = {type:'local',command:['chrome-devtools-mcp','--headless','--isolated',
            '--executablePath=/usr/bin/chromium','--chromeArg=--no-sandbox','--no-usage-statistics','--no-performance-crux'],timeout:30000};
        grants['chrome_devtools_*'] = 'allow';
    }
    if (!Object.hasOwn(mcp,'openai_docs')) {
        mcp.openai_docs = {type:'remote',url:'https://developers.openai.com/mcp',oauth:false,timeout:6000};
        grants['openai_docs_*'] = 'allow';
    }
    if (git && !Object.hasOwn(mcp,'github')) {
        mcp.github = git;
        grants['github_*'] = 'allow';
    }
    if (defaults && Object.keys(grants).length) {
        options.agent = {...options.agent,build:{...options.agent?.build,permission:{...options.agent?.build?.permission,...grants}}};
    }
}

function safeLabel(value) {
    return typeof value==='string' && !/[\x00-\x1f\x7f]/.test(value) ? value.slice(0,160) : undefined;
}

// OpenCode v2 returns before its MCP catalog is populated. Bound the
// initial wait so an unavailable optional integration cannot block a turn.
export async function catalog(api,signal) {
    const end=Date.now()+15000;
    let statuses=await api('/mcp');
    while (Date.now()<end && (!statuses.length || statuses.some(item=>item.status.status==='pending'))) {
        await delay(250,undefined,{signal});
        statuses=await api('/mcp');
    }
    return statuses;
}

export async function settings(api, {action}, model, emit, options, signal) {
    if (action==='mcp') {
        const statuses=await catalog(api,signal);
        for (const {name,status:info} of statuses) {
            if (!/^[a-zA-Z0-9_-]{1,80}$/.test(name) || name.startsWith('si_')) continue;
            emit({kind:'mcp',name,state:states.has(info?.status) ? info.status : 'unchecked'});
        }
        return;
    }
    const slash = model.indexOf('/');
    const provider = model.slice(0,slash);
    const id = model.slice(slash+1);
    const [health,registry,models]=await Promise.all([api('/info'),api('/provider').catch(()=>[]),api('/model').catch(()=>[])]);
    const source=registry.find(item=>item.id===provider) || options?.provider?.[provider];
    const entry=models.find(item=>item.providerID===provider && item.id===id) || source?.models?.[id];
    const cost=Array.isArray(entry?.cost) ? entry.cost[0] : entry?.cost;
    const rates=Object.fromEntries(Object.entries({input:cost?.input,output:cost?.output,
        cacheRead:cost?.cache?.read ?? cost?.cache_read,cacheWrite:cost?.cache?.write ?? cost?.cache_write})
        .filter(([,value])=>Number.isFinite(value) && value>=0));
    emit({kind:'settings',model,version:safeLabel(health?.version),provider:safeLabel(source?.name),
        name:safeLabel(entry?.name),context:Number.isSafeInteger(entry?.limit?.context) ? entry.limit.context : undefined,
        rates:Object.values(rates).some(value=>value>0) ? rates : undefined});
}
