// The v2 wait endpoint can stay open for the entire turn. The gateway
// deadline and explicit cancellation govern the request.
import {request} from 'node:http';

export function wait(url,headers,signal) {
    return new Promise((resolve,reject)=>{
        const req=request(url,{method:'POST',signal,headers},response=>{
            response.resume();
            response.once('error',reject);
            response.once('end',()=>response.statusCode===204 ? resolve() : reject(Error('native')));
        });
        req.on('error',reject);
        req.end();
    });
}
