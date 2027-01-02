import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const {version} = JSON.parse(read('../../package.json'))
assert.match(version, /^\d+\.\d+\.\d+$/)
assert.equal(JSON.parse(read('../../packages/cli/package.json')).version, version)
assert.equal(read('../app-server-protocol-export/.opencode-release').trim(), 'v'+version)
assert.ok(read('../docker/pi/Dockerfile').includes('ARG OPENCODE_VERSION='+version+'\n'))
assert.ok(read('../docker/pi-camera/Dockerfile').includes('ARG BASE_IMAGE=surestinfo-opencode:'+version+'\n'))
assert.ok(read('../docker/pi-web/build_image.sh').includes('surestinfo-opencode:${version#v}'))
assert.match(read('../docker/pi/opencode.sha256'), /^[a-f0-9]{64}  opencode-linux-x64\.tar\.gz\n[a-f0-9]{64}  opencode-linux-arm64\.tar\.gz\n$/)
const api = JSON.parse(read('../app-server-protocol-export/openapi.json'))
const session = '/session/{sessionID}'
for (const [path, methods] of Object.entries({
  '/experimental/session/{sessionID}/wait':['post'], '/info':['get'], '/event':['get'], '/model':['get'], '/provider':['get'], '/mcp':['get'],
  '/session':['get','post'], [session]:['get','patch','delete'],
  [session+'/message']:['get'], [session+'/revert']:['delete'],
  ...Object.fromEntries(['prompt','agent','model','interrupt','revert/stage','revert/commit'].map(key=>[session+'/'+key,['post']]))
})) {
  for (const method of methods) assert.ok(api.paths['/api'+path]?.[method], method+' '+path)
}
for (const event of ['session.step.started','session.text.delta']) assert.ok(api.components.schemas[event])
for (const name of ['User','Assistant','Idle']) assert.ok(api.components.schemas['Session.Message.'+name])
assert.ok(api.paths['/api'+session+'/revert/stage'].post.requestBody.content['application/json'].schema.properties.files)
console.log('Verified OpenCode '+version+' image pins and API routes')
