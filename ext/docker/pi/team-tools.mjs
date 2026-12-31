// Private, per-project MCP endpoint. The coordinator owns the active grant.
// A tool can only stage work during that run. Nothing is committed over HTTP.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {Refusal,requireValue} from './team-store.mjs';
import {videoTimeout} from './team-media.mjs';

function tool(name,description,...fields) {
    const required=['run',...fields];
    return {name,description:description+' Supply the current run ID.',inputSchema:{
        type:'object',additionalProperties:false,required,
        properties:Object.fromEntries(required.map(key=>[key,{type:'string'}]))
    }};
}

const tools=[
    tool('source','Read a current public earthquake GeoJSON feed from USGS or EMSC. Use only for an assignment requesting public seismic data.','url'),
    tool('video','Render a short narrated MP4 using local Kokoro speech and FFmpeg. Supply factual title and narration.','title','narration'),
    tool('read','Read a UTF-8 input using an exact project-relative path from the assignment.','path'),
    tool('publish','Stage an app file for the designated publisher. Use a path relative to app-surface and complete content.','path','content'),
    tool('write','Stage a UTF-8 deliverable in your own results. Use a simple filename and complete content.','name','content')
];

export async function endpoint() {
    const token=randomUUID();
    let current;
    const server=createServer(async (req,res)=>{
        if (req.headers.authorization!==token || req.headers.origin || req.url!=='/') return res.writeHead(403).end();
        if (req.method!=='POST') return res.writeHead(405).end();
        try {
            let raw='';
            for await (const chunk of req.setEncoding('utf8')) {
                raw+=chunk;
                if (raw.length>3*1024*1024) throw Error();
            }
            const {id,method,params}=JSON.parse(raw);
            if (id===undefined) return res.writeHead(202).end();
            const reply={jsonrpc:'2.0',id};
            if (method==='initialize') reply.result={protocolVersion:'2025-03-26',capabilities:{tools:{}},
                serverInfo:{name:'team',version:'1'}};
            else if (method==='tools/list') reply.result={tools};
            else if (method==='ping') reply.result={};
            else if (method==='tools/call') {
                try {
                    const task=current;
                    requireValue(task && !task.signal.aborted && params?.arguments?.run===task.id,'Inactive Team run.');
                    const text=await task.call(params.name,params.arguments);
                    reply.result={content:[{type:'text',text}]};
                } catch (error) {
                    reply.result={isError:true,content:[{type:'text',text:error instanceof Refusal ?
                        error.message : 'Team tool failed. Check the input and file size.'}]};
                }
            } else reply.error={code:-32601,message:'Unknown method'};
            res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(reply));
        } catch {res.writeHead(400).end();}
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    server.unref();
    return {
        configure(options) {
            options.mcp={...options.mcp,si_team:{type:'remote',url:'http://127.0.0.1:'+server.address().port+'/',
                headers:{Authorization:token},timeout:videoTimeout+5000,oauth:false}};
            options.permission['si_team_*']='deny';
            options.agent={...options.agent,'surestinfo-member':{mode:'subagent',hidden:true,
                permission:{'*':'deny',si_team_read:'allow',si_team_write:'allow',si_team_source:'allow',si_team_video:'allow'}},
                'surestinfo-publisher':{mode:'subagent',hidden:true,
                    permission:{'*':'deny',si_team_read:'allow',si_team_write:'allow',si_team_source:'allow',si_team_video:'allow',si_team_publish:'allow'}}};
        },
        open(task) {current=task;},
        close() {current=undefined;}
    };
}
