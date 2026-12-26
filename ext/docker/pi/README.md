# OpenCode runtime image

Run build_image.sh with an optional image tag. The default image is
surestinfo-opencode:1.2.27. Build from this directory to keep the Docker context
limited to the bridge. The image installs the pinned upstream CLI release.

The gateway starts a disposable container for one request. The Node entrypoint
reads one JSON object with request and config fields from stdin until EOF.
The config contains operator-provisioned OpenCode options, including a default
model and optional allowedModels list. Keep it private. The bridge starts the
native server on container loopback, emits JSON lines on stdout and exits.
A successful stream ends with a done event. The gateway owns timeouts and
cancellation. Never publish the native server port or mount the Docker socket.

The caller must provide a writable /home/node volume per Agent, Human and
project, and writable temporary storage. The project lives in /home/node/project.
