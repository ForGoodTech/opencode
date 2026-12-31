// Native turns can stream events for minutes before the message endpoint replies.
// Let the gateway deadline and explicit cancellation govern this loopback request.
import {request} from 'node:http';

export function message(url,body,headers,signal) {
    return new Promise((resolve,reject)=>{
        const req=request(url,{method:'POST',signal,headers:{...headers,'content-type':'application/json'}},async response=>{
            try {
                if (response.statusCode!==200) {
                    response.resume();
                    throw Error('native');
                }
                const chunks=[];
                let size=0;
                for await (const chunk of response) {
                    size+=chunk.length;
                    if (size>32*1024*1024) throw Error('native');
                    chunks.push(chunk);
                }
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
            } catch (error) {reject(error);}
        });
        req.on('error',reject);
        req.end(JSON.stringify(body));
    });
}
