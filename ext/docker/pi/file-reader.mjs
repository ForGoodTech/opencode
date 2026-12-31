// Dedicated Docker exec under the verified project UID. Request lines are
// followed by a JSON header and exact binary block on stdout.
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {fileError,files} from './files.mjs';

const [project,epoch]=process.argv.slice(2);
function verify() {
    const selected=JSON.parse(readFileSync('/workspaces/.active','utf8'));
    if (selected.project!==project || selected.epoch!==epoch || selected.uid!==process.getuid()) throw Error('stale');
}

for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
    let result;
    try {
        const req=JSON.parse(line);
        if (req.op!=='read' || req.project!==project || req.data!=null) throw Error('invalid');
        verify();
        result=files(req,true);
        verify();
    } catch (error) {
        result=fileError(error);
    }
    const {data,...header}=result;
    if (!process.stdout.write(JSON.stringify({...header,bytes:data?.length||0})+'\n')) await once(process.stdout,'drain');
    if (data?.length && !process.stdout.write(data)) await once(process.stdout,'drain');
}
