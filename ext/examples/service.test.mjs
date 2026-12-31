// Native integration test. Inference stays on loopback and uses no real key.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {copyFile,mkdtemp,readdir,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

const home = await mkdtemp(join(tmpdir(),'si-test-'));
const studio=process.argv.includes('--studio');
const env = {SURESTINFO_PROJECT_BUILD:studio?'1':'0',SURESTINFO_IMAGES:'1',SURESTINFO_PLATFORM:'1',SURESTINFO_APP_WRITES:'1',PATH:process.env.PATH,HOME:home,TMPDIR:home,OPENCODE_DISABLE_AUTOUPDATE:'true',
    OPENCODE_DISABLE_LSP_DOWNLOAD:'true',OPENCODE_DISABLE_MODELS_FETCH:'true',OPENCODE_DISABLE_DEFAULT_PLUGINS:'true'};
const start = name=>spawn(process.execPath, [...(name==='service'?['--import',join(home,'fixture.mjs')]:[]),fileURLToPath(new URL('../docker/pi/'+name+'.mjs',import.meta.url))],
    {env, cwd:home, stdio:['pipe','pipe','inherit']});
let count = 0;
let received = false;
let teamTools;
let staged=false;
let issued=false;
let published=false;
let generated=false;
let displayed=false;
let step=0;
const movie='Please make a short video to match the theme of the card. Present it to the video surface. Use the free Kokoro sound.';
if (studio) Object.assign(env,{
    APP_SERVER_APP_SURFACE_RTP_URL:'rtp://127.0.0.1:5004?pkt_size=1200',
    APP_SERVER_APP_SURFACE_AUDIO_RTP_URL:'rtp://127.0.0.1:5006?pkt_size=1200',
    DISPLAY:':'+(process.pid%5000+500),XDG_RUNTIME_DIR:home+'/audio',
    PULSE_SERVER:'unix:'+home+'/audio/pulse/native',PULSE_SINK:'surest'});
