import assert from 'node:assert/strict';
import {createConnection} from 'node:net';
import {createInterface} from 'node:readline';
import {writeFileSync,mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';

const tmp = mkdtempSync('/tmp/si-media-');
const cwd = process.cwd();
Object.assign(process.env,{TMPDIR:tmp,HOME:tmp,XDG_RUNTIME_DIR:tmp+'/run',DISPLAY:':'+(2000+process.pid%5000),
    PULSE_SERVER:'unix:'+tmp+'/run/pulse/native',PULSE_SINK:'surest'});
process.chdir(tmp);
const {media,endpoint} = await import('../docker/pi/media.mjs');
const stop = media(100);
let client = createConnection(endpoint);
const send = value=>client.write(JSON.stringify(value)+'\n');
const packets = {video:0,audio:0};
let state,failed=false;
function listen() {createInterface({input:client}).on('error',()=>client.destroy()).on('line',line=>{
    const frame=JSON.parse(line);
    if (frame.kind==='media') {
        if (frame.error) failed=true;
        else state=frame;
    } else {
        const bytes=Buffer.from(frame.packet,'base64');
        assert.equal(bytes[0]>>6,2);
        packets[frame.kind]++;
    }
});}
listen();
async function until(ok) {
    for (let i=0;i<150 && !ok();i++) await delay(100);
    assert.ok(ok(),JSON.stringify({state,packets,failed}));
}
try {
    send({action:'subscribe'});
    await until(()=>packets.video>4 && packets.audio>4);
    send({action:'media',track:'video',mode:'desktop'});
    await until(()=>state.video==='desktop');
    const start=packets.video;
    await until(()=>packets.video>start+12);
    mkdirSync('uploads');
    const path='uploads/fixture.mp4';
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=red:s=320x180','-f','lavfi','-i','anullsrc',
        '-t','1','-c:v','libx264','-c:a','aac',path]);
    const {capturePresentation,presentationFile}=await import('../docker/pi/presentation.mjs');
    const update=capturePresentation();
    writeFileSync(presentationFile,JSON.stringify({video:path,audio:path}));
    await update();
    const invalid=capturePresentation();
    writeFileSync(presentationFile,JSON.stringify({video:'../invalid.mp4'}));
    await assert.rejects(invalid);
    await until(()=>state.video==='loop' && state.audio==='loop');
    assert.equal(state.paired,true);
    const previous={...packets};
    await until(()=>packets.video>previous.video+15 && packets.audio>previous.audio+15);
    send({action:'media',track:'video',mode:'loop',path:'uploads/../fixture.mp4'});
    await until(()=>failed);
    assert.equal(state.video,'loop');
    client.destroy();
    await delay(750);
    const last = {...packets};
    client = createConnection(endpoint);
    listen();
    send({action:'subscribe'});
    await until(()=>packets.audio>last.audio+5 && packets.video>last.video+5);
    assert.equal(state.video,'loop');
    assert.equal(state.audio,'loop');
    assert.equal(state.paired,true);
    const before=packets.audio;
    send({action:'media',track:'video',mode:'idle'});
    await until(()=>state.video==='idle' && packets.audio>before+12);
    assert.equal(state.audio,'loop');
    assert.equal(state.paired,false);
    console.log('Loopback RTP, paired playback, reconnect and independent switching passed');
} finally {
    client.destroy();
    await stop();
    process.chdir(cwd);
    rmSync(tmp,{recursive:true,force:true});
}
