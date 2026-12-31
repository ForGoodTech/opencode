# OpenCode runtime image

Run build_image.sh with an optional image tag. The default image is
surestinfo-opencode:1.2.27. Build from this directory to keep the Docker context
limited to the bridge. The image installs the pinned upstream CLI release.

## Managed service

The image label `com.surestinfo.opencode.service=5` identifies the persistent
multi-project layout. Rebuild the gateway and runtime together. The gateway
keeps one container per Agent, Human and environment. A Docker volume at
`/workspaces` holds separate homes, native databases and Team state. The
first open of a legacy project copies its previous home from a read-only
mount in a temporary offline helper. The source is retained as a backup.

The container starts with a non-root lifetime process. Only the gateway runs
`python3 -I /opt/surestinfo/workspace.py` via root Docker exec. Its fixed
operations allocate private homes and numeric identities, list and select
projects, import old homes and delete a confirmed project. The managed
container drops all capabilities except CHOWN, DAC_OVERRIDE and KILL for
these operations. All project code runs without effective capabilities.

The `new` operation checks the current selection, creates a private home
with the Codex project business template in `AGENTS.md` and selects the
home under one volume lock. Duplicate or stale requests leave the selection
alone. Opening an existing home fills in a missing file, preserves human
notes and skips the repository-managed `surestinfo-workspace` project.
Creating an empty home requires no native model server or history request.

With local history enabled the gateway holds a private Docker exec pipe for
selection checks and project names. The manager accepts only these operations
and selecting a known project. Separate readers run under the project UID.
Each opens the project’s native SQLite database read-only in a fresh snapshot
and uses the same public transcript formatter as the native API. The gateway
retains at most two readers per connected chat. Switching reuses a live
worker when its local socket answers, and retires the previous viewer before
granting media access. No project database is opened by the root manager.

When upgrading the pinned CLI, run the service fixture against both permission
profiles. It compares the local list and transcript with the native API,
including messages with an image attachment.

The gateway launches `service.mjs` under the project UID with private HOME,
TMPDIR, display, PulseAudio socket and authenticated loopback port. A switch
releases the old media senders and viewer, leaving background work running.
The two most recent workers stay warm. Older idle workers can exit unless
they have pending or scheduled work or separate project processes. Resource
limits apply to the whole user container. Only the active worker can use
the saved connection bridge. A full power-off stops all projects.

For each request the gateway uses Docker exec to run `node /opt/surestinfo/client.mjs` with a private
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
absent before acknowledging deletion. With rewind support, oc.rewind checks
the selected user message ID and the last native message ID, then deletes
the selected turn and newer messages in reverse order. It does not roll back
project files. On interruption reload the thread before attempting another edit.

### Platform subscription

Persistent gateways set `SURESTINFO_PLATFORM=1` to advertise app and media
support. After the initial list, docker exec runs `platform.mjs PROJECT` for
the connected viewer. The private stream expires after 90 seconds without
a gateway heartbeat. Losing it leaves the project service running.

Build the gateway and runtime together. Service version 5 uses Docker exec
for app revisions, events, media status and control. FFmpeg sends H.264 and
Opus directly to the gateway over the private Docker bridge using
`APP_SERVER_APP_SURFACE_RTP_URL` and `APP_SERVER_APP_SURFACE_AUDIO_RTP_URL`.
The gateway sets both destinations at launch and registers the verified
runtime IP while the user is subscribed. No UDP host port is required.
Paired movie playback uses one clock. Switching just one track of a pair
restarts the other track from the same file as an independent sender.

The mirror validates UTF-8 text below `app-surface/`, reads each path
through pinned directory descriptors, and sends independent SHA-256 shell
and state revisions. Invalid files produce a status message. Reconnecting
or syncing replays both streams. Build can write app files if the gateway
enables `SURESTINFO_APP_WRITES=1` and operator permissions permit it. The
Plan and report agents receive no new write permissions.

Scoped Build exposes the 1.2.27 patch editor to GPT models, subject to the
same edit rules. The local guard rejects compound rename operations because
that release checks only their source against the edit path rules.

Development gateways may set `SURESTINFO_PROJECT_BUILD=1` alongside
`SURESTINFO_APP_WRITES=1` for trusted Build sessions. This enables ordinary
project editing and shell commands when no operator Build, edit or shell
policy overrides the defaults. The shell hook clears configuration and
server passwords from the command environment. The container is the trust
boundary. Never expose this mode to untrusted users or share production keys.
Plan and Team formation have no additional grants. Saved members use separate Team tools as described below. The image provides Python, Pillow,
NumPy, Playwright, FFmpeg and local CPU Kokoro. The pinned dependencies and
model digests match the workspace video studio. Build downloads them once.
Pipe speech text to `kokoro narration.wav` or use `--input script.txt`.
Use `surestinfo-present both loop uploads/movie.mp4` for paired playback.

With automatic writes, the gateway can set `SURESTINFO_IMAGES=1` to add the
`surestinfo_generate_image` tool. This uses the configured Console provider at
the exact Console OpenAI endpoint and bills its key. The per-project MCP
server accepts one generation attempt during an active Build turn. It sends
the image description to gpt-image-2.5-sunburst and saves a normalized JPEG
in uploads. With bundle enabled it also prepares a data URL text asset.
The tool leaves the manifest and app shell alone. The agent writes the app
and chooses its layout. The optional picture example includes app-owned
controls using SurestInfoAppSurface.copy(blob) and .download(blob, name).
These require user activation. Check rendered revisions separately.

