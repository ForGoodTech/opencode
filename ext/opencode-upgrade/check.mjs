// Check the runtime pin and the parts of the upstream API consumed by the bridge.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
const version = JSON.parse(read("../../packages/opencode/package.json")).version
assert.equal(read("../app-server-protocol-export/.opencode-release").trim(), "v" + version)
assert.ok(read("../docker/pi/Dockerfile").includes("ARG OPENCODE_VERSION=" + version + "\n"))
for (const profile of ["pi-web", "pi-camera"]) {
  assert.ok(read("../docker/" + profile + "/Dockerfile").includes("ARG BASE_IMAGE=surestinfo-opencode:" + version + "\n"))
}
const api = JSON.parse(read("../app-server-protocol-export/openapi.json"))
for (const [path, methods] of Object.entries({
  "/global/health": ["get"],
  "/event": ["get"],
  "/session": ["get", "post"],
  "/session/{sessionID}/message": ["get", "post"],
  "/session/{sessionID}": ["get", "patch", "delete"],
  "/session/{sessionID}/message/{messageID}": ["delete"],
  "/session/{sessionID}/abort": ["post"],
})) {
  for (const method of methods) assert.ok(api.paths[path]?.[method], method + " " + path)
}
for (const name of ["Event.message.part.updated", "Event.message.part.delta"]) {
  assert.ok(api.components.schemas[name], name)
}
console.log("Verified OpenCode " + version + " image pins and API routes")
