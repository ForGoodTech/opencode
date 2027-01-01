// The supervisor owns the encoders. Only status and control use the Unix
// socket. FFmpeg sends RTP directly to the gateway's registered listeners.
import {createServer,isIPv4} from 'node:net';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {readFileSync,writeFileSync,mkdirSync,realpathSync,fstatSync,openSync,closeSync,constants} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createInterface} from 'node:readline';

export const endpoint = join(tmpdir(),'opencode-media.sock');
const base = ['-nostdin','-hide_banner','-loglevel','error','-threads','2'];
const output = {video:['-an','-vf','fps=15,scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:(ow-iw)/2:(oh-ih)/2',
    '-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-profile:v','baseline','-preset','ultrafast',
    '-tune','zerolatency','-g','15','-bf','0','-x264-params','repeat-headers=1:scenecut=0'],
    audio:['-vn','-c:a','libopus','-ar','48000','-ac','2','-application','lowdelay']};

// Keep this source identical to the default Codex idle frame.
export const idle = 'color=c=0x0c192e:s=960x540:r=15,'+
    'drawbox=x=iw*0.46:y=ih*0.345:w=iw*0.08:h=ih*0.007:c=0x51dfce:t=fill,'+
    'drawtext=text=SurestInfo:fontcolor=white:fontsize=h/11:x=(w-tw)/2:y=h*0.405,'+
    'drawtext=text=Waiting for presentation:fontcolor=0xb7cde7:fontsize=h/26:x=(w-tw)/2:y=h*0.57';

function source(track,mode,path) {
    if (track==='video') {
        if (mode==='idle') return ['-re','-f','lavfi','-i',idle];
        if (mode==='desktop') return ['-f','x11grab','-framerate','15','-video_size','960x540','-i',process.env.DISPLAY];
    } else {
        if (mode==='monitor') return ['-f','pulse','-i',process.env.CAMERA_PULSE_MONITOR || 'surest.monitor'];
        if (mode==='alsa') return ['-f','alsa','-i',process.env.CAMERA_ALSA_DEVICE || 'default'];
        if (mode==='lavfi') return ['-re','-f','lavfi','-i',process.env.CAMERA_AUDIO_SRC || 'anullsrc=channel_layout=stereo:sample_rate=48000'];
    }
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
    const kill = signal => {
        if (!child.camera) return child.kill(signal);
        try {process.kill(-child.pid,signal);}
        catch (error) {if (error.code!=='ESRCH') throw error;}
    };
    kill('SIGTERM');
    const timer = setTimeout(()=>kill('SIGKILL'),1500);
    try {await done;} finally {clearTimeout(timer);}
}

