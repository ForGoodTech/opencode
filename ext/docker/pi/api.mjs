import {message} from './native-request.mjs';
import {history,observe,reply} from './turns.mjs';
import {images} from './files.mjs';
import {settings} from './settings.mjs';
// OpenCode v1 sessions and message parts are native to this runtime.
// Pass only fixed categories across the boundary. Provider messages can
// contain account identifiers, response bodies and credential material.
function failure(error) {
    const code = error.data?.statusCode;
    if (code === 402 && /balance is empty/i.test(error.data?.message || '')) return 'balance';
    if ([400,401,402,403,404,429].includes(code)) return String(code);
    if (code===408 || code===504) return 'timeout';
    if (code >= 500 && code <= 599) return 'upstream';
    if (error.name === 'ProviderModelNotFoundError' || error.name === 'ModelNotFoundError') return '404';
    if (error.name === 'ProviderAuthError') return '401';
    if (error.name === 'MessageAbortedError') return 'cancelled';
    return 'generation';
}

export async function execute(base, request, model, emit, {headers, signal, team, permissions=[]} = {}) {
    async function api(path, body, method = body === undefined ? 'GET' : 'POST', requestSignal = signal) {
        const response = await fetch(base + path, body === undefined ? {method, headers, signal:requestSignal} : {
            method, headers:{...headers,'content-type':'application/json'}, body:JSON.stringify(body), signal:requestSignal
        });
        if (!response.ok) throw Error('OpenCode request failed');
        return response.json();
    }
    if (request.type==='oc.settings') {
        const limit = AbortSignal.timeout(12000);
        const deadline = signal ? AbortSignal.any([limit,signal]) : limit;
        return settings(path=>api(path,undefined,'GET',deadline),request,model,emit);
    }
    // Bound each frame even for JSON-escaped control characters and emoji.
    function text(kind, value) {
        const chars = Array.from(value);
        for (let i=0; i<chars.length; i+=1800) emit({kind, text:chars.slice(i,i+1800).join(''),...(kind==='intermediate' && i ? {continued:true} : {})});
    }
    function session(kind, value) {
        emit({kind, session:value.id, title:value.title.slice(0,250), createdAt:Math.floor(value.time.created/1000)});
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
        session('renamed', await api(path,{title:request.text.trim()},'PATCH'));
        return;
    }
    emit({kind:'model', model});
    if (request.type === 'oc.list') {
        for (const s of await api('/session?roots=true&limit=100')) {
            if (!s.parentID) session('session', s);
        }
        return;
    }
    let attachments;
    try { attachments = images(request.images); }
    catch { return emit({kind:'fault',code:'attachment'}); }
    let id = request.session;
    if (!id && request.type === 'oc.prompt') {
        const created = await api('/session', team ? {title:'SurestInfo Team',permission:[
            {permission:'*',pattern:'*',action:'deny'},
            ...permissions.map(permission=>({permission,pattern:'*',action:'allow'}))
        ]} : {title:request.text.trim().slice(0,72)});
        id = created.id;
        session('created', created);
    }
    const path = '/session/'+encodeURIComponent(id)+'/message';
    if (request.type === 'oc.rewind') {
        // OpenCode revert can change files. Delete native messages newest
        // first, including tool steps, without replaying a prompt or editing files.
        const recent = () => api(path+'?limit=100');
        const rows = await recent();
        const first = rows.findIndex(({info})=>info.role==='user' && info.id===request.turnId);
        if (first<0 || rows.at(-1).info.id!==request.tailId ||
            rows.slice(first).some(({info})=>info.sessionID!==id || !/^msg_[a-zA-Z0-9_-]+$/.test(info.id))) {
            return emit({kind:'fault',code:'changed'});
        }
        const keep = rows[first-1]?.info.id;
        try {
            for (const {info} of rows.slice(first).reverse()) {
                if (await api(path+'/'+encodeURIComponent(info.id),undefined,'DELETE')!==true) throw Error();
            }
            const after = await recent();
            if (keep ? after.at(-1)?.info.id!==keep : after.some(({info})=>rows.some(r=>r.info.id===info.id))) throw Error();
        } catch {
            return emit({kind:'fault',code:'rewind'});
        }
        emit({kind:'rewound',session:id});
        return;
    }
    if (request.type === 'oc.history') {
        return history(await api(path+'?limit=100'),emit,text);
    }
    if (request.type !== 'oc.prompt') throw Error('Unknown action');
    const controller = new AbortController();
    const events = await fetch(base+'/event',{headers, signal:signal ? AbortSignal.any([controller.signal, signal]) : controller.signal});
    if (!events.ok) throw Error('Events unavailable');
    const turn = observe(id,emit);
    const stream = progress(events.body,turn.update).catch(()=>{});
    let stopping;
    function abort() {
        stopping = fetch(base+'/session/'+encodeURIComponent(id)+'/abort', {
            method:'POST', headers, signal:AbortSignal.timeout(5000)
        }).then(res=>res.ok, ()=>false);
    }
    signal?.addEventListener('abort', abort, {once:true});
    try {
        signal?.throwIfAborted();
        const split = model.indexOf('/');
        const result = await message(base+path, {
            agent:request.agent,
            model:{providerID:model.slice(0,split), modelID:model.slice(split+1)},
            parts:[{type:'text',text:request.text},...attachments]
        },headers,signal);
        controller.abort();
        await stream;
        signal?.throwIfAborted();
        const previous=turn.previous(result.info);
        const final={kind:'final',turnId:result.info?.parentID,tailId:result.info?.id};
        if (result.info?.error) {
            if (!signal) throw Error('Generation failed');
            emit(final);
            emit({kind:'fault',code:failure(result.info.error)});
            return;
        }
        emit(final);
        reply(previous,result,text);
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
