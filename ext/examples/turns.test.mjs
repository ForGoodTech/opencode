import assert from 'node:assert/strict';
import {history,observe,reply,transcript,entry} from '../docker/pi/turns.mjs';

const user={sessionID:'s',role:'user',id:'u'};
const first={sessionID:'s',role:'assistant',id:'a',parentID:'u',finish:'tool-calls',time:{completed:1}};
const last={...first,id:'b',finish:'stop'};
const frames=[];
const turn=observe('s',event=>frames.push(event));
const part={sessionID:'s',messageID:'a',id:'1',type:'text',text:'Checking the files.'};
const tool={...part,id:'2',type:'tool',tool:'read',state:{status:'completed',input:'private',output:'private'}};
const reasoning={...part,id:'3',type:'reasoning',text:'private'};
const synthetic={...part,id:'4',synthetic:true,text:'private'};
const final={...part,id:'6',messageID:'b',text:'Final reply'};
const result={info:last,parts:[final]};

turn({type:'session.text.delta',data:{sessionID:'other',text:'private'}});
turn({type:'session.renamed',data:{sessionID:'s'}});
assert.equal(frames.length,0);
turn({type:'session.text.delta',data:{sessionID:'s',text:'private'}});
const converted=transcript([
    {id:'u',type:'user',text:'Prompt'},
    {id:'a',type:'assistant',agent:'plan',content:[reasoning,part,{...tool,name:'read'},synthetic]},
    {id:'b',type:'assistant',agent:'plan',content:[final],time:{completed:1}},
    {id:'idle',type:'idle',outcome:'succeeded'}
]);
assert.equal(converted[0].info.agent,'plan');
const live=[];
reply(converted[1].parts.map(entry),converted[2],(kind,text)=>live.push({kind,text}));
assert.deepEqual(live,[
    {kind:'intermediate',text:part.text},
    {kind:'intermediate',text:'File read completed.'},
    {kind:'text',text:final.text}
]);
assert.equal(frames.at(-1).sequence,1);
assert.ok(frames.every(frame=>frame.kind==='activity' && Object.keys(frame).length===2));

const rows=[
    {info:user,parts:[{type:'text',text:'Prompt'}]},
    {info:first,parts:[reasoning,part,tool,synthetic]},
    result,
    {info:{...user,id:'failed'},parts:[{type:'text',text:'private'}]},
    {info:{...last,id:'failed-reply',parentID:'failed',error:{message:'private'}},parts:[part]},
    {info:{...user,id:'pending'},parts:[part]},
    {info:{...last,id:'tail',parentID:'pending',time:{}},parts:[part]}
];
const saved=[];
history(rows,frame=>saved.push(frame),(kind,text)=>saved.push({kind,text}));
assert.deepEqual(saved.filter(f=>f.kind==='message').map(f=>[f.messageId,f.tailId]),[['u','tail'],['b','tail']]);
assert.deepEqual(saved.slice(3),live);
assert.ok(!JSON.stringify({saved,frames}).includes('private'));
const combined=[];
reply([],{info:last,parts:[part,tool,final]},(kind,text)=>combined.push({kind,text}));
assert.deepEqual(combined,live);
console.log('Live and saved turn boundaries, activity correlation and private part filtering passed');
