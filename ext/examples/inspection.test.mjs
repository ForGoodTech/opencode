import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {directory} from '../docker/pi/inspection.mjs';
import {captureVideos} from '../docker/pi/saved-video.mjs';
import previews from '../docker/pi/tool-previews.mjs';

const root=mkdtempSync(join(tmpdir(),'si-inspect-'));
const cwd=process.cwd();
try {
    process.chdir(root);
    mkdirSync('uploads');
    writeFileSync('plain.txt','hello',{mode:0o640});
    writeFileSync('.private','hidden');
    symlinkSync('/etc','linked');
    assert.deepEqual(directory().entries.map(({name,type})=>[name,type]),[
        ['linked','link'],['plain.txt','file'],['uploads','directory']
    ]);
    assert.equal(directory().entries[1].size,5);
    assert.equal(directory().entries[1].mode,'0640');
    for (const path of ['/etc','../','linked','uploads/../','.hidden']) assert.throws(()=>directory(path));
    assert.deepEqual(directory('.','plain.txt').entries.map(({name})=>name),['uploads']);

    const png=color=>'data:image/png;base64,'+execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color='+color+':s=800x600',
        '-frames:v','1','-threads','1','-f','image2pipe','-c:v','png','pipe:1'],{maxBuffer:512*1024}).toString('base64');
    const frames=['red','green','blue','yellow','black','white'].map(color=>({mime:'image/png',url:png(color)}));
    const state={status:'completed',attachments:frames,output:'Read six frames'};
    const human={info:{role:'user'},parts:[{type:'file',...frames[0]}]};
    const tool={info:{role:'assistant'},parts:[{type:'tool',state}]};
    const output={messages:[human,tool]};
    const plugin=await previews();
    await plugin['experimental.chat.messages.transform']({},output);
    assert.equal(output.messages[0],human);
    assert.equal(state.attachments.length,6,'do not mutate saved parts');
    const images=output.messages[1].parts[0].state.attachments;
    assert.equal(images.length,4);
    for (const frame of images) {
        assert.equal(frame.mime,'image/jpeg');
        assert.ok(frame.url.startsWith('data:image/jpeg;base64,') && frame.url.length<128*1024);
    }

    const video=captureVideos();
    writeFileSync('uploads/bad.mp4','partial render');
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=red:s=64x64','-t','0.5','-threads','1','uploads/video.mp4']);
    symlinkSync('video.mp4','uploads/link.mp4');
    assert.deepEqual(video(),['uploads/video.mp4']);
    assert.deepEqual(captureVideos()(),[]);
    console.log('Project metadata isolation, tool preview budget and saved-video detection passed');
} finally {
    process.chdir(cwd);
    rmSync(root,{recursive:true,force:true});
}
