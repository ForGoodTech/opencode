// Only the runtime owns this directory. Never replace a pre-existing user
// folder, follow workspace links or write the project's root AGENTS.md.
import {read as readSource} from './surface.mjs';
import * as fs from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {join} from 'node:path';

export class Refusal extends Error {}
export function requireValue(value, message) {
    if (!value) throw new Refusal(message);
}

export function roster(input) {
    requireValue(typeof input?.masterSpecification==='string' && Array.isArray(input.teamMembers)
        && input.teamMembers.length<=16, 'Use a specification with at most 16 agents.');
    const ids = new Set();
    const folders = new Set();
    const members = input.teamMembers.map(item=>{
        requireValue(typeof item?.name==='string' && typeof item.workspaceName==='string' &&
            (item.execution===undefined || (item.execution && typeof item.execution==='object')),
            'Each agent needs a name and a workspace.');
        const {id,name,workspaceName,state,execution={}} = item;
        const folder = workspaceName.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
        requireValue(typeof id==='string' && /^[a-zA-Z0-9-]{1,64}$/.test(id) && !ids.has(id)
            && name.trim() && folder && folder.length<=80 && !folders.has(folder)
            && ['draft','paused','enabled'].includes(state),'Use unique agent IDs and folders, names and valid agent states.');
        ids.add(id);
        folders.add(folder);
        const {intervalSeconds=null,timeoutSeconds=1200,mutation='data-only',publisher=false} = execution;
        requireValue(intervalSeconds===null || (Number.isInteger(intervalSeconds) && intervalSeconds>=1 && intervalSeconds<=31536000),
            'Choose a repeat interval between one second and one year.');
        requireValue(Number.isInteger(timeoutSeconds) && timeoutSeconds>=1 && timeoutSeconds<=86400,
            'Choose a timeout between one second and one day.');
        requireValue(typeof publisher==='boolean' && ['data-only','evolve-app'].includes(mutation),
            'Choose a valid application change policy and publisher setting.');
        const fields = {id,name,workspaceName,state,workspacePath:'team/workspaces/'+folder,
            execution:{intervalSeconds,timeoutSeconds,mutation,publisher}};
        for (const key of ['role','subSpecification','periodicity','agentsMdSpecific','humanNotes']) {
            requireValue(typeof (item[key]??'')==='string','Invalid agent instructions.');
            fields[key] = item[key]??'';
        }
        return fields;
    });
    requireValue(members.filter(m=>m.execution.publisher).length<=1,'Designate only one application publisher.');
    for (const [index,member] of members.entries()) {
        for (const folder of dependencies(member)) {
            requireValue(members.slice(0,index).some(m=>m.workspacePath==='team/workspaces/'+folder),
                'Requires must name earlier agent folders in roster order.');
        }
    }
    return {masterSpecification:input.masterSpecification,teamMembers:members};
}

// Optional prerequisites use the existing saved sub-specification field.
export function dependencies(member) {
    return [...new Set([...member.subSpecification.matchAll(/^Requires:[ \t]*(.*)$/gim)]
        .flatMap(match=>match[1].split(',').map(value=>value.trim().toLowerCase())))];
}

const marker = '.surestinfo-opencode.json';
const info = file=>fs.lstatSync(file,{throwIfNoEntry:false});
function read(file) {
    const stat = info(file);
    requireValue(stat?.isFile() && stat.nlink===1 && stat.size<=2*1024*1024,'Unsafe or oversized Team file.');
    return fs.readFileSync(file,'utf8');
}
function write(file,data) {
    const tmp = file+'.'+randomUUID();
    fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600});
    fs.renameSync(tmp,file);
}
function directory(path) {
    if (!info(path)) fs.mkdirSync(path,{mode:0o700});
    requireValue(info(path).isDirectory(),'Team directories cannot be links.');
    return path;
}

