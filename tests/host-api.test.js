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

async function setup(t, admission) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'weread-host-api-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  let handler;
  const credentials = new Map();
  const ctx = {
    credentials: {
      async readRecord(id) { return credentials.get(id) || null; },
      async modifyRecord(id, updater) { const value = await updater(credentials.get(id)); credentials.set(id, value); },
      async deleteRecord(id) { credentials.delete(id); },
    },
    connection: { async admit() { return admission; } },
    webServer: {
      register(route) { handler = route.handler; return () => {}; },
    },
    inject(_services, callback) { callback(ctx); },
    effect(callback) { callback(); },
  };
  apply(ctx, { dataDir, skillVersion: '1.0.7' });
  return {
    handler,
    credentials,
    request(route, host = '127.0.0.1:3080') {
      return {
        method: 'GET',
        url: `/api/weread-obsidian/${route}`,
        headers: { host },
        async *[Symbol.asyncIterator]() {},
      };
    },
  };
}

test('没有明确 peer 的 DSH 准入结果会被拒绝', async (t) => {
  const { handler, request } = await setup(t, { rejection: 401 });
  const res = response();
  await handler(request('state'), res);
  assert.equal(res.status, 401);
  assert.match(JSON.parse(res.body).error, /授权/);
});

test('认证服务不可用时 fail-closed，不返回私人快照', async (t) => {
  const { handler, request } = await setup(t, null);
  const res = response();
  await handler(request('state'), res);
  assert.equal(res.status, 401);
});

test('明确准入后返回状态，完整 API Key 不会下发', async (t) => {
  const { handler, request, credentials } = await setup(t, { peer: 'owner' });
  credentials.set('weread-obsidian/api-key', { kind: 'api-key', key: 'wrk-secret-12345678' });
  const res = response();
  await handler(request('state'), res);
  assert.equal(res.status, 200);
  const payload = JSON.parse(res.body);
  assert.equal(payload.configured, true);
  assert.equal(payload.keyPreview.includes('secret'), false);
  assert.equal(res.body.includes('wrk-secret-12345678'), false);
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('非本机 Host 即使持有有效会话也拒绝', async (t) => {
  const { handler, request } = await setup(t, { peer: 'owner' });
  const res = response();
  await handler(request('state', 'example.com'), res);
  assert.equal(res.status, 403);
});
