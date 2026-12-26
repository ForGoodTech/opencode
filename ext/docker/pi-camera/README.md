# Camera tooling image

Build the pi image first, then run build_image.sh here to add FFmpeg and V4L2
utilities. Override BASE_IMAGE to use another local base tag. This image
inherits the same text protocol. It does not grant device access, start a
camera or stream media. Those features require separate gateway integration.