export function store(project) {
    const root = join(project,'team');
    const file = join(root,marker);
    const work = join(root,'workspaces');
    function owned() {
        requireValue(info(root)?.isDirectory() && info(file)?.isFile(),
            'This project already contains an unmanaged team folder. Move it before saving a Team.');
    }
    function workspace(member) {
        owned();
        directory(work);
        return directory(join(project,member.workspacePath));
    }
    function load() {
        if (!info(root)) return;
        owned();
        const state = JSON.parse(read(file));
        const saved = roster(state.roster);
        return {...state,roster:saved};
    }
    function persist(state) {
        owned();
        write(file,JSON.stringify(state));
    }
    function save(state,previous) {
        if (!previous) {
            requireValue(!info(root),'The team folder already exists.');
            fs.mkdirSync(root,{mode:0o700});
            write(file,JSON.stringify(state));
        }
        owned();
        directory(work);
        const keep = new Set();
        for (const member of state.roster.teamMembers) {
            const path = workspace(member);
            keep.add(member.workspacePath);
            const target = join(path,'AGENTS.md');
            const start = '<!-- surestinfo-opencode-member:start -->';
            const end = '<!-- surestinfo-opencode-member:end -->';
            const before = info(target) ? read(target) : '';
            const notes = before.replace(/<!-- surestinfo-opencode-member:start -->[\s\S]*?<!-- surestinfo-opencode-member:end -->\n?/g,'');
            const body = [state.roster.masterSpecification,member.name,member.role,member.subSpecification,
                member.agentsMdSpecific,member.humanNotes].filter(Boolean).join('\n\n').replaceAll('<!-- surestinfo-opencode-member:', '&lt;!-- surestinfo-opencode-member:');
            write(target,[start,body,end,notes].join('\n'));
        }
        persist(state);
        for (const member of previous?.roster.teamMembers||[]) {
            if (!keep.has(member.workspacePath)) fs.rmSync(join(project,member.workspacePath),{recursive:true,force:true});
        }
    }
    function reserve(id) {
        owned();
        const key=createHash('sha256').update(id).digest('hex');
        const path=join(directory(join(root,'.batches')),key);
        requireValue(!info(path),'This run was already submitted.');
        fs.writeFileSync(path,'',{flag:'wx',mode:0o600});
    }
    function record(member,item,markdown,files=new Map(),publish) {
        const path = workspace(member);
        requireValue(/^[a-f0-9-]{36}$/.test(item.runId),'Invalid Team run ID.');
        const runs = directory(join(directory(join(path,'results')),'runs'));
        const target = join(runs,item.runId);
        const tmp=fs.mkdtempSync(join(runs,'.pending-'));
        let movie;
        try {
            if (markdown) write(join(tmp,'report.md'),markdown);
            for (const [name,text] of files) write(join(tmp,name),text);
            write(join(tmp,'receipt.json'),JSON.stringify(item));
            // Verify that all member artifacts can be stored before swapping the live app.
            if (files.has('briefing.mp4')) {
                const output=join(directory(join(project,'uploads')),'team-'+item.runId+'.mp4');
                fs.copyFileSync(join(tmp,'briefing.mp4'),output,fs.constants.COPYFILE_EXCL);
                movie=output;
            }
            publish?.();
            fs.renameSync(tmp,target);
        } catch (error) {
            if (movie) fs.unlinkSync(movie);
            throw error;
        } finally {
            fs.rmSync(tmp,{recursive:true,force:true});
        }
        if (markdown) write(join(path,'result.md'),markdown);
    }
    function sources(jobs) {
        let remaining=96000;
        return jobs.map(job=>{
            const files=[];
            for (const path of job.outputs||[]) {
                if (!remaining || !job.hashes?.[path] || !path.startsWith('team/workspaces/') || path.endsWith('.mp4')) continue;
                const text=readSource(project,path,true);
                requireValue(createHash('sha256').update(text).digest('hex')===job.hashes[path],'A Team output changed. Review it before refreshing results.');
                const excerpt=text.slice(0,Math.min(remaining,8000));
                remaining-=excerpt.length;
                files.push({path,text:excerpt,truncated:excerpt.length<text.length});
            }
            return {member:job.memberName,status:job.status,summary:job.summary,outputs:job.outputs,files};
        });
    }
    function report(markdown) {
        owned();
        const results=directory(join(root,'results'));
        const history=directory(join(results,'history'));
        const id=randomUUID();
        write(join(history,id+'.md'),markdown);
        write(join(results,'latest.md'),markdown);
        write(join(root,'report.md'),markdown);
        requireValue(read(join(results,'latest.md'))===markdown,'Could not verify the saved Team report.');
        return id;
    }
    function remove() {
        owned();
        const trash = join(project,'.removed-team-'+randomUUID());
        fs.renameSync(root,trash);
        fs.rmSync(trash,{recursive:true,force:true});
    }
    return {load,persist,save,reserve,record,sources,report,remove};
}
