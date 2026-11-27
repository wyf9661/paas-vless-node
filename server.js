// VLESS over WebSocket relay for free PaaS tiers (only HTTP(S) ingress, no TCP).
const http = require('http');
const net = require('net');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const UUID = process.env.UUID || '156dfc08-978a-4537-ab28-d5a68c29f3e2';
const UUID_BIN = Buffer.from(UUID.replace(/-/g, ''), 'hex');
const WS_PATH = '/vless';
const NODE_NAME = process.env.NODE_NAME || 'blitz-de';

const subYaml = (host) => `mixed-port: 7890
allow-lan: false
mode: rule
log-level: warning
proxies:
  - name: "${NODE_NAME}"
    type: vless
    server: ${host}
    port: 443
    uuid: ${UUID}
    udp: false
    tls: true
    servername: ${host}
    network: ws
    ws-opts:
      path: ${WS_PATH}
      headers:
        Host: ${host}
proxy-groups:
  - name: PROXY
    type: select
    proxies:
      - "${NODE_NAME}"
rules:
  - MATCH,PROXY
`;

const server = http.createServer((req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  if (req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end('blitz-proxy ok\n');
  }
  if (req.url === '/generate_204') {
    res.writeHead(204);
    return res.end();
  }
  if (req.url === '/flclash.yaml') {
    res.writeHead(200, { 'content-type': 'text/yaml; charset=utf-8' });
    return res.end(subYaml(host));
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found\n');
});

const wss = new WebSocketServer({ server, path: WS_PATH });

// VLESS request: ver(1) uuid(16) optLen(1) opt cmd(1) port(2) atyp(1) addr payload
function parseHeader(buf) {
  if (buf.length < 19) return null;
  if (!buf.subarray(1, 17).equals(UUID_BIN)) return 'bad-uuid';
  const optLen = buf[17];
  let i = 18 + optLen;
  if (buf.length < i + 4) return null;
  const cmd = buf[i++];
  const port = buf.readUInt16BE(i); i += 2;
  const atyp = buf[i++];
  let addr;
  if (atyp === 1) {
    if (buf.length < i + 4) return null;
    addr = Array.from(buf.subarray(i, i + 4)).join('.');
    i += 4;
  } else if (atyp === 2) {
    if (buf.length < i + 1) return null;
    const len = buf[i++];
    if (buf.length < i + len) return null;
    addr = buf.subarray(i, i + len).toString();
    i += len;
  } else if (atyp === 3) {
    if (buf.length < i + 16) return null;
    const parts = [];
    for (let k = 0; k < 16; k += 2) parts.push(buf.readUInt16BE(i + k).toString(16));
    addr = parts.join(':');
    i += 16;
  } else {
    return 'bad-atyp';
  }
  if (cmd !== 1) return 'bad-cmd'; // TCP only
  return { port, addr, rest: buf.subarray(i) };
}

wss.on('connection', (ws) => {
  let pending = Buffer.alloc(0);
  let target = null;
  let socket = null;

  const fail = () => { try { ws.close(); } catch {} try { socket && socket.destroy(); } catch {} };

  ws.on('message', (data) => {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (!target) {
      pending = Buffer.concat([pending, chunk]);
      const parsed = parseHeader(pending);
      if (parsed === null) return;
      if (typeof parsed === 'string') return fail();
      target = parsed;
      socket = net.connect(target.port, target.addr, () => {
        ws.send(Buffer.from([0x00, 0x00])); // version + no addons
        if (target.rest.length) socket.write(target.rest);
      });
      socket.on('data', (d) => { if (ws.readyState === ws.OPEN) ws.send(d); });
      socket.on('close', fail);
      socket.on('error', fail);
      return;
    }
    if (socket && !socket.destroyed) socket.write(chunk);
  });

  ws.on('close', () => { try { socket && socket.destroy(); } catch {} });
  ws.on('error', fail);
});

server.listen(PORT, '0.0.0.0', () => console.log(`listening on ${PORT}`));