export function media(grace=15000) {
    function selected() {
        if (!process.env.SURESTINFO_PORT) return true;
        try {return JSON.parse(readFileSync('/workspaces/.active','utf8')).uid===process.getuid();}
        catch {return false;}
    }
    let expiry;
    const clients = new Set();
    const observers = new Set();
    const streams = new Map();
    const children = [];
    const camera = process.env.OPENCODE_CAMERA_DEVICE;
    const capture = camera && (process.env.CAMERA_AUDIO_CAPTURE || (process.env.CAMERA_AUDIO_SRC ? 'lavfi' : 'auto'));
    const defaults = {video:camera?'camera':'idle',
        audio:capture==='alsa' || capture==='lavfi' ? capture : 'monitor'};
    let closed = false;
    let queue = Promise.resolve();
    const send = (client,data)=>client.write(JSON.stringify(data)+'\n');
    function status() {
        const data = {kind:'media',paired:paired()};
        for (const [track,stream] of streams) data[track]=stream.mode;
        for (const client of clients) send(client,data);
        return data;
    }
    function schedule(fn) {
        queue = queue.then(fn).catch(()=>{
            for (const client of clients) send(client,{kind:'media',error:'Check the media source, format and runtime.'});
        });
    }
    function paired() {
        const video=streams.get('video');
        const audio=streams.get('audio');
        return !!(video?.paired && audio?.paired && video.path===audio.path);
    }
    function destination(track) {
        const name=track==='video' ? 'APP_SERVER_APP_SURFACE_RTP_URL' : 'APP_SERVER_APP_SURFACE_AUDIO_RTP_URL';
        const url=process.env[name];
        const match=/^rtp:\/\/([0-9.]+):([1-9][0-9]{0,4})\?pkt_size=1200$/.exec(url);
        if (!match || !isIPv4(match[1]) || Number(match[2])>65535) throw Error('Invalid RTP destination');
        return url;
    }
    async function release(tracks) {
        const previous=new Set();
        for (const track of tracks) {
            const stream=streams.get(track);
            if (stream.child) previous.add(stream.child);
            stream.child=null;
        }
        for (const stream of streams.values()) previous.delete(stream.child);
        await Promise.all([...previous].map(terminate));
    }
    async function select(track,mode,path) {
        const both=track==='both' && mode==='loop';
        const tracks=both ? ['video','audio'] : [track];
        if (closed || !tracks.every(key=>streams.has(key))) throw Error();
        const live=mode==='camera' && track==='video' && camera;
        const input=live ? [] : source(track,mode,path);
        let child;
        try {
            if (mode==='loop') await Promise.all(tracks.map(key=>verify(key,input)));
            const args=mode==='loop' ? ['-re','-stream_loop','-1',...input.args] : input;
            for (const key of tracks) {
                if (both) args.push('-map','0:'+key[0]+':0');
                args.push(...output[key],'-flush_packets','1','-f','rtp',
                    destination(key));
            }
            // A paired FFmpeg process has two direct outputs. Retire both
            // before splitting the pair or it would keep sending stale RTP.
            if (!both && paired() && streams.get(track).child) {
                const other=track==='video' ? 'audio' : 'video';
                const remaining=streams.get(other);
                await release(['video','audio']);
                if (closed) return;
                try {await select(other,remaining.mode,remaining.path);}
                catch {await select(other,defaults[other]);}
            } else await release(tracks);
            if (closed) return;
            const stdio=mode==='loop' ? ['ignore','ignore','ignore',input.fd] : 'ignore';
            child=live ? spawn('surestinfo-camera-stream',[camera,destination('video'),process.env.CAMERA_LATEST_FRAME_PATH ?? join(tmpdir(),'camera','latest.jpg')],
                {stdio:['ignore','ignore','inherit'],detached:true}) : spawn('ffmpeg',[...base,...args],{stdio});
            child.camera=!!live;
        } finally {
            if (mode==='loop') closeSync(input.fd);
        }
        for (const key of tracks) streams.set(key,{path,mode,child,paired:both});
        child.on('error',()=>{});
        child.once('close',()=>{
            const lost=tracks.filter(key=>streams.get(key).child===child);
            if (closed || !lost.length) return;
            for (const key of lost) streams.get(key).mode='unavailable';
            status();
            setTimeout(()=>{
                if (!closed) schedule(async ()=>{
                    for (const key of lost) {
                        if (streams.get(key).child!==child) continue;
                        const fallback = key==='audio' && capture==='auto' && mode==='monitor' ? 'lavfi' : defaults[key];
                        await select(key,fallback);
                    }
                    status();
                });
            },2000).unref();
        });
    }
    async function start() {
        if (streams.size) {
            if (paired() && !streams.get('video').child && !streams.get('audio').child) {
                try {return await select('both','loop',streams.get('video').path);}
                catch { /* The original recording may have been removed. */ }
            }
            for (const [track,stream] of streams) {
                if (stream.child) continue;
                try {await select(track,stream.mode,stream.path);}
                catch {await select(track,defaults[track]);}
            }
            return;
        }
        mkdirSync(process.env.XDG_RUNTIME_DIR,{mode:0o700,recursive:true});
        const display = [process.env.DISPLAY,'-screen','0','960x540x24','-nolisten','tcp'];
        const auth = process.env.XAUTHORITY;
        if (auth) {
            // Xauthority stores the family, then four length-prefixed fields.
            // The private cookie keeps other project UIDs off this display.
            const fields = [Buffer.alloc(0),Buffer.alloc(0),Buffer.from('MIT-MAGIC-COOKIE-1'),randomBytes(16)];
            const record = Buffer.concat([Buffer.from([255,255]),...fields.flatMap(field=>[Buffer.from([0,field.length]),field])]);
            writeFileSync(auth,record,{mode:0o600});
            display.push('-auth',auth);
        }
        for (const [bin,args] of [
            ['Xvfb',display],
            ['pulseaudio',['--daemonize=no','--exit-idle-time=-1','--disallow-exit','--load=module-null-sink sink_name=surest rate=48000 channels=2']]
        ]) {
            const child=spawn(bin,args,{stdio:'ignore',env:{...process.env,PULSE_SERVER:''}});
            child.on('error',()=>{});
            children.push(child);
        }
        for (const track of Object.keys(defaults)) {
            streams.set(track,{});
            await select(track,defaults[track]);
        }
    }
    const server = createServer(socket=>{
        socket.on('error',()=>{});
        socket.on('close',()=>{
            if (observers.delete(socket)) return;
            clients.delete(socket);
            if (closed || clients.size) return;
            clearTimeout(expiry);
            expiry = setTimeout(()=>schedule(async ()=>{
                if (closed || clients.size) return;
                await release(streams.keys());
            }),grace);
            expiry.unref();
        });
        const lines = createInterface({input:socket});
        lines.on('error',()=>socket.destroy());
        lines.on('line',line=>{
            let command;
            try {command=JSON.parse(line);} catch {return socket.destroy();}
            if (!command || typeof command!=='object') return socket.destroy();
            // Per-container observers opt in. Events are transient data, never
            // shell commands, media controls or input to the inference server.
            if (observers.has(socket)) return;
            if (command.action==='events' && !clients.has(socket)) {
                observers.add(socket);
                send(socket,{kind:'ready'});
                return;
            }
            if (command.action==='event') {
                if (!selected() || !clients.has(socket) || !command.data || Buffer.byteLength(line)>16384) return;
                const {name,payload}=command.data;
                if (typeof name!=='string' || !name || name.length>128) return;
                for (const observer of observers) {
                    if (observer.writableLength<65536) send(observer,{kind:'event',revision:command.revision,name,payload});
                }
                return;
            }
            schedule(async ()=>{
                if (closed || socket.destroyed) return;
                if (command.action==='park') {
                    clearTimeout(expiry);
                    for (const client of clients) client.destroy();
                    clients.clear();
                    await release(streams.keys());
                    socket.end('parked\n');
                    return;
                }
                if (!selected()) return socket.destroy();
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
        for (const observer of observers) observer.destroy();
        for (const client of clients) client.destroy();
        await queue;
        await release(streams.keys());
        await Promise.all(children.map(terminate));
    };
}
