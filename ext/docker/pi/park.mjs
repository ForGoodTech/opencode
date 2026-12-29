// A project switch releases the two shared RTP outputs before the next
// subscription. The server, event listeners, project jobs and Team stay up.
import {createConnection} from 'node:net';
import {endpoint} from './media.mjs';

const socket=createConnection(endpoint);
socket.setTimeout(10000,()=>socket.destroy(Error('Media release timed out')));
socket.on('error',err=>{
    if (!['ENOENT','ECONNREFUSED'].includes(err.code)) process.exitCode=1;
});
socket.on('connect',()=>socket.write('{"action":"park"}\n'));
let reply='';
socket.on('data',data=>{reply+=data;});
socket.on('end',()=>{if (reply!=='parked\n') process.exitCode=1;});