The service owns a private X display and PulseAudio sink. A recording requested
for both tracks uses one FFmpeg input and playback clock. A single-track
change leaves the other track running. Senders stop 15 seconds after the
last workspace subscription disconnects.
Reconnecting resumes the selected sources while the service is alive.
When scoped Build edits are enabled, the agent can update the project file
`surestinfo-presentation.json` with a video or audio source on request.
Only a file changed during a successful Build is applied. Sources can be
regular files in uploads, desktop or idle for video, and monitor for audio.
The viewer opens and synchronizes without a manual source picker.

A project process can subscribe to browser interactions by opening the private
Unix socket `opencode-media.sock` in Node's temporary directory and writing
`{"action":"events"}` followed by a newline. Wait for `{"kind":"ready"}`.
Each subsequent JSON line contains `kind` (event), `revision` (the shell
hash), `name` and `payload`. The listener gets no RTP packets. The gateway
accepts up to 8192 UTF-8 bytes per event, including its name and payload.
Events are transient and may be dropped under load. Treat them as untrusted
input and validate the application schema before updating any state.
Events do not run commands, select media, persist data or start inference.

With an authorized shell use `surestinfo-present status`, `surestinfo-present video desktop`,
`surestinfo-present video idle`, `surestinfo-present audio monitor` or
`surestinfo-present video loop uploads/sample.mp4`. Audio loops use the same
syntax with `audio`. The viewer receives H.264 and Opus via the authenticated
gateway. Runtime source status alone cannot confirm playback.

When the gateway mounts a connection socket and helper programs read-only
at `/run/surestinfo-connections`, use `surestinfo-connection list` from the
project. Project tool grants are separate from provider authentication.
The gateway retains the vault and SSH private keys.

### Team

The persistent service advertises `team: true` on its running event. The
gateway sends `oc.team` for the active project. The response is one JSON
object split across ordered `team` text frames, followed by the normal
completion frame. Load the roster first and include its version when
saving, deleting, testing, reporting or starting work. Status, pause, meta
and results are independent of the editor version.

The service owns `team/.surestinfo-opencode.json`, member workspaces and
`team/report.md` in the project home. A pre-existing unmanaged team
directory prevents adoption or deletion. Save regenerates only the managed
part of member instructions and leaves the project AGENTS.md alone.
Removing members and saving deletes their obsolete workspaces.

Formation proposes drafts without tools, schedules or publishing rights.
The reply to `load` includes `publishing` for the shared Team editor.
The coordinator serializes member tests, manual batches and scheduled jobs.
It opens a temporary native session with a deny-by-default tool policy and
deletes the session afterward. A private MCP endpoint accepts calls only
during the assigned run. Team jobs never inherit the Build shell, arbitrary
file edits, image-generation tool or saved-connection helpers.

With automatic app writes enabled and no conflicting operator policy,
`si_team_read` reads named text uploads and verified previous outputs,
and `si_team_write` stages up to 12 UTF-8 deliverables of 128 KiB each.
Without these grants members return Markdown only. Roster order defines the
manual batch. Add a line such as `Requires: research, analysis` to a member's
sub-specification to require completed outputs from earlier enabled folders
in the current roster. Missing or altered files block execution before inference.
A blocked or unchanged response discards staged changes. Successful outputs,
reports and receipts live in each member's `results/runs/<run-id>/` folder.
Refresh Results records the latest combined Markdown and versioned copies in
`team/results/`. Member and report contents stay out of gateway logs.

Only the single saved publisher receives `si_team_publish`. Each call stages
one file relative to the project root's `app-surface/`. The coordinator checks
the candidate with the same snapshot reader as the WebRTC mirror and rejects
a changed live revision. Data-only replaces the manifest's state file with a
complete JSON baseline. Evolve-app can create a new shell or update it with
an atomic directory exchange on Linux. Existing inputs and app state should
be preserved by the authored app. Never publish from a nested member folder.
The runtime reports committed file sizes. Delivery still requires viewer ACKs.

Run Team Now uses a durable batch ID. Save never registers a schedule.
Apply Schedules & Start requires an interval for every enabled member.
Unchanged registrations keep their due times. A saved interval or broader
permission stays pending until applied. Disabling an agent or revoking its
publication rights suspends its old registration. Removing a workspace retires
it. A worker restart marks unfinished work interrupted and leaves recurrence
paused until explicit resume. Browser disconnects and project switches leave
the worker running. Credentials stay in memory. Stop the runtime when retiring
credentials.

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

Run `node examples/team.test.mjs`, `node examples/files.test.mjs` and `node examples/service.test.mjs`
from `ext` on Linux. The service test uses the pinned CLI and a local provider.

### Turn events and history

`turns.mjs` correlates native events with the current session, user message
and its assistant replies. The event sequence counts text, tool, step and
reasoning activity before batching. Only the count crosses the channel
during generation. Public commentary and fixed tool descriptions follow
the final marker as separate `intermediate` frames. Long entries use
`continued` chunks. The answer uses `text` frames. A successful gateway
`oc.end` commits the turn. The same grouping applies to completed history.
Private reasoning, tool payloads and provider metadata stay in the runtime.
Update the gateway together with this image so it accepts both new frame types.

## Single request compatibility

The default entrypoint still accepts one JSON object on stdin until EOF,
starts a loopback server and exits when that request ends. Existing
single-request gateways can keep using this mode.

Both modes require operator-provisioned OpenCode options including the
default model and optional allowedModels list. Keep these private. Never
publish the native server port or mount the Docker socket in the runtime.
Single-request mode retains its separate /home/node volume per Agent, Human
and project. Managed workers use /workspaces/<name>/home/project. Use the
working directory and HOME instead of embedding absolute paths.
