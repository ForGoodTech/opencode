#!/usr/bin/env node
import {createConnection} from 'node:net';
import {endpoint} from './media.mjs';

const [track,mode,path] = process.argv.slice(2);
const socket = createConnection(endpoint);
socket.setTimeout(8000,()=>socket.destroy(Error('Media service unavailable.')));
socket.write(JSON.stringify(track==='status' ? {action:'status'} : {action:'media',track,mode,path})+'\n');
socket.pipe(process.stdout);
