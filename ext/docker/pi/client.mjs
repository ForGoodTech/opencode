import { tmpdir } from 'node:os';
// Forward a single request and optional cancellation from docker exec.
import { createConnection } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

async function connect() {
    for (let i=0; i<100; i++) {
        const socket = createConnection(tmpdir()+'/surestinfo-opencode.sock');
        const ready = await once(socket, 'connect').catch(()=>false);
        if (ready) return socket;
        await delay(50);
    }
    throw Error('service unavailable');
}

const socket = await connect();
socket.on('error', ()=>process.exitCode=1);
socket.on('close', ()=>process.stdin.destroy());
socket.pipe(process.stdout);
process.stdin.pipe(socket, {end:false});
