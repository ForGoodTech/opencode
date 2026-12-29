// Build can request media with its existing scoped editor. A request contains
// only validated track sources, never a shell command or a network location.
import {openSync,closeSync,fstatSync,readSync,constants} from 'node:fs';
import {createConnection} from 'node:net';
import {endpoint} from './media.mjs';

export const presentationFile='surestinfo-presentation.json';

function snapshot() {
    let fd;
    try {
        fd=openSync(presentationFile,constants.O_RDONLY|constants.O_NONBLOCK|constants.O_NOFOLLOW);
        const stat=fstatSync(fd,{bigint:true});
        if (!stat.isFile() || stat.nlink!==1n || stat.size>8192n) return {revision:'unsafe'};
        const bytes=Buffer.alloc(Number(stat.size));
        if (readSync(fd,bytes)!==bytes.length || fstatSync(fd,{bigint:true}).ctimeNs!==stat.ctimeNs) throw Error();
        return {revision:stat.ino+'-'+stat.ctimeNs,body:bytes.toString('utf8')};
    } catch(error) {
        return error.code==='ENOENT' ? {} : {revision:'unsafe'};
    } finally {
        if (fd!==undefined) closeSync(fd);
    }
}

async function change(track,value) {
    const loop=value.startsWith('uploads/');
    const mode=loop ? 'loop' : value;
    const socket=createConnection(endpoint);
    socket.setTimeout(12000,()=>socket.destroy(Error('Media timeout')));
    socket.write(JSON.stringify({action:'media',track,mode,path:loop ? value : undefined})+'\n');
    let result='';
    try {
        for await (const bytes of socket) result+=bytes;
        const status=JSON.parse(result);
        if (track==='both' ? !status.paired : status[track]!==mode) throw Error('Media switch failed');
    } finally {socket.destroy();}
}

// Apply changes once at the end of a successful Build request. A restored
// volume, Plan request or ordinary project open must never start a recording.
export function capturePresentation() {
    const before=snapshot().revision;
    return async ()=>{
        const {revision,body}=snapshot();
        if (!revision || before===revision) return;
        const request=JSON.parse(body);
        const entries=Object.entries(request);
        if (!entries.length || entries.some(([track,value])=>
            !['audio','video'].includes(track) || typeof value!=='string' ||
            !(value.startsWith('uploads/') || (track==='audio' ? value==='monitor' : ['idle','desktop'].includes(value))))) throw Error();
        if (request.video && request.video===request.audio) return change('both',request.video);
        for (const [track,value] of entries) await change(track,value);
    };
}
