// Keep scoped renames as separately authorized add and delete operations.
export default {
    id:'surestinfo.scoped',
    async setup({tool}) {
        await tool.hook('execute.before',({tool,input})=>{
            if (tool==='patch' && input.patchText?.includes('*** Move to:')) {
                throw Error('Scoped Build requires separate add and delete edits for a rename.');
            }
        });
    }
};
