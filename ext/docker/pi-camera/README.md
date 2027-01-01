# Camera tooling image

Build the Pi image first, then run `build_image.sh` here to add the camera
streamer, OpenCV, V4L2 utilities, and Raspberry Pi camera tools on ARM64.
Override `BASE_IMAGE` to use another local base tag. The SurestInfo gateway
supplies authorized camera devices and uses the normal OpenCode viewer to
start or stop the live H.264 capture. The active project can read an atomic
JPEG at the path in `CAMERA_LATEST_FRAME_PATH`.
