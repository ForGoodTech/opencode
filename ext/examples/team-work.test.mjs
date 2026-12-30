import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {team} from '../docker/pi/team.mjs';

const root=fs.mkdtempSync(join(tmpdir(),'si-work-'));
const read=path=>fs.readFileSync(join(root,path),'utf8');
const writer={id:'source',name:'Source',workspaceName:'Source',state:'enabled'};
const user={id:'editor',name:'Editor',workspaceName:'Editor',state:'enabled',subSpecification:'Requires: source'};
const save=members=>({text:JSON.stringify({masterSpecification:'Summarize',teamMembers:members})});
let calls=0;
let answer;
const create=()=>team(root,async (_,prompt,signal,task)=>{
    calls++;
    return answer(task.call,prompt,signal);
},()=>true);
let worker=create();
let version='empty';
const send=(action,fields={})=>worker.handle({action,project:'demo',version,...fields},{tools:true});
const run=async text=>(await send('test',{text})).data;
try {
    await assert.rejects(send('save',save([user,writer])),/earlier/);
    version=(await send('save',save([writer,user]))).version;
    assert.equal((await run('editor')).status,'blocked');
    assert.equal(calls,0);
    answer=call=>{
        assert.throws(()=>call('read',{path:'team/.surestinfo-opencode.json'}));
        assert.throws(()=>call('read',{path:'uploads/../AGENTS.md'}));
        assert.throws(()=>call('write',{name:'../other',content:'bad'}));
        call('write',{name:'data.csv',content:'42'});
        return 'Saved data';
    };
    const result=await run('source');
    assert.equal(result.status,'completed',result.summary);
    const path=result.outputs[1];
    assert.equal(read(path),'42');
    assert.deepEqual(JSON.parse(read(path.replace('data.csv','receipt.json'))),result);
    answer=()=> 'UNCHANGED: Still current';
    assert.deepEqual((await run('source')).outputs,result.outputs);
    answer=(call,prompt)=>{
        assert.ok(prompt.includes(path));
        assert.equal(call('read',{path}),'42');
        return 'Read 42';
    };
    assert.equal((await run('editor')).summary,'Read 42');
    fs.writeFileSync(join(root,path),'different');
    assert.equal((await run('editor')).status,'blocked');
    assert.equal(calls,3);
    answer=call=>{
        call('write',{name:'old.csv',content:'stale'});
        return 'BLOCKED: missing source';
    };
    const blocked=await run('source');
    assert.deepEqual(blocked.outputs,[]);
    assert.equal(read('team/workspaces/source/result.md'),'Saved data');
    assert.equal((await run('editor')).status,'blocked');
    for (const jobId of ['one','two']) {
        await send('run-team',{jobId});
        await send('pause');
    }
    worker=create();
    await assert.rejects(send('run-team',{jobId:'one'}),/already/);
    console.log('Team dependencies, durable receipts, scoped outputs and replay protection passed');
} finally {fs.rmSync(root,{force:true,recursive:true});}
