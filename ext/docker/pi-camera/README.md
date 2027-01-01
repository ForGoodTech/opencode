# Camera tooling image

Build the Pi image first, then run `build_image.sh` here to add the camera
streamer, OpenCV, NCNN, V4L2 utilities, and Raspberry Pi camera tools and
OpenCV post-processing on ARM64.
Override `BASE_IMAGE` to use another local base tag. The SurestInfo gateway
supplies authorized camera devices and uses the normal OpenCode viewer to
start or stop the live H.264 capture. The active project can read an atomic
JPEG at the path in `CAMERA_LATEST_FRAME_PATH`.

The NCNN build provides its shared library, headers, tools and Python bindings.
CPU inference is the default. Set `NCNN_VULKAN=ON` to build the Vulkan backend.
Use `/usr/bin/python3` for the system OpenCV and NCNN stack. The separate speech
environment continues to provide Kokoro.

`surestinfo-vision-smoke-test` checks OpenCV-to-NCNN inference without a camera.
`surestinfo-camera-smoke-test` captures and decodes one frame using the
configured Raspberry Pi or V4L2 device. Run it with capture stopped so it has
exclusive access to the device. Use `--no-capture` to check device discovery.
