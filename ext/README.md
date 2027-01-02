# OpenCode extensions for SurestInfo

The integration lives under ext and .github/workflows/surestinfo-opencode-upgrade.yml. All other files follow upstream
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

## Upgrade OpenCode

In ForGoodTech/opencode, enable Actions on the default main branch and allow
GitHub Actions to create pull requests. Set the repository Actions secret
`OPENCODE_UPGRADE_PUSH_TOKEN` to a fine-grained token limited to this fork
with Contents and Workflows read/write. The latter lets official releases
update upstream workflow files. The workflow uses its separate GitHub token
to create the review, so the owner can approve it. Protect main and restrict
changes to this workflow and its scripts to trusted maintainers.

The scheduled check runs every six hours. To check immediately, run
**Upgrade OpenCode** on main with **prepare**. The job skips older, current,
and already proposed releases. Manual preparation can retry a closed review.
It verifies the previous release, imports the official tag as a second
parent, checks that the overlay is unchanged and updates the runtime
version and Linux ARM64 and x64 SHA-256 pins. The build job runs CLI tests
with loopback inference before a separate job verifies and pushes the draft.
If upstream changes a required API, adapt the bridge and tests before retrying.

Review the upstream release and the focused pin diff. Mark the draft ready,
approve the exact head as the owner and leave it open. Run **Upgrade OpenCode**
on main with **publish** and its PR number. The workflow checks the successful
run, review receipt, tag, approval and unchanged main. One atomic push advances
main and creates `surestinfo/archive-main-<old-sha>` and `surestinfo/pin-<new-sha>`.
Keep both tags. A changed main or expired receipt requires fresh preparation.
The initial v2 upgrade must retain the upstream merge commit when merged.

In the workspace, advance the gitlink to the published pin and update the
gateway defaults and fixtures in the same PR. Run image and managed workspace
tests before releasing. Back up existing project homes before first starting
v2, which migrates native databases. Restore the backup with the prior image
if rolling back.
