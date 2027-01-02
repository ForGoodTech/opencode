import {tmpdir} from 'node:os';
import {join} from 'node:path';

// Separate request selection from server configuration so a model change
// never changes the lifetime of the server or the operator's default.
export function prepare({request, config}) {
    const {allowedModels: models = [config.model], ...options} = config;
    if (!Array.isArray(models) || !models.includes(config.model) ||
        models.length > 20 || !models.every(m => typeof m === 'string' && m.includes('/') && m.length <= 200) ||
        (request.model && !models.includes(request.model))) throw Error('model');
    options.permission = {'*':'deny', read:'allow', glob:'allow', grep:'allow', list:'allow',
        ...options.permission, question:'deny', external_directory:'deny'};
    const camera = join(tmpdir(),'camera');
    if (process.env.CAMERA_LATEST_FRAME_PATH?.startsWith(camera+'/') && config.permission?.external_directory===undefined) {
        options.permission.external_directory={'*':'deny',[join(camera,'*')]:'allow'};
    }
    options.share = 'disabled';
    options.automations = false;
    options.update = 'disable';
    if (Object.values(options.permission).includes('ask')) throw Error('policy');
    return {models, options, model:request.model || config.model};
}
