// Avoid copying OpenCode configuration and server passwords into child
// process environments. The project container remains the trust boundary.
export default async function build() {
    return {
        'shell.env': async (_,output)=>{
            for (const name of ['OPENCODE_CONFIG_CONTENT','OPENCODE_SERVER_PASSWORD','OPENCODE_SERVER_USERNAME']) {
                output.env[name]='';
            }
        }
    };
}
