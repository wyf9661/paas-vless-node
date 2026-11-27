# paas-vless-node

Minimal VLESS-over-WebSocket relay for PaaS hosts that only expose HTTP(S) ingress.
Listens on `$PORT`, serves `/` , `/generate_204` and `/flclash.yaml` (subscription built from the request Host),
and tunnels VLESS TCP streams over a WebSocket at `/vless`.

Env: `UUID` (VLESS user id), `NODE_NAME` (subscription label), `PORT`.
