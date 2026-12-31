import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { prepare } from './config.mjs';
import { execute } from './api.mjs';
import { configureMcp } from './settings.mjs';

// One request per disposable container. Only the JSON event stream crosses
// stdout. Both the server and its credentials stay inside the container.
const base = 'http://127.0.0.1:4096';
let server;
try {
    let input = '';
    for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk;
    const {request, config} = JSON.parse(input);
    const {models, options, model} = prepare({request, config});
    configureMcp(options,config);
    if (request.type === 'oc.list') console.log(JSON.stringify({kind:'models', models}));
    options.model = model;
    server = spawn('opencode', ['serve', '--hostname', '127.0.0.1', '--port', '4096'], {
        env: {...process.env, OPENCODE_CONFIG_CONTENT:JSON.stringify(options)}, stdio:'ignore'
    });
    let ready = false;
    for (let i=0; i<240; i++) {
        if (server.exitCode !== null) throw Error();
        const health = await fetch(base+'/global/health').then(r=>r.json()).catch(()=>null);
        if (health?.healthy) { ready = true; break; }
        await delay(250);
    }
    if (!ready) throw Error();
    if (request.type === 'oc.list') console.log(JSON.stringify({kind:'runtime',state:'running',settings:true}));
    await execute(base, request, model, data=>console.log(JSON.stringify(data)));
    console.log('{"kind":"done"}');
} catch {
    process.exitCode = 1;
} finally {
    server?.kill('SIGKILL');
}
