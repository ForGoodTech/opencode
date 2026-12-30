// Match the web viewer's length-prefixed UTF-8 revision format. Shell files
// and live state have different revisions so input survives a data update.
import {createHash} from 'node:crypto';
import {constants,openSync,closeSync,readSync,fstatSync,lstatSync} from 'node:fs';
import {join} from 'node:path';

function revision(frame,keys) {
    const hash = createHash('sha256');
    function field(value) {
        const size = Buffer.alloc(8);
        size.writeBigUInt64BE(BigInt(Buffer.byteLength(value)));
        hash.update(size).update(value);
    }
    for (const key of ['type','schemaVersion','project',...keys]) {
        field(key);
        field(String(frame[key]));
    }
    for (const key of Object.keys(frame.files||{}).sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b)))) {
        field('file:'+key);
        field(frame.files[key]);
    }
    return hash.digest('hex');
}

function path(name) {
    if (typeof name!=='string' || name.length>512 || /[\\\x00-\x1f]/.test(name) ||
        name.split('/').some(part=>!part || part.startsWith('.'))) throw Error('Invalid app file path.');
    return name;
}

// Open each component relative to a pinned directory descriptor. A member
// cannot replace a parent with a link between validation and reading.
export function read(root,name,required=false,binary=false) {
    const parts = path(name).split('/');
    const handles = [];
    try {
        let dir = root;
        for (const [index,part] of parts.entries()) {
            const last = index===parts.length-1;
            const fd = openSync(join(dir,part),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK|
                (last ? 0 : constants.O_DIRECTORY));
            handles.push(fd);
            if (!last) {dir='/proc/self/fd/'+fd;continue;}
            const stat = fstatSync(fd);
            if (!stat.isFile() || stat.nlink!==1 || stat.size>2*1024*1024) throw Error('Unsafe or oversized app file.');
            const data = Buffer.alloc(stat.size);
            let offset=0;
            while (offset<data.length) {
                const bytes=readSync(fd,data,offset,data.length-offset,null);
                if (!bytes) throw Error('App file changed during read.');
                offset+=bytes;
            }
            if (fstatSync(fd).ctimeMs!==stat.ctimeMs) throw Error('App file changed during read.');
            if (binary) return data;
            return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data);
        }
    } catch(err) {
        if (!required && err.code==='ENOENT') return;
        throw Error('Check app files, UTF-8 encoding and the 2 MiB file limit.');
    } finally {for (const fd of handles) closeSync(fd);}
}

export function snapshot(root,project) {
    if (!lstatSync(join(root,'app-surface'),{throwIfNoEntry:false})) return;
    const file = (name,required)=>read(root,'app-surface/'+path(name),required);
    const raw = file('manifest.json');
    let manifest;
    try {manifest = JSON.parse(raw??'{}');}
    catch {throw Error('Invalid app manifest JSON.');}
    if (!manifest || typeof manifest!=='object' || Array.isArray(manifest)) throw Error('Invalid app manifest.');
    const {title='',entry='index.html',style='style.css',script='app.js',data='data.json',mediaMode='side',files=[]} = manifest;
    if (typeof title!=='string' || ![entry,style,script,data].every(v=>typeof v==='string') ||
        !['hidden','side','background','overlay'].includes(mediaMode) || !Array.isArray(files) ||
        files.length>124 || (data && [entry,style,script].includes(data))) throw Error('Check app manifest fields.');
    const shell = {type:'app.surface.bundle',schemaVersion:2,project,title,entry,style,script,data,mediaMode,files:Object.create(null)};
    let size = Buffer.byteLength(raw||'');
    function count(text) {
        size+=Buffer.byteLength(text);
        if (size>16*1024*1024) throw Error('App exceeds the 16 MiB limit.');
        return text;
    }
    for (const name of new Set([entry,...[style,script].filter(Boolean),...files])) {
        if (name===data && data) continue;
        const content = file(name,name===entry || files.includes(name));
        if (content!==undefined) shell.files[name] = count(content);
    }
    shell.revision = revision(shell,['title','entry','style','script','data','mediaMode']);
    const text = data ? file(data,files.includes(data)) : undefined;
    try {if (text!==undefined) JSON.parse(text);}
    catch {throw Error('Invalid live state JSON.');}
    const state = {type:'app.surface.state',schemaVersion:1,project,shellRevision:shell.revision,dataPath:data,
        present:text!==undefined,data:count(text??'null')};
    state.revision = revision(state,['shellRevision','dataPath','present','data']);
    return {shell,state};
}

export function mirror(root,project,emit) {
    let previous = {};
    function refresh(force=false) {
        let frames;
        try {frames=snapshot(root,project);}
        catch(error) {
            const status = error.code ? 'App surface unavailable.' : error.message;
            if (force || previous.error!==status) emit({type:'app.surface.error',project,status});
            previous={error:status};
            return;
        }
        if (!frames) {
            if (force || !previous.empty) emit({type:'app.surface.clear',project,status:'Waiting for app-surface/index.html'});
            previous={empty:true};
            return;
        }
        for (const key of ['shell','state']) {
            if (force || frames[key].revision!==previous[key]) emit(frames[key]);
            previous[key] = frames[key].revision;
        }
        delete previous.empty;
    }
    return refresh;
}
