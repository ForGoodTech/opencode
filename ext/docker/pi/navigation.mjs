// Persistent stdin belongs to one gateway channel and one Unix project UID.
// Reopen the native database for each read so migration/replacement and WAL
// commits become visible. Never store credentials or run the model server.
import { DatabaseSync } from 'node:sqlite';
import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { park } from './park.mjs';
import { history, transcript } from './turns.mjs';

const file = join(process.env.HOME,'.local/share/opencode/opencode.db');
const emit = frame => process.stdout.write(JSON.stringify(frame)+'\n');
const roots = "parent_id IS NULL AND (title <> 'SurestInfo Team' OR permission IS NULL)";

// An existing file can outlive a crashed worker. Probe the private
// listener without submitting a request or starting a native server.
function listening() {
    return new Promise(resolve=>{
        const socket=createConnection(join(tmpdir(),'surestinfo-opencode.sock'));
        socket.setTimeout(500,()=>socket.destroy(Error('timeout')));
        socket.on('error',()=>resolve(false));
        socket.on('connect',()=>{socket.end();resolve(true);});
    });
}

function text(kind, value) {
    const chars = Array.from(value);
    for (let i=0; i<chars.length; i+=1800) {
        emit({kind,text:chars.slice(i,i+1800).join(''),...(kind==='intermediate' && i ? {continued:true} : {})});
    }
}

function read(session) {
    if (!existsSync(file)) {
        if (session) throw Error();
        return;
    }
    const db = new DatabaseSync(file,{readOnly:true});
    try {
        db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1000; BEGIN');
        const modern=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='session_v2'").get();
        const table=modern ? 'session_v2' : 'session';
        if (!session) {
            const query = db.prepare('SELECT id,title,time_created FROM '+table+' WHERE '+roots+
                ' ORDER BY time_updated DESC,id DESC LIMIT 100');
            for (const row of query.iterate()) {
                emit({kind:'session',session:row.id,title:(row.title||'Untitled').slice(0,250),createdAt:Math.floor(row.time_created/1000)});
            }
            return;
        }
        if (!db.prepare('SELECT id FROM '+table+' WHERE id=? AND '+roots).get(session)) throw Error();
        if (modern) {
            const messages=db.prepare(`SELECT id,type,json_extract(data,'$.text') text,
                json_extract(data,'$.agent') agent,json_extract(data,'$.outcome') outcome,
                json_extract(data,'$.finish') finish,json_extract(data,'$.time.completed') completed,
                json_extract(data,'$.tokens.output') output,json_type(data,'$.error') error,
                json_array_length(data,'$.files') attachments
                FROM session_message WHERE session_id=? ORDER BY seq DESC LIMIT 100`);
            const parts=db.prepare(`SELECT type,CASE WHEN type='text' THEN json_extract(data,'$.text') END text,
                json_extract(data,'$.name') name,json_extract(data,'$.state.status') status
                FROM session_part WHERE message_id=? AND session_id=? AND type IN ('text','tool') ORDER BY ordinal`);
            const rows=messages.all(session).reverse().map(row=>({...row,
                time:{completed:row.completed},tokens:{output:row.output},files:Array(row.attachments||0).fill(null),
                content:parts.all(row.id,session).map(part=>({...part,state:{status:part.status}}))}));
            history(transcript(rows),emit,text,rows.at(-1)?.id);
            return;
        }
        const messages = db.prepare('SELECT id,data FROM message WHERE session_id=? ORDER BY time_created DESC,id DESC LIMIT 100');
        // Avoid loading base64 images, tool payloads and reasoning from large histories.
        const parts = db.prepare(`SELECT json_extract(data,'$.type') type,
            CASE WHEN json_extract(data,'$.type')='text' THEN json_extract(data,'$.text') END text,
            json_extract(data,'$.tool') tool,json_extract(data,'$.state.status') status,
            json_extract(data,'$.synthetic') synthetic,json_extract(data,'$.ignored') ignored,
            json_extract(data,'$.mime') mime FROM part WHERE message_id=? AND session_id=? ORDER BY id`);
        const rows = messages.all(session).reverse().map(row=>({
            info:{...JSON.parse(row.data),id:row.id},
            parts:parts.all(row.id,session).map(part=>({...part,state:{status:part.status}}))
        }));
        history(rows,emit,text);
    } finally {
        db.close();
    }
}

for await (const line of createInterface({input:process.stdin})) {
    try {
        const request=JSON.parse(line);
        if (request.park) await park();
        else {
            if (request.probe) emit({kind:'probe',warm:await listening()});
            read(request.session);
        }
        emit({kind:'done'});
    } catch {
        emit({kind:'unavailable'});
    }
}
