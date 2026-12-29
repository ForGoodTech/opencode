// Integration with the pinned binary. No real inference service or keys needed.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

const home = await mkdtemp(join(tmpdir(),'si-oc-'));
const mock = createServer(async (req,res)=>{
    req.resume();
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    for (const [delta,finish_reason] of [[{role:'assistant',content:'Hello'},null],[{content:' world!'},null],[{},'stop']]) {
        await delay(250);
        res.write('data: '+JSON.stringify({id:'test',model:'local',created:1234,
            object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}]})+'\n\n');
    }
    res.end('data: [DONE]\n\n');
});
mock.listen(0,'127.0.0.1');
await once(mock,'listening');
const config = {
    model:'test/local',small_model:'test/local',enabled_providers:['test'],
    provider:{test:{npm:'@ai-sdk/openai-compatible',name:'Mock',
        options:{baseURL:'http://127.0.0.1:'+mock.address().port+'/v1',apiKey:'fixture'},
        models:{local:{name:'Local'}}}}
};
async function run(request, success=true) {
    const proc = spawn(process.execPath,[fileURLToPath(new URL('../docker/pi/start.mjs',import.meta.url))],{
        cwd:home,timeout:90000,env:{PATH:process.env.PATH,HOME:home,OPENCODE_DISABLE_AUTOUPDATE:'true',
            OPENCODE_DISABLE_MODELS_FETCH:'true',OPENCODE_DISABLE_DEFAULT_PLUGINS:'true'}
    });
    let output='';
    proc.stdout.setEncoding('utf8').on('data',s=>{ output+=s; });
    proc.stdin.end(JSON.stringify({config,request}));
    const [code] = await once(proc,'close');
    assert.equal(code,success ? 0 : 1);
    if (!success) return;
    const events = output.trim().split('\n').map(line=>JSON.parse(line));
    assert.equal(events.at(-1).kind,'done');
    return events;
}
try {
    await run({type:'oc.prompt',model:'unknown/model',text:'test'},false);
    const events = await run({type:'oc.prompt',model:'test/local',text:'test'});
    const session = events.find(e=>e.kind==='created').session;
    assert.ok(events.some(e=>e.kind==='activity' && e.sequence>0));
    assert.equal(events.find(e=>e.kind==='text').text,'Hello world!');
    assert.ok((await run({type:'oc.list'})).some(e=>e.session===session));
    await run({type:'oc.prompt',session,text:'continue'});
    const history = await run({type:'oc.history',session});
    assert.deepEqual(history.filter(e=>e.kind==='text').map(e=>e.text),['test','Hello world!','continue','Hello world!']);
    console.log('OpenCode native streaming, listing, resume and history passed');
} finally {
    mock.close();
    await rm(home,{recursive:true,force:true});
}
