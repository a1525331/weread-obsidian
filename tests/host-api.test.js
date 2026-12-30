import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../index.js';

function response() {
  return {
    status: 0,
    headers: null,
    body: '',
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.body = body || ''; },
  };
}

const owner = { principal: { kind: 'owner' } };
const guest = { principal: { kind: 'remote' } };

async function setup(t) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'weread-host-api-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  let route;
  const credentials = new Map();
  const ctx = {
    credentials: {
      async readRecord(id) { return credentials.get(id) || null; },
      async modifyRecord(id, updater) { const value = await updater(credentials.get(id)); credentials.set(id, value); },
      async deleteRecord(id) { credentials.delete(id); },
    },
    webServer: {
      register(next) { route = next; return () => {}; },
    },
    effect(callback) { callback(); },
  };
  apply(ctx, { dataDir, skillVersion: '1.0.7' });
  return {
    route,
    credentials,
    request(routeName, host = '127.0.0.1:3080') {
      return {
        method: 'GET',
        url: `/api/weread-obsidian/${routeName}`,
        headers: { host },
        async *[Symbol.asyncIterator]() {},
      };
    },
  };
}

test('路由显式要求 DSH webServer 鉴权', async (t) => {
  const { route } = await setup(t);
  assert.equal(route.kind, 'prefix');
  assert.equal(route.path, '/api/weread-obsidian');
  assert.equal(route.auth, 'required');
});

test('handler 未收到准入 Peer 时会被拒绝', async (t) => {
  const { route, request } = await setup(t);
  const res = response();
  await route.handler(request('state'), res);
  assert.equal(res.status, 401);
  assert.match(JSON.parse(res.body).error, /授权/);
});

test('非所有者 Peer 即使同源也被拒绝', async (t) => {
  const { route, request } = await setup(t);
  const res = response();
  await route.handler(request('state'), res, guest);
  assert.equal(res.status, 403);
  assert.equal(JSON.parse(res.body).error, '只允许本机所有者使用。');
});

test('明确准入的 owner Peer 返回状态，完整 API Key 不会下发', async (t) => {
  const { route, request, credentials } = await setup(t);
  credentials.set('weread-obsidian/api-key', { kind: 'api-key', key: 'wrk-secret-12345678' });
  const res = response();
  await route.handler(request('state'), res, owner);
  assert.equal(res.status, 200);
  const payload = JSON.parse(res.body);
  assert.equal(payload.configured, true);
  assert.equal(payload.keyPreview.includes('secret'), false);
  assert.equal(res.body.includes('wrk-secret-12345678'), false);
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('非本机 Host 即使持有 owner Peer 也拒绝', async (t) => {
  const { route, request } = await setup(t);
  const res = response();
  await route.handler(request('state', 'example.com'), res, owner);
  assert.equal(res.status, 403);
});
