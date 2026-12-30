// A third project should not leave an ever-growing set of native servers
// on a Pi. Keep the active and most recent project warm. Never evict a
// project with a Team grant, an observer, or an independent process.
import {readFileSync, readdirSync, statSync} from 'node:fs';

export function idle(native) {
    const uid=process.getuid();
    try {
        const state=JSON.parse(readFileSync('/workspaces/.active','utf8'));
        if (state.uid===uid || state.previous===uid) return false;
        for (const entry of readdirSync('/proc')) {
            const pid=Number(entry);
            if (!pid || pid===process.pid || pid===native) continue;
            const dir='/proc/'+entry;
            if (statSync(dir).uid!==uid) continue;
            const info=readFileSync(dir+'/status','utf8');
            const parent=Number(/^PPid:\s+(\d+)/m.exec(info)?.[1]);
            if (parent===native && /^Name:\s+\.?opencode/m.test(info)) continue;
            if (parent===process.pid && /^Name:\s+(Xvfb|pulseaudio)$/m.test(info)) continue;
            return false;
        }
        return true;
    } catch {
        // A process may have exited during enumeration. Try again later.
        return false;
    }
}
