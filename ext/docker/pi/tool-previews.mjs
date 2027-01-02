// Keep agent-generated previews small in the provider request. The saved
// session and any human-supplied image parts retain their original data.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const count=4;
const limit=128*1024;
const raster=/^data:image\/(?:png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/;
const note='[Tool image previews are limited. Original files are available in the project.]';

function image(part) {
    return typeof part.mime==='string' && part.mime.startsWith('image/');
}

function resize(url) {
    const match=typeof url==='string' && url.length<=8*1024*1024 && raster.exec(url);
    if (!match) return;
    try {
        const jpeg=execFileSync('ffmpeg',['-nostdin','-v','error','-protocol_whitelist','pipe',
            '-f','image2pipe','-max_pixels','16777216','-i','pipe:0','-vf',
            "scale='min(512,iw)':'min(512,ih)':force_original_aspect_ratio=decrease",
            '-frames:v','1','-threads','1','-c:v','mjpeg','-q:v','5','-f','image2pipe','pipe:1'],
            {input:Buffer.from(match[1],'base64'),timeout:3000,maxBuffer:limit,stdio:['pipe','pipe','ignore']});
        const encoded=jpeg.toString('base64');
        if (jpeg.length && encoded.length<=limit) return 'data:image/jpeg;base64,'+encoded;
    } catch {
        // An unreadable or oversized tool attachment stays local.
    }
}

export default {id:"surestinfo.previews",async setup({session}) {
    const cache=new Map();
    function preview(url) {
        if (typeof url!=='string' || url.length>8*1024*1024) return;
        const key=createHash('sha256').update(url).digest('hex');
        if (!cache.has(key)) {
            if (cache.size>=16) cache.delete(cache.keys().next().value);
            cache.set(key,resize(url));
        }
        return cache.get(key);
    }
    await session.hook('context',output=>{
            let remaining=count,attempts=count*2;
            const seen=new Set();
            // Start with the most recent tool results, then leave the
            // chronological order of the surviving parts intact.
            for (let index=output.messages.length-1;index>=0;index--) {
                const message=output.messages[index];
                if (message.role!=='tool' && message.role!=='assistant') continue;
                const content=message.content.map(part=>{
                    if (part.type!=='tool-result' || part.result.type!=='content' || !part.result.value.some(image)) return part;
                    const value=[];
                    for (const file of part.result.value) {
                        if (!image(file)) {value.push(file);continue;}
                        if (!remaining || !attempts) continue;
                        attempts--;
                        const uri=preview(file.uri);
                        if (!uri || seen.has(uri)) continue;
                        seen.add(uri);
                        remaining--;
                        value.push({...file,mime:'image/jpeg',uri});
                    }
                    value.push({type:'text',text:note});
                    return {...part,result:{type:'content',value}};
                });
                output.messages[index]={...message,content};
            }
    });
}};
