// Each invocation receives one bounded request from the gateway over stdin.
// Keep every parent open while using its children. A workspace process can
// change a path after validation, including by replacing it with a symlink.
import * as fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const {O_NOFOLLOW, O_DIRECTORY, O_NONBLOCK, O_RDONLY, O_WRONLY, O_CREAT, O_EXCL, O_APPEND} = fs.constants;
const block = 512 * 1024;
const limit = 5 * 1024 * 1024;
const token = /^[a-f0-9]{32}$/;
const hash = value=>createHash('sha256').update(value).digest('hex');
const path = fd=>'/proc/self/fd/'+fd;
function check(ok, code='invalid') {
    if (!ok) throw Error(code);
}
function valid(name) {
    return name && !name.startsWith('.') && name.trim() && !/[\\\x00-\x1f\x7f]/.test(name)
        && Buffer.byteLength(name)<=255;
}
function split(value) {
    const parts = value.split('/');
    check(parts.length<=64 && Buffer.byteLength(value)<=2048 && parts.every(valid));
    return parts;
}
function regular(stat) {
    return stat.isFile() && stat.nlink===1;
}
function identity(stat) {
    return hash([stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':'));
}
function read(fd,length,offset) {
    const data = Buffer.alloc(length);
    check(fs.readSync(fd,data,0,length,offset)===length,'changed');
    return data;
}

export function files(req, binary=false) {
    const {op,transfer,size,offset=0} = req;
    const image = op==='image';
    const opened = [];
    function open(name,flags) {
        const fd = fs.openSync(name,flags|O_NOFOLLOW|O_NONBLOCK,0o600);
        opened.push(fd);
        if (!(flags & O_DIRECTORY)) check(regular(fs.fstatSync(fd)));
        return fd;
    }
    function dir(parts,create=false) {
        let fd = open(image ? tmpdir() : '.',O_DIRECTORY);
        for (const [index,part] of [image ? 'si-images' : 'uploads',...parts].entries()) {
            const next = join(path(fd),part);
            if (create) {
                try {fs.mkdirSync(next,{mode:0o700});}
                catch(err) {if (err.code!=='EEXIST') throw err;}
            }
            fd = open(next,O_DIRECTORY);
            if (create && index===0 && !image) {
                try {
                    const ignore = open(join(path(fd),'.gitignore'),O_WRONLY|O_CREAT|O_EXCL);
                    fs.writeFileSync(ignore,'*\n');
                } catch(err) {if (err.code!=='EEXIST') throw err;}
            }
        }
        return fd;
    }
    try {
        if (op==='list') {
            const root = path(dir(req.path ? split(req.path) : [],!req.path));
            const disk = fs.statfsSync(root);
            const result = {items:[],free:disk.bavail*disk.bsize};
            let bytes = 0;
            for (const name of fs.readdirSync(root).sort()) {
                if (!valid(name) || name<=(req.cursor||'')) continue;
                const info = fs.lstatSync(join(root,name));
                if (!info.isDirectory() && !regular(info)) continue;
                const item = {name,directory:info.isDirectory(),size:info.size,modified:info.mtimeMs};
                bytes += Buffer.byteLength(JSON.stringify(item))+1;
                if (bytes>12000) {
                    result.next = result.items.at(-1).name;
                    break;
                }
                result.items.push(item);
            }
            return result;
        }
        const parts = image ? [] : split(req.path);
        const name = parts.pop();
        const parent = dir(parts,image || op==='begin' || op==='mkdir');
        const root = path(parent);
        const target = image ? '' : join(root,name);
        if (op==='mkdir') {
            fs.mkdirSync(target,{mode:0o700});
            return {};
        }
        if (op==='delete' || op==='move') {
            const info = fs.lstatSync(target);
            check(info.isDirectory() || regular(info));
            if (op==='delete') {
                if (info.isDirectory()) fs.rmdirSync(target);
                else fs.unlinkSync(target);
            } else {
                const parts = split(req.destination);
                const dest = parts.pop();
                const folder = dir(parts);
                // GNU mv -nT refuses to replace a destination or descend into
                // a directory. Inherit just the two verified directories.
                execFileSync('/usr/bin/mv',['-nT','--',join(path(3),name),join(path(4),dest)],
                    {stdio:['ignore','ignore','ignore',parent,folder]});
                check(!fs.lstatSync(target,{throwIfNoEntry:false}),'exists');
            }
            return {};
        }
        check(Number.isSafeInteger(size) && size>=0 && Number.isSafeInteger(offset) && offset>=0 && offset<=size);
        if (op==='read') {
            const fd = open(target,O_RDONLY);
            const stat = fs.fstatSync(fd,{bigint:true});
            const key = identity(stat);
            check(Number(stat.size)===size && (offset===0 ? !transfer : transfer===key),'changed');
            const data = read(fd,Math.min(block,size-offset),offset);
            check(identity(fs.fstatSync(fd,{bigint:true}))===key,'changed');
            return {transfer:key,digest:hash(data),data:binary ? data : data.toString('base64')};
        }
        check(typeof transfer==='string' && token.test(transfer));
        check(size<=(image ? limit : 1024**3),'size');
        const tmp = join(root,image ? transfer : '.si-upload-'+hash(JSON.stringify([transfer,name,size])));
        if (op==='cancel') {
            fs.unlinkSync(tmp);
            return {};
        }
        if (op==='begin' || (image && !offset)) {
            // Reclaim interrupted transfers when the next upload starts.
            const expiry = image ? 30*60000 : 86400000;
            for (const item of fs.readdirSync(root)) {
                if (!(image ? token : /^\.si-upload-[a-f0-9]{64}$/).test(item)) continue;
                const file = join(root,item);
                const stat = fs.lstatSync(file);
                if (regular(stat) && Date.now()-stat.mtimeMs>expiry) fs.unlinkSync(file);
            }
        }
        if (op==='begin') {
            check(!fs.lstatSync(target,{throwIfNoEntry:false}),'exists');
            const fd = open(tmp,O_WRONLY|O_CREAT);
            const used = fs.fstatSync(fd).size;
            const disk = fs.statfsSync(root);
            check(used<=size && disk.bavail*disk.bsize>=size-used+64*1024**2,'space');
            return {offset:used};
        }
        if (op==='finish') {
            const fd = open(tmp,O_RDONLY);
            check(fs.fstatSync(fd).size===size && offset===size,'changed');
            fs.fsyncSync(fd);
            fs.linkSync(tmp,target);
            fs.unlinkSync(tmp);
            return {};
        }
        check(op==='append' || image);
        const data = Buffer.from(req.data,'base64');
        check(data.length>0 && data.length===Math.min(block,size-offset) && hash(data)===req.digest,'changed');
        const fd = open(tmp,O_WRONLY|O_APPEND|(image && !offset ? O_CREAT|O_EXCL : 0));
        check(fs.fstatSync(fd).size===offset,'changed');
        const disk = fs.statfsSync(root);
        check(disk.bavail*disk.bsize>=data.length+(image ? 8 : 64)*1024**2,'space');
        check(fs.writeSync(fd,data)===data.length,'space');
        return {offset:offset+data.length};
    } finally {
        for (const fd of opened) fs.closeSync(fd);
    }
}