const render=`import subprocess as sp
from pathlib import Path
card=next(Path('uploads').glob('generated-*.jpg'))
# Exercise the same noexec tmpfs as a gateway launch even when the test
# CLI wrapper needs an executable project volume.
sp.run(['env','TMPDIR=/tmp','kokoro','voice.wav'],input=b'Happy New Year!',check=True)
sp.run(['ffmpeg','-v','error','-loop','1','-i',str(card),'-i','voice.wav',
        '-vf','scale=320:180,fade=in:0:12','-t','3','-pix_fmt','yuv420p','-c:v','libx264','-c:a','aac',
        'uploads/movie.mp4'],check=True)
sp.run(['surestinfo-present','status'],check=True)
result=sp.check_output(['surestinfo-present','both','loop','uploads/movie.mp4'])
Path('media.json').write_bytes(result)`;
function tool(name, args, id) {
    return [[{role:'assistant',tool_calls:[{index:0,id,type:'function',function:{
        name,arguments:JSON.stringify(args)}}]},null],[{},'tool_calls']];
}
let plan;
let inspected;
let preview;
let browsed;
let browserTools;
let deadlineSaved=false;
const card='Generate a photo realistic happy new year card. Present it to the app surface for me to copy.';
const patches=new Set();
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const mock = createServer(async (req,res)=>{
    if (req.method==='GET') return res.writeHead(200,{'Content-Type':'text/html'}).end('<title>Browser MCP test page</title>');
    let input='';
    for await (const chunk of req) input+=chunk;
    const {model,tools} = JSON.parse(input);
    if (input.includes('Perform only this Team member')) teamTools = tools || [];
    if (input.includes('Check plan tools')) plan=tools.map(t=>t.function.name);
    if (input.includes('Deadline demo with saved video') && !deadlineSaved) {
        await copyFile(join(home,'test.mp4'),join(home,'uploads','deadline.mp4'));
        deadlineSaved=true;
    }
    count++;
    if (input.includes(pixel)) received = true;
    if (model==='empty') {
        res.writeHead(402,{'Content-Type':'application/json'});
        return res.end(JSON.stringify({error:{message:'Your balance is empty. private-fixture'}}));
    }
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    let frames=[[{role:'assistant',content:'Hello'},null],[{content:' again'},null],[{},'stop']];
    if (input.includes('Check plan tools')) {
        if (inspected===undefined) {
            inspected=false;
            frames=tool('si_inspect_directory',{path:'.'},'inspection');
        } else inspected=input.includes('test-preview.png') && input.includes('modified');
    }
    if (input.includes('Test visual tool preview')) {
        if (preview===undefined) {
            preview=false;
            frames=tool('read',{filePath:join(home,'test-preview.png')},'image-read');
        } else preview=input.includes('data:image/jpeg;base64,');
    }
    if (input.includes('Check Playwright tool')) {
        if (browsed===undefined) {
            browsed=false;
            browserTools=tools.map(t=>t.function.name);
            if (browserTools.includes('playwright_browser_navigate')) {
                frames=tool('playwright_browser_navigate',{url:'http://127.0.0.1:'+mock.address().port},'browser');
            }
        } else browsed=input.includes('Browser MCP test page');
    }
    if (!staged && input.includes('Perform only this Team member')) {
        staged=true;
        const run=input.match(/Use run ([0-9a-f-]{36})/)[1];
        frames=tool('si_team_write',{run,name:'greeting.txt',content:'Hello from a Team tool'},'greeting');
    }
    if (!issued && input.includes('Perform only this Team member') && tools?.some(t=>t.function.name==='si_team_publish')) {
        issued=true;
        const run=input.match(/Use run ([0-9a-f-]{36})/)[1];
        frames=tool('si_team_publish',{run,path:'index.html',content:'<main>From Team</main>'},'publish');
    }
    if (!published && input.includes('Build the viewer sample') && tools?.some(t=>t.function.name==='write')) {
        published=true;
        const args={filePath:join(home,'app-surface/index.html'),content:'<button>Sample</button>'};
        frames=[[{role:'assistant',content:'Preparing the app.'},null],[{tool_calls:[{index:0,id:'app',type:'function',function:{
            name:'write',arguments:JSON.stringify(args)}}]},null],[{},'tool_calls']];
    }
    if (studio && input.includes(movie)) {
        if (step===0 && tools.some(t=>t.function.name==='apply_patch')) {
            const patchText=['*** Begin Patch','*** Add File: render.py',...render.split('\n').map(line=>'+'+line),'*** End Patch'].join('\n');
            frames=tool('apply_patch',{patchText},'script');
            step++;
        } else if (step===1 && tools.some(t=>t.function.name==='bash')) {
            frames=tool('bash',{command:'python3 render.py',description:'Render the narrated card'},'render');
            step++;
        }
    } else if (input.includes(card)) {
        if (!generated && tools?.some(t=>t.function.name==='surestinfo_generate_image')) {
            generated=true;
            frames=[[{role:'assistant',tool_calls:[{index:0,id:'card',type:'function',function:{
                name:'surestinfo_generate_image',arguments:JSON.stringify({prompt:card,bundle:true})}}]},null],[{},'tool_calls']];
        } else if (studio && !displayed && tools.some(t=>t.function.name==='bash')) {
            displayed=true;
            const command=`test -z "$OPENCODE_CONFIG_CONTENT$OPENCODE_SERVER_PASSWORD" &&
cp /opt/surestinfo/examples/picture/* app-surface/ &&
python3 -c 'import glob,json,os;os.chdir("app-surface");open("data.json","w").write("{}");json.dump(dict(files=glob.glob("generated-*.txt"),mediaMode="side"),open("manifest.json","w"))'`;
            frames=tool('bash',{command,description:'Create the web app'},'app');
        }
    } else if (model==='gpt-6.3-astra') {
        const path=input.includes('Test move') ? 'move' : input.includes('Test outside') ? 'outside.txt' : 'app-surface/gpt.txt';
        if (!patches.has(path) && tools?.some(t=>t.function.name==='apply_patch')) {
            patches.add(path);
            const patchText=path==='move'
                ? '*** Begin Patch\n*** Update File: app-surface/gpt.txt\n*** Move to: outside.txt\n@@\n-patched\n+changed\n*** End Patch'
                : '*** Begin Patch\n*** Add File: '+path+'\n+patched\n*** End Patch';
            frames=[[{role:'assistant',tool_calls:[{index:0,id:'patch',type:'function',function:{
                name:'apply_patch',arguments:JSON.stringify({patchText})}}]},null],[{},'tool_calls']];
        }
    }
    for (const [delta,finish_reason] of frames) {
        await delay(150);
        res.write('data: '+JSON.stringify({id:'test',model,created:1234,
            object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}]})+'\n\n');
        if (model==='slow') return;
    }
    res.end('data: [DONE]\n\n');
});
mock.listen(0,'127.0.0.1');
await once(mock,'listening');
const config = {
    model:'test/local',small_model:'test/local',enabled_providers:['test'],
    allowedModels:['test/local','test/gpt-6.3-astra','test/empty','test/slow'],
    provider:{opencode:{options:{apiKey:'fixture',baseURL:'https://opencode.ai/inference/openai/v1'}},test:{npm:'@ai-sdk/openai-compatible',name:'Mock',
        options:{baseURL:'http://127.0.0.1:'+mock.address().port+'/v1',apiKey:'fixture'},
        models:{'gpt-6.3-astra':{name:'GPT fixture'},local:{name:'Local',attachment:true,modalities:{input:['text','image'],output:['text']},
            cost:{input:2.5,output:10,cache_read:0.25,cache_write:0.5},limit:{context:200000,output:10000}},empty:{name:'Empty'},slow:{name:'Slow'}}}}
};
// Record the process identity across requests and simulate a server failure.
const binary = process.env.PATH.split(':').map(dir=>join(dir,'opencode')).find(existsSync);
assert.ok(binary);
await writeFile(join(home,'opencode'), `#!/bin/sh
echo $$ > "$HOME/pid"
exec "$BINARY" "$@"
`,{mode:0o700});
env.PATH = home+':'+env.PATH;
env.BINARY = binary;
const pid = async ()=>Number(await readFile(join(home,'pid'),'utf8'));
await writeFile(join(home,'fixture.mjs'),`
const local=globalThis.fetch;
globalThis.fetch=(url,opts)=>{
    if (String(url).startsWith('http://127.0.0.1:')) return local(url,opts);
    if (url!=='https://opencode.ai/inference/openai/v1/images/generations' ||
        opts.headers.Authorization!=='Bearer fixture' || JSON.parse(opts.body).prompt!==${JSON.stringify(card)}) throw Error();
    return Response.json({data:[{b64_json:'${pixel}'}]});
};
`);
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=800x600','-frames:v','1','-threads','1',join(home,'test-preview.png')]);
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=64x64','-t','0.5','-threads','1',join(home,'test.mp4')]);
const service = start('service');
async function run(request, cancel=false, deadline) {
    const client = start('client');
    const timeout = setTimeout(()=>client.kill(),request.text===movie ? 180000 : 90000);
    let output='';
    client.stdout.setEncoding('utf8').on('data',chunk=>{
        output+=chunk;
        if (cancel && output.includes('"kind":"activity"')) {
            cancel=false;
            client.stdin.write('cancel\n');
        }
    });
    client.stdin.write(JSON.stringify({config,request,deadline})+'\n');
    const [code] = await once(client,'close');
    clearTimeout(timeout);
    assert.equal(code,0);
    assert.ok(!output.includes('fixture'));
    const events = output.trim().split('\n').map(line=>JSON.parse(line));
    assert.equal(events.at(-1).kind,'done');
    assert.equal(service.exitCode,null);
    console.log(request.type,request.model||'',events.map(e=>e.code||e.kind).join(' '));
    return events;
}
try {
    const list=await run({type:'oc.list'});
    assert.deepEqual(list.find(e=>e.kind==='models').models,config.allowedModels);
    assert.equal(count,0);
    assert.equal(list.find(e=>e.kind==='runtime').files,true);
    assert.equal(list.find(e=>e.kind==='runtime').platform,true);
    const first = await pid();
    const overview = (await run({type:'oc.settings',action:'status',model:'test/local'})).find(e=>e.kind==='settings');
    assert.equal(overview.provider,'Mock');
    assert.equal(overview.context,200000);
    assert.deepEqual(overview.rates,{input:2.5,output:10,cacheRead:0.25,cacheWrite:0.5});
    const mcp = await run({type:'oc.settings',action:'mcp'});
    assert.deepEqual(mcp.find(e=>e.name==='playwright'),{kind:'mcp',name:'playwright',state:'connected'});
    assert.equal(mcp.some(e=>e.name==='si_team'),false);
    assert.equal(count,0);
    const request={type:'oc.prompt',text:'hello',model:'test/empty'};
    async function action(action,fields={}) {
        const frames=await run({type:'oc.team',project:'demo',action,...fields});
        return JSON.parse(frames.filter(e=>e.kind==='team').map(e=>e.text).join(''));
    }
    assert.equal(list.find(e=>e.kind==='runtime').team,true);
    const roster={masterSpecification:'Write a greeting',teamMembers:[{
        id:'first',name:'Author',workspaceName:'author',state:'enabled',subSpecification:'Say hello'
    }]};
    const saved=await action('save',{text:JSON.stringify(roster),version:'empty'});
    assert.ok(saved.version);
    assert.equal(count,0);
    const test=await action('test',{text:'first',version:saved.version});
    assert.equal(test.data?.status,'completed',JSON.stringify(test));
    assert.equal(test.data.summary,'Hello again');
    const artifact=test.data.outputs.find(path=>path.endsWith('/greeting.txt'));
    assert.ok(artifact,JSON.stringify(test.data));
    assert.equal(await readFile(join(home,artifact),'utf8'),'Hello from a Team tool');
    assert.deepEqual(teamTools?.map(t=>t.function.name).sort(),['si_team_read','si_team_source','si_team_video','si_team_write']);
    assert.equal(await readFile(join(home,'team/workspaces/author/result.md'),'utf8'),'Hello again');
    assert.ok(!(await run({type:'oc.list'})).some(e=>e.kind==='session'));
    assert.equal((await action('load')).publishing,true);
    roster.teamMembers[0].execution={publisher:true,mutation:'evolve-app'};
    const next=await action('save',{text:JSON.stringify(roster),version:saved.version});
    const publisher=await action('test',{text:'first',version:next.version});
    assert.equal(publisher.data?.status,'completed',JSON.stringify(publisher));
    assert.deepEqual(teamTools.map(t=>t.function.name).sort(),['si_team_publish','si_team_read','si_team_source','si_team_video','si_team_write']);
    assert.equal(await readFile(join(home,'app-surface/index.html'),'utf8'),'<main>From Team</main>');
    assert.equal((await action('delete',{version:next.version})).version,'empty');
    // The ordinary Build fixture below tests creation of a new entry.
    await rm(join(home,'app-surface/index.html'));
    const app=await run({type:'oc.prompt',text:'Build the viewer sample',agent:'build',model:'test/local'});
    assert.ok(published,'Build should expose the scoped write tool');
    const sequence=app.filter(e=>e.kind==='activity').map(e=>e.sequence);
    assert.ok(sequence.length && sequence.every((n,i)=>n>(sequence[i-1] || 0)));
    const updates=events=>events.filter(e=>e.kind==='intermediate').map(e=>e.text);
    assert.deepEqual(updates(app),['Preparing the app.','File write completed.']);
    const reopened=await run({type:'oc.history',session:app.find(e=>e.kind==='created').session});
    assert.deepEqual(updates(reopened),updates(app));
    assert.equal(reopened.filter(e=>e.role==='assistant').length,1);
    assert.equal(await readFile(join(home,'app-surface/index.html'),'utf8'),'<button>Sample</button>');
    await run({type:'oc.delete',session:app.find(e=>e.kind==='created').session});
    for (const text of studio ? ['Test GPT editor'] : ['Test GPT editor','Test outside','Test move']) {
        const result=await run({type:'oc.prompt',text,agent:'build',model:'test/gpt-6.3-astra'});
        await run({type:'oc.delete',session:result.find(e=>e.kind==='created').session});
    }
    assert.equal(patches.size,studio?1:3);
    assert.equal((await readFile(join(home,'app-surface/gpt.txt'),'utf8')).trim(),'patched');
    assert.ok(!existsSync(join(home,'outside.txt')));
    const review=await run({type:'oc.prompt',text:'Check plan tools',agent:'plan',model:'test/local'});
    assert.ok(plan.includes('si_inspect_directory'));
    assert.equal(inspected,true,'Plan must return project metadata from the tool');
    assert.ok(!plan.some(name=>name.startsWith('si_team_') || ['write','edit','bash','apply_patch','surestinfo_generate_image'].includes(name)));
    await run({type:'oc.delete',session:review.find(e=>e.kind==='created').session});
    const vision=await run({type:'oc.prompt',text:'Test visual tool preview',agent:'plan',model:'test/local'});
    assert.equal(preview,true,'the provider must receive a bounded JPEG instead of the tool PNG');
    await run({type:'oc.delete',session:vision.find(e=>e.kind==='created').session});
    const image=await run({type:'oc.prompt',text:card,agent:'build',model:'test/gpt-6.3-astra'});
    assert.ok(generated,'Build should offer image generation');
    if (studio) {
        const {snapshot}=await import('../docker/pi/surface.mjs');
        const before=snapshot(home,'demo');
        assert.match(before.shell.files['app.js'],/surface.copy/);
        assert.equal(before.shell.mediaMode,'side');
        await run({type:'oc.prompt',text:movie,session:image.find(e=>e.kind==='created').session,agent:'build',model:'test/gpt-6.3-astra'});
        assert.equal(step,2);
        assert.equal(snapshot(home,'demo').shell.revision,before.shell.revision);
        assert.ok(JSON.parse(await readFile(join(home,'media.json'),'utf8')).paired);
        console.log('Build created the card app, rendered a Kokoro movie and selected paired playback');
    } else assert.ok(!existsSync(join(home,'app-surface/manifest.json')));
    const entry=(await readdir(join(home,'app-surface'))).find(name=>name.startsWith('generated-'));
    assert.match(await readFile(join(home,'app-surface',entry),'utf8'),/^data:image\/jpeg;base64,/);
    assert.ok((await readFile(join(home,'uploads',entry.replace('.txt','.jpg')))).length>0);
    await run({type:'oc.delete',session:image.find(e=>e.kind==='created').session});
    const failed=await run(request);
    assert.ok(failed.some(e=>e.code==='balance'));
    const session=failed.find(e=>e.kind==='created').session;
    assert.ok((await run({...request,model:'test/missing'})).some(e=>e.code==='settings'));
    const success=await run({...request,session,model:'test/local',agent:'plan'});
    assert.ok(success.some(e=>e.text==='Hello again'));
    const cancelled=await run({...request,session,model:'test/slow'},true);
    assert.ok(cancelled.some(e=>e.code==='cancelled'));
    assert.ok((await run({...request,session,model:'test/local'})).some(e=>e.text==='Hello again'));
    const completed=await run({type:'oc.history',session});
    assert.ok(completed.some(e=>e.text==='Hello again'));
    assert.equal(completed.filter(e=>e.role==='user').length,2,'hide failed and cancelled prompts');
    assert.ok((await run({type:'oc.list'})).some(e=>e.session===session));
    assert.ok((await run({type:'oc.history',session})).some(e=>e.role==='user' && e.agent==='plan'));
    const {mkdir} = await import('node:fs/promises');
    const token = 'a'.repeat(32);
    await mkdir(join(home,'si-images'));
    await writeFile(join(home,'si-images',token),Buffer.from(pixel,'base64'));
    const picture = await run({type:'oc.prompt',session,text:'Describe',images:[token]});
    assert.ok(picture.some(e=>e.text==='Hello again'));
    assert.ok(received,'provider did not receive image');
    assert.ok(!existsSync(join(home,'si-images',token)));
    const history = await run({type:'oc.history',session});
    assert.ok(history.some(e=>e.attachments===1));
    assert.ok(!JSON.stringify(history).includes(pixel));
    // Compare the exact public transcript and list to the pinned server
    // while its SQLite WAL is active. The reader never gets the API config.
    const reader=start('navigation');
    let output='';
    reader.stdout.setEncoding('utf8').on('data',chunk=>{output+=chunk;});
    const finished=once(reader,'close');
    reader.stdin.end('{}\n'+JSON.stringify({session})+'\n');
    assert.equal((await finished)[0],0);
    const local=output.trim().split('\n').map(line=>JSON.parse(line));
    const cut=local.findIndex(e=>e.kind==='done');
    assert.deepEqual(local.slice(0,cut),(await run({type:'oc.list'})).filter(e=>e.kind==='session'));
    assert.deepEqual(local.slice(cut+1),history.filter(e=>!['runtime','model'].includes(e.kind)));
    const turns=history.filter(e=>e.kind==='message' && e.role==='user');
    const tailId=history.filter(e=>e.kind==='message').at(-1).messageId;
    assert.equal(picture.find(e=>e.kind==='final').turnId,turns.at(-1).messageId);
    assert.equal(picture.find(e=>e.kind==='final').tailId,tailId);
    const previous=await readFile(join(home,'app-surface/index.html'),'utf8');
    const rewind={type:'oc.rewind',session,turnId:turns.at(-2).messageId,tailId};
    assert.ok((await run({...rewind,tailId:'msg_stale'})).some(e=>e.code==='changed'));
    assert.ok((await run(rewind)).some(e=>e.kind==='rewound'));
    const remaining=(await run({type:'oc.history',session})).filter(e=>e.role==='user');
    assert.deepEqual(remaining.map(e=>e.messageId),turns.slice(0,-2).map(e=>e.messageId));
    assert.equal(await readFile(join(home,'app-surface/index.html'),'utf8'),previous);
    const rename=await run({type:'oc.rename',session,text:'Renamed thread'});
    assert.ok(rename.some(e=>e.kind==='renamed' && e.session===session && e.title==='Renamed thread'));
    const deadline=await run({type:'oc.prompt',text:'Deadline demo with saved video',agent:'build',model:'test/slow'},false,Date.now()+7000);
    assert.equal(deadlineSaved,true);
    assert.deepEqual(deadline.find(e=>e.kind==='fault'),{kind:'fault',code:'turn-deadline',savedVideos:['uploads/deadline.mp4']});
    assert.ok((await readFile(join(home,'uploads','deadline.mp4'))).length);
    await run({type:'oc.delete',session:deadline.find(e=>e.kind==='created').session});
    assert.equal(await pid(),first);
    assert.ok(Number.isSafeInteger(first) && first > 1);
    process.kill(-first, 'SIGKILL'); // Include the npm launcher and its native child.
    await delay(200);
    const restored = await run({type:'oc.list'});
    assert.ok(restored.some(e=>e.session===session));
    assert.notEqual(await pid(),first);
    const second = await pid();
    config.provider.test.options.apiKey='rotated-fixture';
    const rotated = await run({type:'oc.list'});
    assert.ok(rotated.some(e=>e.kind==='runtime' && e.reused===false));
    assert.notEqual(await pid(),second);
    assert.ok(rotated.some(e=>e.session===session && e.title==='Renamed thread' && e.createdAt>0));
    assert.ok((await run({type:'oc.delete',session})).some(e=>e.kind==='deleted' && e.session===session));
    assert.ok(!(await run({type:'oc.list'})).some(e=>e.session===session));
    await run({type:'oc.prompt',text:'Check Playwright tool',agent:'build'});
    assert.equal(browsed,true);
    assert.equal(browserTools.some(name=>name.startsWith('playwright_browser_run_code')),false);
    console.log('Persistent OpenCode billing failure, recovery, cancellation, rotation and history passed');
} finally {
    service.kill();
    if (service.exitCode===null && service.signalCode===null) await once(service,'close');
    mock.closeAllConnections();
    mock.close();
    // Chromium may still finish writing its temporary profile after the service exits.
    await rm(home,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
