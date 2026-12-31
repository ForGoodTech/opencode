// Inspect finalized MP4s after a Build deadline. Keep every directory open
// while resolving children and pass only a verified file descriptor to FFprobe.
import * as fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';

const flags=fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK;
const safe=name=>!name.startsWith('.') && !/[\\\x00-\x1f\x7f]/.test(name);
const identity=stat=>[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');

function visit(inspect) {
    let budget=512;
    function walk(path,relative,depth) {
        const fd=fs.openSync(path,flags|fs.constants.O_DIRECTORY);
        try {
            for (const item of fs.readdirSync('/proc/self/fd/'+fd,{withFileTypes:true})) {
                if (!budget--) return true;
                if (!safe(item.name)) continue;
                const name=relative+'/'+item.name;
                const source=join('/proc/self/fd/'+fd,item.name);
                if (item.isDirectory() && depth<4) {
                    if (walk(source,name,depth+1)) return true;
                } else if (item.isFile() && /\.mp4$/i.test(item.name) && name.length<=240) {
                    if (inspect(source,name)) return true;
                }
            }
        } finally {fs.closeSync(fd);}
    }
    try {walk('uploads','uploads',0);}
    catch {
        // Missing or unavailable files are never reported as completed.
    }
}

export function captureVideos() {
    const before=new Map();
    visit((path,name)=>{
        const stat=fs.lstatSync(path,{bigint:true,throwIfNoEntry:false});
        if (stat?.isFile()) before.set(name,identity(stat));
    });
    return ()=>{
        const saved=[];
        let probes=0;
        visit((path,name)=>{
            const fd=fs.openSync(path,flags);
            try {
                const stat=fs.fstatSync(fd,{bigint:true});
                const version=identity(stat);
                if (!stat.isFile() || stat.nlink!==1n || !stat.size || before.get(name)===version) return;
                probes++;
                const result=JSON.parse(execFileSync('ffprobe',['-v','error','-protocol_whitelist','file','-f','mov',
                    '-show_entries','stream=codec_type:format=duration','-of','json','/proc/self/fd/3'],
                    {stdio:['ignore','pipe','ignore',fd],timeout:1400,maxBuffer:8192}));
                if (result.streams?.some(stream=>stream.codec_type==='video') &&
                    Number(result.format?.duration)>0 && identity(fs.fstatSync(fd,{bigint:true}))===version) saved.push(name);
            } catch {
                // A partial render or a file that changed is not a verified result.
            } finally {fs.closeSync(fd);}
            return probes>=3;
        });
        return saved;
    };
}
