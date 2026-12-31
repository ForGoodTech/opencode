// Only the coordinator commits app updates. An interrupted generation never
// exposes a half-written bundle to the project mirror.
import * as fs from 'node:fs';
import {join,dirname} from 'node:path';
import {execFileSync} from 'node:child_process';
import {read,snapshot} from './surface.mjs';
import {Refusal,requireValue} from './team-store.mjs';

const limit=2*1024*1024;
const revision=frames=>frames?.state.revision;

// The runtime targets Linux. Exchange two complete directories on the same
// volume without an interval in which app-surface is missing or incomplete.
function exchange(next,live) {
    execFileSync('python3',['-I','-S','-c',`
import ctypes,os,sys
swap=ctypes.CDLL(None,use_errno=True).renameat2
if swap(-100,os.fsencode(sys.argv[1]),-100,os.fsencode(sys.argv[2]),2):
    raise OSError(ctypes.get_errno(),'Cannot exchange application directories')
`,next,live],{stdio:'ignore',timeout:5000});
}

function copy(root,target) {
    let count=0;
    let size=0;
    function visit(dir) {
        for (const entry of fs.readdirSync(join(root,dir),{withFileTypes:true})) {
            requireValue(++count<=512 && !entry.name.startsWith('.'),'Check hidden files or the size of the app folder.');
            const name=join(dir,entry.name);
            if (entry.isDirectory()) {
                fs.mkdirSync(join(target,name),{mode:0o700});
                visit(name);
                continue;
            }
            requireValue(entry.isFile(),'The app folder cannot contain links or devices.');
            const text=read(root,name,true);
            size+=Buffer.byteLength(text);
            requireValue(size<=32*1024*1024,'Clean up unused app files before publishing.');
            fs.writeFileSync(join(target,name),text,{flag:'wx',mode:0o600});
        }
    }
    visit('app-surface');
}

function current(root) {
    const path=join(root,'app-surface');
    if (fs.lstatSync(path,{throwIfNoEntry:false})?.isDirectory() && !fs.readdirSync(path).length) return;
    return snapshot(root,'team');
}

export function publication(root,mutation) {
    const live=join(root,'app-surface');
    const evolve=mutation==='evolve-app';
    const before=current(root);
    const data=before?.shell.data;
    if (!evolve && (!data || data==='manifest.json')) return {blocked:'A data refresh requires an existing app with a state file. Enable application changes to create it.'};
    const files=new Map();
    const instructions=[
        'You are the designated publisher. Use si_team_publish with one complete UTF-8 file per call. Paths are relative to the project root app-surface folder.',
        'Inspect existing app files with si_team_read using app-surface/ paths. Preserve user input. No nested app or external assets.',
        evolve ? 'Create or evolve the requested app. Include index.html for a new app. Keep unchanged files. Use complete JSON for live data.' :
            'Refresh only '+data+' with a complete JSON baseline. No shell changes.',
        'Return UNCHANGED: with an explanation if nothing should change. Never claim that the viewer rendered an update.',
        'Existing app files: '+JSON.stringify(before ? ['manifest.json',...Object.keys(before.shell.files),data].filter(Boolean) : [])
    ].join('\n');
    function stage({path,content}) {
        requireValue(typeof path==='string' && path.length<=512 && path.split('/').every(part=>/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(part)),
            'Use a simple relative app path without hidden components.');
        requireValue(evolve || path===data,'Only the existing data file may change.');
        requireValue(typeof content==='string' && Buffer.byteLength(content)<=limit,'Use at most 2 MiB per file.');
        const next=new Map(files).set(path,content);
        requireValue(next.size<=128 && [...next.values()].reduce((n,text)=>n+Buffer.byteLength(text),0)<=8*limit,
            'The staged app exceeds the bundle limit.');
        files.set(path,content);
        return 'Staged '+path+' for validation.';
    }
    function commit() {
        requireValue(files.size,'Publisher did not stage an app update. Report an unchanged or blocked outcome when appropriate.');
        const tmp=fs.mkdtempSync(join(root,'.team-app-'));
        const next=join(tmp,'app-surface');
        try {
            fs.mkdirSync(next,{mode:0o700});
            if (before) copy(root,tmp);
            for (const [name,text] of files) {
                const file=join(next,name);
                fs.mkdirSync(dirname(file),{recursive:true,mode:0o700});
                fs.writeFileSync(file,text,{mode:0o600});
            }
            const {shell,state}=snapshot(tmp,'team');
            requireValue(shell.files[shell.entry].trim(),'Supply a nonempty app entry.');
            for (const name of files.keys()) {
                requireValue(name==='manifest.json' || name===shell.data || Object.hasOwn(shell.files,name),
                    'Declare staged assets in manifest.json.');
            }
            requireValue(revision(current(root))===revision(before),'The app changed during this run. Review before retrying.');
            if (!evolve || (files.size===1 && files.has(data))) {
                requireValue(shell.revision===before.shell.revision && state.present,'Data refresh would change the app shell.');
                fs.renameSync(join(next,data),join(live,data));
            } else if (before) exchange(next,live);
            else fs.renameSync(next,live);
            for (const [name,text] of files) {
                console.error(new Date().toISOString()+' - surestinfo.app-surface.child.file-write.'+name+' - '+Buffer.byteLength(text)+' bytes');
            }
        } catch (error) {
            if (error instanceof Refusal) throw error;
            throw new Refusal('App validation or publication failed. Check the manifest, JSON, file sizes and project storage.');
        } finally {
            fs.rmSync(tmp,{force:true,recursive:true});
        }
    }
    return {instructions,stage,commit,paths:()=>[...files.keys()].map(name=>'app-surface/'+name)};
}
