import assert from 'node:assert/strict';
import {createSocket} from 'node:dgram';
import {once} from 'node:events';
import {createConnection} from 'node:net';
import {createInterface} from 'node:readline';
import {writeFileSync,mkdtempSync,rmSync,mkdirSync,existsSync,copyFileSync,chmodSync} from 'node:fs';
import {execFileSync,spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';

const tmp = mkdtempSync('/tmp/si-media-');
const cwd = process.cwd();
const camera = process.argv.includes('--camera');
Object.assign(process.env,{TMPDIR:tmp,HOME:tmp,XDG_RUNTIME_DIR:tmp+'/run',DISPLAY:':'+(2000+process.pid%5000),
    XAUTHORITY:tmp+'/Xauthority',PULSE_SERVER:'unix:'+tmp+'/run/pulse/native',PULSE_SINK:'surest'});
process.chdir(tmp);
if (camera) {
    process.env.OPENCODE_CAMERA_DEVICE='rpicam';
    process.env.PATH=tmp+':'+process.env.PATH;
    writeFileSync(tmp+'/rpicam-vid',`#!/bin/sh
exec ffmpeg -nostdin -v error -re -f lavfi -i 'color=blue:s=320x180:r=15' -threads 2 -c:v libx264 -f h264 -
`,{mode:0o700});
    const source=new URL('../docker/pi-camera/camera-stream.sh',import.meta.url);
    if (existsSync(source)) {
        copyFileSync(source,tmp+'/surestinfo-camera-stream');
        chmodSync(tmp+'/surestinfo-camera-stream',0o700);
    }
}
const {media,endpoint} = await import('../docker/pi/media.mjs');
const stop = media(100);
let client = createConnection(endpoint);
const send = value=>client.write(JSON.stringify(value)+'\n');
const packets = {video:0,audio:0};
const sources={video:new Set(),audio:new Set()};
const sockets=[];
for (const key of Object.keys(packets)) {
    const socket=createSocket('udp4');
    sockets.push(socket);
    socket.bind(0,'127.0.0.1');
    await once(socket,'listening');
    socket.on('message',(bytes,from)=>{
        assert.equal(bytes[0]>>6,2);
        assert.ok(bytes.length>=12 && bytes.length<=1200);
        packets[key]++;
        sources[key].add(from.port);
    });
    const name=key==='video' ? 'APP_SERVER_APP_SURFACE_RTP_URL' : 'APP_SERVER_APP_SURFACE_AUDIO_RTP_URL';
    process.env[name]='rtp://127.0.0.1:'+socket.address().port+'?pkt_size=1200';
}
let state,failed=false;
function listen() {createInterface({input:client}).on('error',()=>client.destroy()).on('line',line=>{
    const frame=JSON.parse(line);
    assert.equal(frame.kind,'media');
    assert.ok(!('packet' in frame));
    if (frame.error) failed=true;
    else state=frame;
});}
listen();
async function until(ok) {
    for (let i=0;i<150 && !ok();i++) await delay(100);
    assert.ok(ok(),JSON.stringify({state,packets,failed}));
}
try {
    send({action:'subscribe'});
    await until(()=>packets.video>4 && packets.audio>4);
    if (camera) {
        assert.equal(state.video,'camera');
        await until(()=>existsSync(tmp+'/camera/latest.jpg'));
    }
    send({action:'media',track:'video',mode:'desktop'});
    await until(()=>state.video==='desktop');
    const start=packets.video;
    await until(()=>packets.video>start+12);
    const denied=spawnSync('ffmpeg',['-v','error','-f','x11grab','-video_size','960x540',
        '-i',process.env.DISPLAY,'-frames:v','1','-f','null','-'],
        {env:{...process.env,XAUTHORITY:tmp+'/missing'},encoding:'utf8',timeout:5000});
    assert.match(denied.stderr,/Cannot open display/);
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
    for (const set of Object.values(sources)) set.clear();
    const split={...packets};
    await until(()=>packets.audio>split.audio+20 && packets.video>split.video+20);
    for (const set of Object.values(sources)) assert.equal(set.size,1);
    if (camera) {
        send({action:'media',track:'video',mode:'camera'});
        await until(()=>state.video==='camera');
    }
    const park=createConnection(endpoint);
    park.write('{"action":"park"}\n');
    const [reply]=await once(park,'data');
    assert.equal(reply.toString(),'parked\n');
    await until(()=>client.destroyed);
    await delay(200);
    const quiet={...packets};
    await delay(400);
    assert.deepEqual(packets,quiet,'inactive project continued to send RTP');
    console.log('Direct RTP, paired playback, reconnect, independent switching and project release passed');
} finally {
    client.destroy();
    await stop();
    for (const socket of sockets) socket.close();
    process.chdir(cwd);
    rmSync(tmp,{recursive:true,force:true});
}
