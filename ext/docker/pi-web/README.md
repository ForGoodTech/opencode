# Pi Web image

Build the OpenCode Pi base image, then run `build_image.sh` to add the shared
PHP, Nginx, Composer, MySQL client and `webdev` layer. The builder uses the same
Codex recipe as the SurestInfo OpenCode release. It expects the sibling Codex
checkout from the workspace or an explicit `CODEX_DOCKER_CONTEXT`. Override
`BASE_IMAGE` to select a local OpenCode base tag.
