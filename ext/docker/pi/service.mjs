import { tmpdir } from 'node:os';
// One authenticated native server per project container. Docker exec is the
// only ingress. No ports or configuration files are exposed to the host.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { execute } from './api.mjs';
import { prepare } from './config.mjs';

const base = 'http://127.0.0.1:4096';
let headers;
let server;
let current;
let busy = false;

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
    server = spawn('opencode', ['serve','--hostname','127.0.0.1','--port','4096'], {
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

async function serve(line, emit, signal) {
    if (busy) return emit({kind:'fault', code:'busy'});
    busy = true;
    let stage = 'settings';
    try {
        const input = JSON.parse(line);
        const {model, models, options} = prepare(input);
        stage = 'startup';
        const reused = await ready(options, signal);
        signal.throwIfAborted();
        emit({kind:'runtime', state:'running', reused, workspace:true, files:true});
        if (input.request.type === 'oc.list') emit({kind:'models', models});
        stage = 'request';
        await execute(base, input.request, model, emit, {headers, signal});
    } catch (err) {
        if (err.message === 'abort failed') await stop();
        const code = signal.aborted ? 'cancelled' : stage;
        emit({kind:'fault', code});
    } finally {
        busy = false;
    }
}

process.umask(0o077);
const listener = createServer(socket=>{
    socket.on('error', ()=>{});
    const emit = obj=>{
        if (!socket.destroyed) socket.write(JSON.stringify(obj)+'\n');
    };
    const controller = new AbortController();
    const lines = createInterface({input:socket});
    lines.once('line', line=>{
        const timer = setTimeout(()=>controller.abort(), 20*60*1000);
        lines.on('line', next=>{ if (next === 'cancel') controller.abort(); });
        serve(line, emit, controller.signal).finally(()=>{
            clearTimeout(timer);
            socket.end('{"kind":"done"}\n');
        });
    });
});
listener.listen(tmpdir()+'/surestinfo-opencode.sock');
process.once('SIGTERM', async ()=>{
    listener.close();
    await stop();
    process.exit(0);
});
