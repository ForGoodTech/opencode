// A project-scoped metadata tool. Open directories by descriptor, refuse
// traversal through symlinks and report links without following them.
import * as fs from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';

const flags=fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW;
const hidden=value=>value.startsWith('.') || /[\\\x00-\x1f\x7f]/.test(value);
export function directory(path='.',cursor='') {
    if (typeof path!=='string' || path.length>2048 || typeof cursor!=='string' || cursor.length>255) throw Error();
    const parts=path==='.' ? [] : path.split('/');
    if (parts.length>64 || parts.some(part=>!part || hidden(part) || Buffer.byteLength(part)>255)) throw Error();
    let fd=fs.openSync('.',flags);
    try {
        for (const part of parts) {
            const next=fs.openSync(join('/proc/self/fd/'+fd,part),flags);
            fs.closeSync(fd);
            fd=next;
        }
        const root='/proc/self/fd/'+fd;
        const entries=[];
        for (const name of fs.readdirSync(root).sort()) {
            if (hidden(name) || name<=cursor) continue;
            const status=fs.lstatSync(join(root,name),{throwIfNoEntry:false});
            if (!status) continue;
            if (entries.length===50) return {entries,next:entries.at(-1).name};
            const type=status.isDirectory() ? 'directory' : status.isFile() ? 'file' : status.isSymbolicLink() ? 'link' : 'other';
            entries.push({name,type,mode:(status.mode&0o7777).toString(8).padStart(4,'0'),links:status.nlink,
                uid:status.uid,gid:status.gid,size:status.size,modified:status.mtime.toISOString()});
        }
        return {entries};
    } finally {fs.closeSync(fd);}
}

const tool={
    name:'directory',
    description:'Read project directory metadata like ls -l. Shows visible entries with permissions, owner IDs, size and modification time. Use a project-relative directory or ".". If a next cursor is returned, pass it to list the next entries.',
    inputSchema:{type:'object',additionalProperties:false,properties:{path:{type:'string'},cursor:{type:'string'}}}
};

export async function inspection() {
    const token=randomUUID();
    const server=createServer(async (req,res)=>{
        if (req.headers.authorization!==token || req.headers.origin || req.url!=='/') return res.writeHead(403).end();
        if (req.method!=='POST') return res.writeHead(405).end();
        try {
            let raw='';
            for await (const chunk of req.setEncoding('utf8')) {
                raw+=chunk;
                if (raw.length>16384) throw Error();
            }
            const {id,method,params}=JSON.parse(raw);
            if (id===undefined) return res.writeHead(202).end();
            const reply={jsonrpc:'2.0',id};
            if (method==='initialize') reply.result={protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'inspection',version:'1'}};
            else if (method==='tools/list') reply.result={tools:[tool]};
            else if (method==='ping') reply.result={};
            else if (method==='tools/call' && params?.name===tool.name) {
                try {
                    const {path,cursor}=params.arguments||{};
                    reply.result={content:[{type:'text',text:JSON.stringify(directory(path,cursor))}]};
                } catch {
                    reply.result={isError:true,content:[{type:'text',text:'Choose a readable project directory. Hidden and linked directories are outside this tool’s scope.'}]};
                }
            } else reply.error={code:-32601,message:'Unknown method'};
            res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(reply));
        } catch {res.writeHead(400).end();}
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    server.unref();
    return options=>{
        if (options.mcp?.si_inspect!==undefined || options.permission.si_inspect_directory!==undefined) return;
        options.mcp={...options.mcp,si_inspect:{type:'remote',url:'http://127.0.0.1:'+server.address().port+'/',
            headers:{Authorization:token},timeout:5000,oauth:false}};
        options.permission.si_inspect_directory='allow';
    };
}
