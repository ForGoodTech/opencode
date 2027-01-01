import {fileURLToPath} from 'node:url';
import { tmpdir } from 'node:os';
import {idle} from './idle.mjs';
import {rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
// One authenticated native server per project home. Docker exec is the
// only ingress. No ports or configuration files are exposed to the host.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { execute } from './api.mjs';
import {Refusal} from './team-store.mjs';
import {endpoint} from './team-tools.mjs';
import {team} from './team.mjs';
import {images} from './image.mjs';
import {inspection} from './inspection.mjs';
import {captureVideos} from './saved-video.mjs';
import {media} from './media.mjs';
import {capturePresentation,presentationFile} from './presentation.mjs';
import { prepare } from './config.mjs';
import { configureMcp, github } from './settings.mjs';

const platform = process.env.SURESTINFO_PLATFORM==='1';
const connections = platform && process.env.SURESTINFO_CONNECTIONS==='1';
const writes = platform && process.env.SURESTINFO_APP_WRITES==='1';
const project = writes && process.env.SURESTINFO_PROJECT_BUILD==='1';
const port = process.env.SURESTINFO_PORT || '4096';
const base = 'http://127.0.0.1:'+port;
const frame = process.env.CAMERA_LATEST_FRAME_PATH;
const camera = platform && frame?.startsWith(join(tmpdir(),'camera')+'/') ? join(tmpdir(),'camera-instructions.md') : '';
if (camera) writeFileSync(camera,`For live camera analysis, use the read tool on ${frame} when a frame is available.\n`,{mode:0o600});
let headers;
let server;
let current;
let busy = false;
let teamSession;

async function healthy() {
    if (!server || server.exitCode !== null || server.signalCode !== null) return false;
    return fetch(base+'/global/health', {headers, signal:AbortSignal.timeout(1500)})
        .then(res=>res.ok && res.json()).then(body=>!!body.healthy).catch(()=>false);
}

async function stop() {
    const child = server;
    server = undefined;
    if (!child || child.exitCode !== null || child.signalCode !== null || !child.pid) return;
    const exited = once(child, 'exit');
    // The npm launcher can spawn a second process. Signal the whole
    // dedicated group so a replacement cannot inherit a stale server.
    function terminate(signal) {
        try { process.kill(-child.pid, signal); }
        catch (err) { if (err.code !== 'ESRCH') throw err; }
    }
    terminate('SIGTERM');
    const timer = setTimeout(()=>terminate('SIGKILL'), 3000);
    await exited;
    clearTimeout(timer);
}

async function ready(options, signal) {
    const config = JSON.stringify(options);
    if (current === config && await healthy()) return true;
    await stop();
    signal.throwIfAborted();
    current = config;
    const password = randomBytes(32).toString('hex');
    headers = {authorization:'Basic '+Buffer.from('opencode:'+password).toString('base64')};
    server = spawn('opencode', ['serve','--hostname','127.0.0.1','--port',port], {
        env:{...process.env, OPENCODE_SERVER_USERNAME:'opencode', OPENCODE_SERVER_PASSWORD:password,
            OPENCODE_CONFIG_CONTENT:config}, stdio:'ignore', detached:true
    });
    await once(server,'spawn');
    const deadline = Date.now()+60000;
    while (Date.now() < deadline && server.exitCode === null && server.signalCode === null) {
        signal.throwIfAborted();
        if (await healthy()) return false;
        await delay(200);
    }
    await stop();
    throw Error('startup');
}

// Formation remains tool-free. Member tools are active for exactly one
// assignment and cannot inherit the ordinary Build agent's permissions.
async function ask({model,options,tools},text,signal,task) {
    const member=tools && task;
    const agent=!member ? 'surestinfo-team' : task.publisher ? 'surestinfo-publisher' : 'surestinfo-member';
    const permissions=member ? ['si_team_read','si_team_write','si_team_source','si_team_video'] : [];
    if (member && task.publisher) permissions.push('si_team_publish');
    await ready(options,signal);
    let answer = '';
    let fault;
    try {
        if (member) bridge.open(task);
        await execute(base,{type:'oc.prompt',agent,text},model,event=>{
            if (event.kind==='created') teamSession=event.session;
            if (event.kind==='text') answer+=event.text;
            if (event.kind==='fault') fault=event.code;
        },{headers,signal,team:true,permissions});
        if (fault) throw new Refusal(['balance','402'].includes(fault)
            ? 'Provider balance is empty (HTTP 402). Check billing before retrying.'
            : 'OpenCode could not complete this task. Check the selected model and provider.');
        return answer.slice(0,24000);
    } catch(error) {
        if (error.message==='abort failed') await stop();
        throw error;
    } finally {
        if (member) bridge.close();
        if (teamSession) await fetch(base+'/session/'+encodeURIComponent(teamSession),{
            method:'DELETE',headers,signal:AbortSignal.timeout(3000)
        }).then(res=>res.body?.cancel()).catch(()=>{});
        teamSession=undefined;
    }
}

const coordinator = team(process.cwd(),ask,()=>!busy);
const clock = setInterval(()=>coordinator.tick().catch(()=>coordinator.stop()),500);
clock.unref();

async function command(request,config,signal,emit) {
    let reply;
    try { reply = await coordinator.handle(request,config,signal); }
    catch(error) {
        reply = {error:error instanceof Refusal ? error.message :
            'Team action failed. Refresh status and check the project storage before retrying.'};
    }
    // Integrity evidence stays in the project. The browser displays paths and outcomes.
    const chars = Array.from(JSON.stringify(reply,(key,value)=>key==='hashes' ? undefined : value));
    for (let i=0; i<chars.length; i+=1600) emit({kind:'team',text:chars.slice(i,i+1600).join('')});
}

async function serve(line, emit, controller) {
    const {signal}=controller;
    let input;
    try {
        input=JSON.parse(line);
        if (input.local===true && input.request.type==='oc.list') {
            const {model,models}=prepare(input);
            emit({kind:'runtime',state:'running',settings:true,workspace:true,files:true,team:true,rewind:true,platform,events:platform,connections,writes});
            emit({kind:'models',models});
            return emit({kind:'model',model});
        }
    } catch {return emit({kind:'fault',code:'settings'});}
    if (!input?.request) return emit({kind:'fault',code:'settings'});
    if (busy) return emit({kind:'fault', code:'busy'});
    busy = true;
    let stage = 'settings';
    const prompt=input.request.type==='oc.prompt';
    const deadline=prompt && Number.isSafeInteger(input.deadline) ? input.deadline-Date.now() : 20*60*1000;
    const timer=setTimeout(()=>controller.abort(prompt?'turn-deadline':'cancelled'),Math.min(20*60*1000,Math.max(0,deadline)));
    let saved;
    try {
        const {model, models, options} = prepare(input);
        let tools=false;
        if (platform) {
            options.plugin=[...(options.plugin||[]),new URL('./tool-previews.mjs',import.meta.url).href];
            // Honor explicit operator permission and tool policy.
            if (!input.config.permission && !options.tools) inspect?.(options);
            options.instructions = [...(options.instructions||[]),fileURLToPath(new URL('./runtime.md',import.meta.url))];
            if (camera) options.instructions.push(camera);
            if (writes && options.permission.edit===undefined && !options.agent?.build?.permission) {
                const full = project && options.permission.bash===undefined &&
                    input.config.permission?.['*']===undefined && !options.tools && !options.agent?.build?.tools;
                if (full) options.instructions.push(fileURLToPath(new URL('./project.md',import.meta.url)));
                options.plugin = [...(options.plugin||[]),new URL(full?'./build.mjs':'./scoped.mjs',import.meta.url).href];
                options.agent = {...options.agent,build:{...options.agent?.build,permission:{
                    // 1.2.27 filters GPT's apply_patch separately from write/edit.
                    // The patch tool then checks every changed path against edit.
                    ...(options.permission.apply_patch===undefined ? {apply_patch:'allow'} : {}),
                    ...(full ? {bash:'allow',external_directory:{'/opt/surestinfo/examples/*':'allow'}} : {}),
                    edit:full ? 'allow' : {'*':'deny','app-surface/*':'allow',[process.cwd().slice(1)+'/app-surface/*']:'allow',
                        [presentationFile]:'allow',[process.cwd().slice(1)+'/'+presentationFile]:'allow'}
                }}};
                pictures?.configure(options,input.request,signal);
                if (!input.config.permission && !options.tools && !options.agent.build.tools && !options.mcp?.si_team) {
                    bridge.configure(options);
                    tools=true;
                }
            }
        }
        // Session rules reject execution. The native agent rules additionally
        // remove tools from the model request, even when chat allows them.
        options.agent = {...options.agent,'surestinfo-team':{
            mode:'subagent',hidden:true,permission:{'*':'deny'}
        }};
        configureMcp(options,input.config,git && input.githubRevision ? git(input.githubRevision) : undefined);
        if (input.request.type==='oc.team') {
            await command(input.request,{model,options,tools},signal,emit);
            return;
        }
        if (coordinator.running && (!['oc.list','oc.settings'].includes(input.request.type) || current!==JSON.stringify(options))) {
            return emit({kind:'fault',code:'busy'});
        }
        stage = 'startup';
        const reused = await ready(options, signal);
        signal.throwIfAborted();
        emit({kind:'runtime', state:'running', reused, settings:true, workspace:true, files:true, team:true, rewind:true, platform, events:platform, connections, writes});
        if (input.request.type === 'oc.list') emit({kind:'models', models});
        stage = 'request';
        const present=platform && writes && input.request.type==='oc.prompt' && input.request.agent==='build'
            ? capturePresentation() : null;
        if (platform && writes && prompt && input.request.agent==='build') saved=captureVideos();
        let failed=false;
        await execute(base, input.request, model, frame=>{
            if (frame.kind==='fault') failed=true;
            // A reconnect can list threads while a scheduled member runs.
            if (frame.kind==='session' && frame.session===teamSession) return;
            emit(frame);
        }, {headers, signal});
        signal.throwIfAborted();
        if (present && !failed) {
            stage='presentation';
            await present();
        }
    } catch (err) {
        if (err.message === 'abort failed') await stop();
        const code=signal.reason==='turn-deadline' ? 'turn-deadline' : signal.aborted ? 'cancelled' : stage;
        const files=code==='turn-deadline' && saved ? saved() : undefined;
        emit({kind:'fault',code,savedVideos:files});
    } finally {
        clearTimeout(timer);
        pictures?.reset();
        busy = false;
    }
}

process.umask(0o077);
// The managed launcher holds this UID's exclusive lock. A hard worker
// failure can leave behind socket names that prevent a fresh listener.
if (process.env.SURESTINFO_PORT) {
    for (const file of ['opencode-media.sock','surestinfo-opencode.sock']) rmSync(tmpdir()+'/'+file,{force:true});
}
const inspect = platform ? await inspection() : null;
const git = connections ? await github() : null;
const bridge = writes ? await endpoint() : null;
const pictures = writes && process.env.SURESTINFO_IMAGES==='1' ? await images() : null;
const shutdown = platform ? media() : null;
const listener = createServer(socket=>{
    socket.on('error', ()=>{});
    const emit = obj=>{
        if (!socket.destroyed) socket.write(JSON.stringify(obj)+'\n');
    };
    const controller = new AbortController();
    const lines = createInterface({input:socket});
    lines.on('error',()=>socket.destroy());
    lines.once('line', line=>{
        lines.on('line', next=>{
            if (next==='cancel') controller.abort('cancelled');
            if (next==='deadline') controller.abort('turn-deadline');
        });
        serve(line,emit,controller).finally(()=>{
            socket.end('{"kind":"done"}\n');
        });
    });
});
listener.listen(tmpdir()+'/surestinfo-opencode.sock');
if (process.env.SURESTINFO_PORT) {
    setInterval(()=>{
        if (!busy && !coordinator.running && !coordinator.scheduled && idle(server?.pid)) close();
    },5000).unref();
}
process.once('SIGTERM',close);
async function close() {
    clearInterval(clock);
    coordinator.stop();
    listener.close();
    await shutdown?.();
    await stop();
    process.exit(0);
}
