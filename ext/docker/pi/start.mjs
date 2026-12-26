import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { execute } from './api.mjs';

// One request per disposable container. Only the JSON event stream crosses
// stdout. Both the server and its credentials stay inside the container.
const base = 'http://127.0.0.1:4096';
let server;
try {
    let input = '';
    for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk;
    const {request, config} = JSON.parse(input);
    const {allowedModels = [config.model]} = config;
    delete config.allowedModels;
    if (!Array.isArray(allowedModels) || !allowedModels.includes(config.model) ||
        allowedModels.length > 20 || !allowedModels.every(m => typeof m === 'string' && m.includes('/') && m.length <= 200)) throw Error();
    if (request.model) {
        if (!allowedModels.includes(request.model)) throw Error();
        config.model = request.model;
    }
    if (request.type === 'oc.list') console.log(JSON.stringify({kind:'models', models:allowedModels}));
    // There is no approval UI in this client. Disable interactive tools.
    config.permission = {'*':'deny', read:'allow', glob:'allow', grep:'allow', list:'allow',
        ...config.permission, question:'deny', external_directory:'deny'};
    config.share = 'disabled';
    if (Object.values(config.permission).includes('ask')) throw Error();
    server = spawn('opencode', ['serve', '--hostname', '127.0.0.1', '--port', '4096'], {
        env: {...process.env, OPENCODE_CONFIG_CONTENT:JSON.stringify(config)}, stdio:'ignore'
    });
    let ready = false;
    for (let i=0; i<240; i++) {
        if (server.exitCode !== null) throw Error();
        const health = await fetch(base+'/global/health').then(r=>r.json()).catch(()=>null);
        if (health?.healthy) { ready = true; break; }
        await delay(250);
    }
    if (!ready) throw Error();
    await execute(base, request, config.model, data=>console.log(JSON.stringify(data)));
    console.log('{"kind":"done"}');
} catch {
    process.exitCode = 1;
} finally {
    server?.kill('SIGKILL');
}
