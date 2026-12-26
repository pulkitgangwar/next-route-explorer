import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { formatJson, sendRequest } from '../src/request.ts';

let base = '';
const server = http.createServer(async (request, response) => {
  if (request.url === '/redirect') return response.writeHead(307, { location: '/login' }).end();
  if (request.url === '/image') return response.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from([1, 2, 3]));
  if (request.url === '/stream') return void response.writeHead(200, { 'content-type': 'text/event-stream' }).write('data: 1\n\n');
  if (request.url === '/silent') return undefined;
  if (request.url === '/big') return response.writeHead(200, { 'content-type': 'text/plain' }).end('x'.repeat(5000));
  let body = '';
  for await (const chunk of request) body += chunk;
  response.writeHead(201, { 'content-type': 'application/json', 'set-cookie': ['a=1', 'b=2'] });
  return response.end(JSON.stringify({ method: request.method, type: request.headers['content-type'], body }));
});

before(async () => {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

test('sends the method, headers and body, and formats the JSON reply', async () => {
  const reply = await sendRequest({ method: 'POST', url: `${base}/x`, headers: [['Content-Type', 'text/x']], body: 'é' });
  assert.deepEqual([reply.status, reply.statusText, reply.note], [201, 'Created', '']);
  assert.equal(reply.body, '{\n  "method": "POST",\n  "type": "text/x",\n  "body": "é"\n}');
  assert.equal(reply.headers.filter(([name]) => name === 'set-cookie').length, 2);
});

test('shows redirects instead of following them', async () => {
  const reply = await sendRequest({ method: 'GET', url: `${base}/redirect`, headers: [] });
  assert.equal(reply.status, 307);
});

test('handles binary, oversized and endless responses', async () => {
  const get = (path: string, extra = {}) => sendRequest({ method: 'GET', url: base + path, headers: [], ...extra });
  assert.equal((await get('/image')).body, 'Binary response (image/png)');
  const big = await get('/big', { maxBytes: 1000 });
  assert.equal(big.body.length, 1000);
  assert.match(big.note, /Only the first/);
  const stream = await get('/stream', { timeout: 200 });
  assert.equal(stream.body, 'data: 1\n\n');
  assert.match(stream.note, /Stopped after/);
  await assert.rejects(get('/silent', { timeout: 100 }), /No response after/);
});

test('can be cancelled, and explains a server that is not running', async () => {
  const controller = new AbortController();
  const pending = sendRequest({ method: 'GET', url: `${base}/silent`, headers: [], signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, /Cancelled/);
  await assert.rejects(sendRequest({ method: 'GET', url: 'http://localhost:1/', headers: [] }), /Nothing is running at http:\/\/localhost:1/);
});

test('formats JSON without changing long numbers', () => {
  assert.equal(formatJson('{"id":12345678901234567890,"a":[],"b":[1,{"c":"x, {y}"}]}'),
    '{\n  "id": 12345678901234567890,\n  "a": [],\n  "b": [\n    1,\n    {\n      "c": "x, {y}"\n    }\n  ]\n}');
  assert.equal(formatJson('{oops'), '{oops');
});
