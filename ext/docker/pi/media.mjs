// One owner per project. Only local loopback packets are relayed to the
// authenticated docker-exec stream. No exposed UDP ports or IP-based grants.
import {createSocket} from 'node:dgram';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync,realpathSync,fstatSync,openSync,closeSync,constants} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createInterface} from 'node:readline';

export const endpoint = join(tmpdir(),'opencode-media.sock');
const base = ['-nostdin','-hide_banner','-loglevel','error','-threads','2'];
const output = {video:['-an','-vf','fps=15,scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:(ow-iw)/2:(oh-ih)/2',
    '-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-profile:v','baseline','-preset','ultrafast',
    '-tune','zerolatency','-g','15','-bf','0','-x264-params','repeat-headers=1:scenecut=0'],
    audio:['-vn','-c:a','libopus','-ar','48000','-ac','2','-application','lowdelay']};

function source(track,mode,path) {
    if (track==='video') {
        if (mode==='idle') return ['-re','-f','lavfi','-i','color=c=0x0c192e:s=960x540:r=15,drawtext=text=SurestInfo:fontcolor=white:fontsize=48:x=(w-tw)/2:y=(h-th)/2'];
        if (mode==='desktop') return ['-f','x11grab','-framerate','15','-video_size','960x540','-i',process.env.DISPLAY];
    } else if (mode==='monitor') return ['-f','pulse','-i','surest.monitor'];
    if (mode!=='loop' || typeof path!=='string' || !path.startsWith('uploads/') ||
        path.split('/').some(part=>!part || part.startsWith('.'))) throw Error();
    const file = resolve(path);
    // Use the same open file for probing and playback. Replacing the path
    // between those two operations must not change the selected recording.
    const fd = openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try {
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.nlink!==1 || realpathSync('/proc/self/fd/'+fd)!==file) throw Error();
        return {fd,args:['-protocol_whitelist','file','-format_whitelist',
            'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,ogg,flac,avi,mpegts','-i','/proc/self/fd/3']};
    } catch (error) {
        closeSync(fd);
        throw error;
    }
}

// Keep forwarding the other track while checking the selected file.
async function verify(track,input) {
    const probe = spawn('ffprobe',['-v','error','-select_streams',track[0]+':0','-show_entries','stream=codec_type',
        '-of','csv=p=0',...input.args],{timeout:5000,stdio:['ignore','pipe','ignore',input.fd]});
    let type = '';
    probe.stdout.on('data',chunk=>{type+=chunk;});
    const [code] = await once(probe,'close');
    if (code!==0 || type.trim()!==track) throw Error();
}

async function terminate(child) {
    if (!child?.pid || child.exitCode!==null || child.signalCode!==null) return;
    const done = once(child,'close');
    child.kill();
    const timer = setTimeout(()=>child.kill('SIGKILL'),1500);
    try {await done;} finally {clearTimeout(timer);}
}

