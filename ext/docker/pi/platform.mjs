// One viewer subscription over docker exec. A closed stdin retires the
// subscription without terminating the native server or the media supervisor.
import {createConnection} from 'node:net';
import {createInterface} from 'node:readline';
import {mirror} from './surface.mjs';
import {endpoint} from './media.mjs';

const emit = data=>process.stdout.write(JSON.stringify(data)+'\n');
let shell;
const refresh = mirror(process.cwd(),process.argv[2],frame=>{
    if (frame.type==='app.surface.bundle') shell=frame.revision;
    if (frame.type==='app.surface.clear' || frame.type==='app.surface.error') shell=undefined;
    emit(frame);
});
const media = createConnection(endpoint);
media.on('error',()=>emit({kind:'media',error:'Media service unavailable.'}));
media.on('connect',()=>media.write('{"action":"subscribe"}\n'));
createInterface({input:media}).on('error',()=>media.destroy()).on('line',line=>{
    if (process.stdout.writableLength<512*1024 || line.startsWith('{"kind":"media"')) process.stdout.write(line+'\n');
});
// A killed Docker client may never close this process's stdin. Expire
// orphaned subscriptions even if the service and media remain healthy.
const lease = setTimeout(()=>process.exit(0),90000);
const input = createInterface({input:process.stdin});
input.on('line',line=>{
    lease.refresh();
    const message = JSON.parse(line);
    if (message.action==='sync') refresh(true);
    if (message.action==='event' && shell && shell===message.id && media.writable && media.writableLength<65536) {
        media.write(JSON.stringify({action:'event',revision:shell,data:message.data})+'\n');
    }
});
const timer = setInterval(()=>{if (!process.stdout.writableLength) refresh();},1500);
input.on('close',()=>{clearTimeout(lease);clearInterval(timer);media.destroy();});
refresh();