// Images are single-use references in this container's tmpfs. Only raster
// formats accepted by native model providers can become prompt file parts.
export function images(ids=[]) {
    check(Array.isArray(ids) && ids.length<=16);
    let total = 0;
    return ids.map(id=>{
        check(typeof id==='string' && token.test(id));
        const parent = fs.openSync(join(tmpdir(),'si-images'),O_DIRECTORY|O_NOFOLLOW);
        try {
            const file = join(path(parent),id);
            const fd = fs.openSync(file,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);
            try {
                const stat = fs.fstatSync(fd);
                total += stat.size;
                check(regular(stat) && stat.size<=limit && total<=4*limit);
                fs.unlinkSync(file);
                const data = read(fd,stat.size,0);
                const hex = data.subarray(0,12).toString('hex');
                const ext = hex.startsWith('89504e470d0a1a0a') ? 'png' : hex.startsWith('ffd8ff') ? 'jpeg'
                    : /^47494638(37|39)61/.test(hex) ? 'gif' : /^52494646.{8}57454250/.test(hex) ? 'webp' : '';
                check(ext);
                const mime = 'image/'+ext;
                return {type:'file',mime,url:'data:'+mime+';base64,'+data.toString('base64')};
            } finally {fs.closeSync(fd);}
        } finally {fs.closeSync(parent);}
    });
}

export function fileError(error) {
    return {error:({EEXIST:'exists',ENOENT:'missing',ENOTEMPTY:'nonempty',ENOSPC:'space'})[error.code] ||
        (['changed','exists','size','space','stale'].includes(error.message) ? error.message : 'invalid')};
}

if (import.meta.main) {
    try {
        const input = JSON.parse(fs.readFileSync(0,'utf8'));
        process.stdout.write(JSON.stringify(files(input)));
    } catch(err) {
        process.stdout.write(JSON.stringify(fileError(err)));
    }
}
