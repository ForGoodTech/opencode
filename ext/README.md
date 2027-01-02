# OpenCode extensions for SurestInfo

The integration lives under ext. The rest of this checkout follows upstream
OpenCode v2.7.0. The SurestInfo workspace pins the fork as its opencode
submodule and owns the WebRTC gateway, operator configuration and browser UI.

## Layout

- docker/pi contains the base image, persistent service, single-request entrypoint and native HTTP
  and event adapter. Run docker/pi/build_image.sh from this directory.
- docker/pi-camera and docker/pi-web provide optional tooling layers on the
  base image. They inherit the same request protocol.
- app-server-protocol-export/openapi.json points to the OpenAPI schema shipped
  with the upstream protocol package so there is only one copy. The .opencode-release
  file pins the CLI version used by the image builders.
- examples/smoke.test.mjs exercises streaming, session lookup, resume and
  history with the real OpenCode CLI and a local inference fixture.
- examples/service.test.mjs checks the persistent service, cancellation, billing
  error handling, process recovery and provider configuration changes.
- examples/surface.test.mjs tests app mirroring and filesystem limits.
- examples/media.test.mjs uses an isolated X display, PulseAudio and FFmpeg.
- examples/team.test.mjs checks roster ownership, scheduling, cancellation and recovery.
- examples/team-{work,app,schedule}.test.mjs check member tools, dependencies, publication and grants.
- opencode-upgrade/check.mjs checks the release pins, API routes and events.

## Verify and upgrade

Run these commands from ext with Node 24 and the matching opencode binary on
PATH. The smoke test uses disposable storage. Initial startup can download
provider dependencies. No inference keys are required.

```sh
node opencode-upgrade/check.mjs
node examples/smoke.test.mjs
node examples/service.test.mjs
node examples/team.test.mjs
node examples/team-work.test.mjs
node examples/team-app.test.mjs
node examples/team-schedule.test.mjs
node examples/files.test.mjs
node examples/surface.test.mjs
node examples/media.test.mjs
```

For an upgrade, rebase the fork commits onto the official upstream release tag.
Compare the candidate with the rebased fork tip to review the runtime changes.
Build and test the images before advancing the workspace gitlink and its
default gateway image tag together.

Back up project homes before first starting v2, which migrates native databases.
Restore the backup with the prior image when rolling back.
