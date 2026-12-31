// Read a public evidence source and render short captioned, narrated clips.
// No provider credentials or model-supplied command lines reach either process.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Refusal,requireValue} from './team-store.mjs';

const exec=promisify(execFile);
export const videoTimeout=120000;
const origins=new Set(['https://earthquake.usgs.gov','https://www.seismicportal.eu']);
export async function source(value,signal) {
    const url=new URL(value);
    requireValue(origins.has(url.origin) && !url.username && !url.password,'Choose a public USGS or EMSC feed URL.');
    const response=await fetch(url,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])});
    requireValue(response.ok,'The public feed is unavailable.');
    const chunks=[];
    let bytes=0;
    for await (const chunk of response.body) {
        bytes+=chunk.length;
        requireValue(bytes<=2*1024*1024,'Choose a smaller time window.');
        chunks.push(chunk);
    }
    const data=JSON.parse(Buffer.concat(chunks).toString());
    requireValue(Array.isArray(data.features),'Expected a GeoJSON event feed.');
    return JSON.stringify({source:url.href,observedAt:new Date().toISOString(),total:data.features.length,
        events:data.features.slice(0,100).map(({id,properties,geometry})=>({id,time:properties.time||properties.time_lastupdate,
            magnitude:properties.mag,location:properties.place||properties.flynn_region,coordinates:geometry?.coordinates,
            detail:properties.url||properties.unid}))});
}

export async function video(title,narration,signal) {
    requireValue(typeof title==='string' && title.trim() && title.length<=100 &&
        typeof narration==='string' && narration.trim() && narration.length<=800,'Supply a title and up to 800 characters of narration.');
    const cwd=await mkdtemp(join(tmpdir(),'si-team-video-'));
    try {
        await writeFile(join(cwd,'speech.txt'),narration);
        await writeFile(join(cwd,'title.txt'),title.match(/.{1,30}(?:\s|$)|.{1,30}/gu)?.join('\n')||title);
        await writeFile(join(cwd,'caption.txt'),narration.match(/.{1,62}(?:\s|$)|.{1,62}/gu)?.slice(0,6).join('\n')||'');
        const options={cwd,signal:AbortSignal.any([signal,AbortSignal.timeout(videoTimeout)]),maxBuffer:256*1024};
        await exec('kokoro',['voice.wav','--input','speech.txt'],options);
        const font='/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
        const overlay=(file,size,y,color)=>'drawtext=fontfile='+font+':textfile='+file+':expansion=none:fontsize='+size+':x=50:y='+y+':fontcolor='+color;
        await exec('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color=c=0x132538:s=960x540:r=15',
            '-i','voice.wav','-vf',overlay('title.txt',40,36,'white')+','+overlay('caption.txt',23,235,'0xddeeff'),
            '-t','90','-shortest','-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-c:a','aac','-b:a','64k','-movflags','+faststart','clip.mp4'],options);
        const bytes=await readFile(join(cwd,'clip.mp4'));
        requireValue(bytes.length<=2*1024*1024,'Shorten the narration to fit the clip limit.');
        return bytes;
    } catch (error) {
        if (signal.aborted || error instanceof Refusal) throw error;
        throw new Refusal('Video rendering failed. Check the Kokoro and FFmpeg runtime tools.');
    } finally {await rm(cwd,{recursive:true,force:true});}
}
