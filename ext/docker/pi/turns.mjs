// Only public assistant text and fixed tool descriptions belong in the
// transcript. Never send tool arguments, results or private reasoning.
const tools = new Map([
    ['read','File read'], ['write','File write'], ['edit','File edit'],
    ['patch','Patch'], ['shell','Command'], ['glob','File search'],
    ['grep','Text search'], ['webfetch','Web request'], ['websearch','Web search'],
    ['surestinfo_generate_image','Image generation']
]);

function visible(part) {
    return part.type==='text' && !part.synthetic && !part.ignored && part.text?.trim();
}

export function entry(part) {
    if (visible(part)) return part.text;
    if (part.type!=='tool') return;
    const name=tools.get(part.tool) || 'Tool';
    if (part.state?.status==='completed') return name+' completed.';
    if (part.state?.status==='error') return name+' failed.';
}

// Use identical boundaries for a live result and the last assistant message
// of a saved turn. A tool can follow commentary within the same message.
export function reply(previous, result, text) {
    const split=result.parts.findLastIndex(p=>p.type==='tool')+1;
    const updates=[...previous,...result.parts.slice(0,split).map(entry)].filter(Boolean);
    for (const line of updates) text('intermediate',line);
    if (!updates.length) {
        const tokens=result.info.tokens?.output;
        if (Number.isSafeInteger(tokens) && tokens>0) text('intermediate','Output tokens: '+tokens);
        else if (result.parts.some(p=>p.type==='step-finish')) text('intermediate','Response generation completed.');
    }
    text('text',result.parts.slice(split).filter(visible).map(p=>p.text).join('\n'));
}

export function history(rows, emit, text, tailId=rows.at(-1)?.info.id) {
    const turns=new Map();
    for (const row of rows) {
        if (row.info.role==='user') turns.set(row.info.id,{prompt:row,answers:[]});
        if (row.info.role==='assistant') turns.get(row.info.parentID)?.answers.push(row);
    }
    for (const {prompt,answers} of turns.values()) {
        const result=answers.at(-1);
        // Failed, interrupted and still-running prompts stay out of the list.
        if (!result || result.info.error || !result.info.time?.completed || result.info.finish==='tool-calls') continue;
        const attachments=prompt.parts.filter(p=>p.type==='file' && p.mime?.startsWith('image/')).length;
        const content=prompt.parts.filter(visible).map(p=>p.text).join('\n');
        if (!content && !attachments) continue;
        emit({kind:'message',messageId:prompt.info.id,tailId,role:'user',
            agent:prompt.info.agent==='plan'?'plan':'build',attachments});
        text('text',content);
        if (attachments) text('text','\n\n['+attachments+' image attachment(s)]');
        emit({kind:'message',messageId:result.info.id,tailId,role:'assistant'});
        reply(answers.slice(0,-1).flatMap(row=>row.parts.map(entry)),result,text);
    }
}

// The native event endpoint covers the whole server. Follow only the user
// message created after this subscription and its assistant children.
export function observe(session,emit) {
    let user,sequence=0,sent=0,last=0;
    const messages=new Map();
    function flush() {
        if (sent===sequence) return;
        emit({kind:'activity',sequence});
        last=Date.now();
        sent=sequence;
    }
    function update({type,properties:p}) {
        if (type==='message.updated' && p.info.sessionID===session) {
            const info=p.info;
            if (info.role==='user') user ??= info.id;
            if (user && info.role==='assistant' && info.parentID===user && !messages.has(info.id)) {
                messages.set(info.id,new Map());
            }
            return;
        }
        if (type!=='message.part.updated' && type!=='message.part.delta') return;
        const part=p.part || p;
        const parts=messages.get(part.messageID);
        if (!parts || part.sessionID!==session) return;
        if (p.part) {
            if (!['text','tool','reasoning','step-start','step-finish'].includes(part.type)) return;
            if (part.synthetic || part.ignored) return;
            parts.set(part.id,entry(part));
        } else if (!parts.has(p.partID)) return;
        // Count native events before batching for the WebRTC data channel.
        sequence++;
        if (Date.now()-last>=100) flush();
    }
    function previous(info) {
        flush();
        if (info.parentID!==user) return [];
        return Array.from(messages).flatMap(([id,parts])=>id===info.id ? [] : [...parts.values()]);
    }
    return {update,previous};
}

// Both the API and the read-only SQLite reader use these v2 boundaries.
// Idle markers are part of the native tail, but never a visible message.
export function transcript(messages) {
    const rows=[];
    let prompt;
    for (const item of messages) {
        if (item.type==='user') {
            prompt={info:{id:item.id,role:'user'},parts:[{type:'text',text:item.text},
                ...(item.files||[]).map(()=>({type:'file',mime:'image/*'}))]};
            rows.push(prompt);
        } else if (item.type==='assistant' && prompt) {
            prompt.info.agent=item.agent;
            rows.push({info:{id:item.id,parentID:prompt.info.id,role:'assistant',time:item.time,
                tokens:item.tokens,finish:item.finish,error:item.error},
                parts:item.content.map(part=>part.type==='tool' ? {...part,tool:part.name} : part)});
        } else if (item.type==='idle') {
            if (prompt && item.outcome!=='succeeded' && rows.at(-1)?.info.role==='assistant') {
                rows.at(-1).info.error=item.error || {type:item.outcome};
            }
            prompt=undefined;
        }
    }
    return rows;
}
