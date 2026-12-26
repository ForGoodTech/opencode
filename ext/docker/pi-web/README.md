# Web tooling image

Build the pi image first, then run build_image.sh here to add PHP, Composer,
compiler tools and a MySQL client. Override BASE_IMAGE to use another local
base tag. This image inherits the same text protocol. It does not start a web
server, connect to a database or grant additional tool permissions.
