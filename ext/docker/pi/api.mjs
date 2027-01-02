import {wait} from './native-request.mjs';
import {history,reply,transcript,entry,observe} from './turns.mjs';
import {images} from './files.mjs';
import {catalog,settings} from './settings.mjs';
// OpenCode v2 sessions and message parts are native to this runtime.
// Pass only fixed categories across the boundary. Provider messages can
// contain account identifiers, response bodies and credential material.
function failure(error) {
    const code = error.status;
    if (code === 402 && /balance is empty/i.test([error.message,error.response?.body].join(' '))) return 'balance';
    if ([400,401,402,403,404,429].includes(code)) return String(code);
    if (code===408 || code===504) return 'timeout';
    if (code >= 500 && code <= 599) return 'upstream';
    if (error.type === 'ProviderModelNotFoundError' || error.type === 'ModelNotFoundError') return '404';
    if (error.type === 'ProviderAuthError') return '401';
    if (error.type === 'MessageAbortedError') return 'cancelled';
    return 'generation';
}

export async function execute(base, request, model, emit, {headers, signal, team, options, permissions=[]} = {}) {
    async function api(path, body, method = body === undefined ? 'GET' : 'POST', requestSignal = signal) {
        const response = await fetch(base + path, body === undefined ? {method, headers, signal:requestSignal} : {
            method, headers:{...headers,'content-type':'application/json'}, body:JSON.stringify(body), signal:requestSignal
        });
        if (!response.ok) throw Error('OpenCode request failed');
        if (response.status===204) return true;
        const result=await response.json();
        return result.data ?? result;
    }
    if (request.type==='oc.settings') {
        const limit = AbortSignal.timeout(30000);
        const deadline = signal ? AbortSignal.any([limit,signal]) : limit;
        return settings(path=>api(path,undefined,'GET',deadline),request,model,emit,options,deadline);
    }
    // Bound each frame even for JSON-escaped control characters and emoji.
    function text(kind, value) {
        const chars = Array.from(value);
        for (let i=0; i<chars.length; i+=1800) emit({kind, text:chars.slice(i,i+1800).join(''),...(kind==='intermediate' && i ? {continued:true} : {})});
    }
    function session(kind, value) {
        emit({kind, session:value.id, title:(value.title||"Untitled").slice(0,250), createdAt:Math.floor(value.time.created/1000)});
    }
    if (request.type === 'oc.rename' || request.type === 'oc.delete') {
        if (!signal || !/^ses_[A-Za-z0-9_-]{1,100}$/.test(request.session)) throw Error('session');
        const path = '/session/'+request.session;
        if (request.type === 'oc.delete') {
            // Native removal can log an error and still return true.
            // Confirm the session is gone before removing its card.
            if (await api(path, undefined, 'DELETE') !== true) throw Error('delete');
            const check = await fetch(base+path,{headers,signal});
            await check.body?.cancel();
            if (check.status !== 404) throw Error('delete');
            emit({kind:'deleted',session:request.session});
            return;
        }
        await api(path,{title:request.text.trim()},'PATCH');
        session('renamed',await api(path));
        return;
    }
    emit({kind:'model', model});
    if (request.type === 'oc.list') {
        for (const s of await api('/session?limit=100')) {
            if (!s.parentID) session('session', s);
        }
        return;
    }
    if (request.type==='oc.prompt' && options?.mcp && Object.values(options.mcp).some(m=>m.enabled!==false)) {
        const timeout=AbortSignal.timeout(25000);
        const deadline=signal ? AbortSignal.any([signal,timeout]) : timeout;
        await catalog(path=>api(path,undefined,'GET',deadline),deadline).catch(()=>signal?.throwIfAborted());
    }
    let attachments;
    try { attachments = images(request.images); }
    catch { return emit({kind:'fault',code:'attachment'}); }
    const split=model.indexOf('/');
    const selection={providerID:model.slice(0,split),id:model.slice(split+1)};
    const agent=request.agent || 'build';
    let id=request.session;
    if (!id && request.type==='oc.prompt') {
        const created=await api('/session',{agent,model:selection,
            title:team ? 'SurestInfo Team' : request.text.trim().slice(0,72),
            permissions:team ? [{action:'*',resource:'*',effect:'deny'},
                ...permissions.map(action=>({action,resource:'*',effect:'allow'}))] : undefined});
        id=created.id;
        session('created', created);
    }
    if (!/^ses_[A-Za-z0-9_-]{1,100}$/.test(id)) throw Error('session');
    const path='/session/'+id;
    const recent=async()=> (await api(path+'/message?order=desc&limit=100')).reverse();
    if (request.type==='oc.rewind') {
        const rows=await recent();
        const first=rows.findIndex(item=>item.type==='user' && item.id===request.turnId);
        if (first<0 || rows.at(-1)?.id!==request.tailId) return emit({kind:'fault',code:'changed'});
        try {
            await api(path+'/revert/stage',{messageID:request.turnId,files:false});
            await api(path+'/revert/commit',undefined,'POST');
            if ((await recent()).some(item=>item.id===request.turnId)) throw Error();
        } catch {
            await api(path+'/revert',undefined,'DELETE').catch(()=>{});
            return emit({kind:'fault',code:'rewind'});
        }
        emit({kind:'rewound',session:id});
        return;
    }
    if (request.type==='oc.history') {
        const rows=await recent();
        return history(transcript(rows),emit,text,rows.at(-1)?.id);
    }
    if (request.type!=='oc.prompt') throw Error('Unknown action');
    if (request.session) {
        const current=await api(path);
        if (current.agent!==agent) await api(path+'/agent',{agent});
        if (current.model?.id!==selection.id || current.model?.providerID!==selection.providerID)
            await api(path+'/model',{model:selection});
    }
    const controller=new AbortController();
    const events=await fetch(base+'/event',{headers,signal:signal ? AbortSignal.any([controller.signal,signal]) : controller.signal});
    if (!events.ok) throw Error('Events unavailable');
    const stream=progress(events.body,observe(id,emit)).catch(()=>{});
    let stopping;
    function abort() {
        stopping=fetch(base+path+'/interrupt',{method:'POST',headers,signal:AbortSignal.timeout(5000)})
            .then(res=>res.ok,()=>false);
    }
    signal?.addEventListener('abort',abort,{once:true});
    try {
        signal?.throwIfAborted();
        const prompt=await api(path+'/prompt',{text:request.text,files:attachments.map(file=>({uri:file.url}))});
        await wait(base+'/experimental'+path+'/wait',headers,signal);
        controller.abort();
        await stream;
        signal?.throwIfAborted();
        const rows=await recent();
        const first=rows.findIndex(row=>row.id===prompt.id);
        if (first<0 || rows.at(-1)?.type!=='idle') throw Error('native');
        const tail=rows.at(-1);
        emit({kind:'final',turnId:prompt.id,tailId:tail.id});
        const answers=transcript(rows.slice(first)).slice(1);
        const result=answers.at(-1);
        if (tail.outcome!=='succeeded' || !result || result.info.error) {
            if (!signal) throw Error('Generation failed');
            return emit({kind:'fault',code:failure(tail.error || result?.info.error || {})});
        }
        reply(answers.slice(0,-1).flatMap(row=>row.parts.map(entry)),result,text);
    } catch (error) {
        if (!stopping) abort();
        if (!signal || signal.aborted) throw error;
        const timed=error.name==='TimeoutError' || ['UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','ETIMEDOUT'].includes(error.cause?.code);
        emit({kind:'fault',code:timed?'timeout':'native'});
    } finally {
        signal?.removeEventListener('abort', abort);
        controller.abort();
        if (stopping && !(await stopping)) throw Error('abort failed');
    }
}

async function progress(body, update) {
    let pending = '';
    for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
        pending += chunk;
        const lines = pending.split('\n');
        pending = lines.pop();
        for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            update(JSON.parse(line.slice(5)));
        }
    }
}