export function media(grace=15000) {
    let expiry;
    const clients = new Set();
    const streams = new Map();
    const children = [];
    const defaults = {video:'idle',audio:'monitor'};
    let closed = false;
    let queue = Promise.resolve();
    const send = (client,data)=>client.write(JSON.stringify(data)+'\n');
    function status() {
        const data = {kind:'media'};
        for (const [track,stream] of streams) data[track]=stream.mode;
        for (const client of clients) send(client,data);
        return data;
    }
    function schedule(fn) {
        queue = queue.then(fn).catch(()=>{
            for (const client of clients) send(client,{kind:'media',error:'Check the media source, format and runtime.'});
        });
    }
    async function select(track,mode,path) {
        const stream = streams.get(track);
        if (!stream || closed) throw Error();
        const input = source(track,mode,path);
        let child;
        try {
            if (mode==='loop') await verify(track,input);
            const previous = stream.child;
            stream.child = null;
            await terminate(previous);
            if (closed) return;
            const url = 'rtp://127.0.0.1:'+stream.socket.address().port+'?pkt_size=1200';
            const args = mode==='loop' ? ['-re','-stream_loop','-1',...input.args] : input;
            const stdio = mode==='loop' ? ['ignore','ignore','ignore',input.fd] : 'ignore';
            child = spawn('ffmpeg',[...base,...args,...output[track],'-flush_packets','1','-f','rtp',url],{stdio});
        } finally {
            if (mode==='loop') closeSync(input.fd);
        }
        stream.path = path;
        stream.mode = mode;
        stream.child = child;
        child.on('error',()=>{});
        child.once('close',()=>{
            if (stream.child!==child || closed) return;
            stream.mode='unavailable';
            status();
            setTimeout(()=>{
                if (!closed && stream.child===child) schedule(async ()=>{
                    if (stream.child!==child) return;
                    await select(track,defaults[track]);
                    status();
                });
            },2000).unref();
        });
    }
    async function start() {
        if (streams.size) {
            for (const [track,stream] of streams) {
                if (stream.child) continue;
                try {await select(track,stream.mode,stream.path);}
                catch {await select(track,defaults[track]);}
            }
            return;
        }
        mkdirSync(process.env.XDG_RUNTIME_DIR,{mode:0o700,recursive:true});
        for (const [bin,args] of [
            ['Xvfb',[process.env.DISPLAY,'-screen','0','960x540x24','-nolisten','tcp']],
            ['pulseaudio',['--daemonize=no','--exit-idle-time=-1','--disallow-exit','--load=module-null-sink sink_name=surest rate=48000 channels=2']]
        ]) {
            const child=spawn(bin,args,{stdio:'ignore',env:{...process.env,PULSE_SERVER:''}});
            child.on('error',()=>{});
            children.push(child);
        }
        for (const track of Object.keys(defaults)) {
            const socket = createSocket('udp4');
            socket.bind(0,'127.0.0.1');
            await once(socket,'listening');
            socket.on('message',(packet,from)=>{
                if (packet.length>1500 || packet.length<12) return;
                for (const client of clients) {
                    if (client.writableLength<512*1024) send(client,{kind:track,port:from.port,packet:packet.toString('base64')});
                }
            });
            streams.set(track,{socket});
            await select(track,defaults[track]);
        }
    }
    const server = createServer(socket=>{
        socket.on('error',()=>{});
        socket.on('close',()=>{
            clients.delete(socket);
            if (closed || clients.size) return;
            clearTimeout(expiry);
            expiry = setTimeout(()=>schedule(async ()=>{
                if (closed || clients.size) return;
                await Promise.all([...streams.values()].map(stream=>{
                    const child=stream.child;
                    stream.child=null;
                    return terminate(child);
                }));
            }),grace);
            expiry.unref();
        });
        const lines = createInterface({input:socket});
        lines.on('error',()=>socket.destroy());
        lines.on('line',line=>{
            let command;
            try {command=JSON.parse(line);} catch {return socket.destroy();}
            schedule(async ()=>{
                if (closed || socket.destroyed) return;
                clearTimeout(expiry);
                if (command.action==='subscribe') clients.add(socket);
                await start();
                if (command.action==='media') {
                    try {await select(command.track,command.mode,command.path);}
                    catch {
                        if (clients.has(socket)) throw Error();
                        socket.end('{"error":"Invalid media source."}\n');
                        return;
                    }
                }
                const result=status();
                if (!clients.has(socket)) socket.end(JSON.stringify(result)+'\n');
            });
        });
    });
    server.listen(endpoint);
    return async ()=>{
        closed=true;
        clearTimeout(expiry);
        server.close();
        for (const client of clients) client.destroy();
        await queue;
        await Promise.all([...streams.values()].map(async stream=>{
            await terminate(stream.child);
            stream.socket.close();
        }));
        await Promise.all(children.map(terminate));
    };
}
