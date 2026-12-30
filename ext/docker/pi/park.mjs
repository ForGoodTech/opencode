// A project switch releases the two shared RTP outputs before the next
// subscription. The server, event listeners, project jobs and Team stay up.
import {createConnection} from 'node:net';
import {fileURLToPath} from 'node:url';
import {endpoint} from './media.mjs';

export function park() {
    return new Promise((resolve,reject)=>{
        const socket=createConnection(endpoint);
        socket.setTimeout(10000,()=>socket.destroy(Error('Media release timed out')));
        socket.on('error',err=>{
            if (['ENOENT','ECONNREFUSED'].includes(err.code)) resolve();
            else reject(err);
        });
        socket.on('connect',()=>socket.write('{"action":"park"}\n'));
        let reply='';
        socket.on('data',data=>{reply+=data;});
        socket.on('end',()=>reply==='parked\n' ? resolve() : reject(Error('Media release failed')));
    });
}

if (process.argv[1]===fileURLToPath(import.meta.url)) await park();
