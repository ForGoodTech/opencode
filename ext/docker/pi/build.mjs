// Do not pass the native server credentials or operator config to Build commands.
export default {
    id:'surestinfo.build',
    async setup({shell}) {
        await shell.hook('create.before',({env})=>{
            for (const name of ['OPENCODE_CONFIG_CONTENT','OPENCODE_SERVER_PASSWORD','OPENCODE_SERVER_USERNAME']) {
                env[name]='';
            }
        });
    }
};
