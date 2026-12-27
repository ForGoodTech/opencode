# OpenCode runtime image

Run build_image.sh with an optional image tag. The default image is
surestinfo-opencode:1.2.27. Build from this directory to keep the Docker context
limited to the bridge. The image installs the pinned upstream CLI release.

## Managed service

The image label `com.surestinfo.opencode.service=1` identifies support for
`node /opt/surestinfo/service.mjs` as the container entrypoint. The gateway
uses Docker exec to run `node /opt/surestinfo/client.mjs` with a private
stdin/stdout stream for each request. Write a single JSON line with request
and config fields. Keep stdin open for an optional second line containing
`cancel`. A completed exchange ends with a done event. A fault before done
carries only an error category and indicates a failed request.

The service accepts one request at a time over a Unix socket in private
temporary storage. It checks the native server on loopback and starts it with
a random password on first use. Selecting another allowed model keeps the
same server. Changed configuration or a failed health check causes a restart
on the next request. Aborting a prompt calls the native session abort route.
A disconnected client can leave work running for up to 20 minutes. No prompt
is automatically resubmitted. SIGTERM shuts down the native process group.

### Workspace actions

The running event advertises workspace support. Prompts accept the native
plan or build agent. Session listings include the creation time in seconds,
and history groups native text parts by message. The managed gateway can
rename a session with oc.rename and delete one with oc.delete. Deletion
includes native child sessions. The adapter checks that the session is
absent before acknowledging deletion.

### Project Files and prompt images

When the running event includes `files: true`, the gateway can run
`node /opt/surestinfo/files.mjs` with a single JSON request on stdin.
The helper uses the runtime user and the project working directory.
It receives no provider configuration. Files live under `uploads/`.
Transfers use 512 KiB blocks with SHA-256 digests. The helper excludes
hidden paths, symbolic links and hard-linked files. Uploads become
visible only after verification and cannot overwrite an existing name.

Image requests stage raster images in the container's temporary storage.
A prompt references up to 16 single-use IDs. The adapter consumes the files,
checks the format and byte limits, and passes native file parts to OpenCode.
OpenCode can retain the images in its own session database. History reports
the attachment count without returning the image data.

Run `node examples/files.test.mjs` and `node examples/service.test.mjs`
from `ext` on Linux. The service test uses the pinned CLI and a local provider.

## Single request compatibility

The default entrypoint still accepts one JSON object on stdin until EOF,
starts a loopback server and exits when that request ends. Existing
single-request gateways can keep using this mode.

Both modes require operator-provisioned OpenCode options including the
default model and optional allowedModels list. Keep these private. Never
publish the native server port or mount the Docker socket in the runtime.
Use a writable /home/node volume per Agent, Human and project and writable
temporary storage. The project lives in /home/node/project.
