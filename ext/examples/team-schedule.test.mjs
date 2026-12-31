import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {team} from '../docker/pi/team.mjs';

const root=fs.mkdtempSync(join(tmpdir(),'si-schedule-'));
let version='empty';
let time=100;
const grants=[];
const create=()=>team(root,async (_,prompt,signal,task)=>{
    grants.push(task.publisher);
    if (task.publisher) task.call('publish',{path:'index.html',content:'<main>News</main>'});
    return 'Done';
},()=>true,()=>time);
let worker=create();
const send=(action,fields={})=>worker.handle({action,project:'demo',version,...fields},{tools:true});
const save=async (publisher,state='enabled')=>{
    const member={id:'agent',workspaceName:'news',name:'News',state,
        execution:{publisher,mutation:'evolve-app',intervalSeconds:30}};
    version=(await send('save',{text:JSON.stringify({masterSpecification:'Report',teamMembers:[member]})})).version;
};
const due=async ()=>{time+=30;await worker.tick();};
try {
    await save(false);
    await due();
    assert.equal(grants.length,0);
    await send('start');
    await save(true);
    await due();
    assert.deepEqual(grants,[false]);
    assert.equal(fs.existsSync(join(root,'app-surface')),false);
    await send('start');
    await due();
    assert.deepEqual(grants,[false,true]);
    assert.equal(fs.readFileSync(join(root,'app-surface/index.html'),'utf8'),'<main>News</main>');
    await save(false);
    await save(true);
    await assert.rejects(send('resume'),/Apply schedules/);
    await due();
    assert.equal(grants.length,2);
    await send('start');
    await save(true,'paused');
    await save(true);
    await due();
    assert.equal(grants.length,2);
    await send('start');
    worker=create();
    const {data}=await send('status');
    assert.equal(data.control.paused,true);
    await due();
    assert.equal(grants.length,2);
    await send('resume');
    await due();
    assert.deepEqual(grants,[false,true,true]);
    console.log('Saved, applied and revoked Team publishing permissions passed');
} finally {fs.rmSync(root,{force:true,recursive:true});}
