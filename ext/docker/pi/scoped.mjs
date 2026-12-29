// 1.2.27 checks a patch's original file against edit, but a rename also
// writes a destination. Require separate checked add and delete operations.
export default async function scoped() {
    return {
        'tool.execute.before':async ({tool},{args})=>{
            if (tool==='apply_patch' && args.patchText?.includes('*** Move to:')) {
                throw Error('Scoped Build requires separate add and delete edits for a rename.');
            }
        }
    };
}
