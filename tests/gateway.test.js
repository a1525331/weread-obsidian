import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WeReadGateway } from '../lib/gateway.js';

const PACKAGE_VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

test('upgrade_info 不阻断业务数据，并记录升级提示', async () => {
  let requestBody;
  const gateway = new WeReadGateway({
    apiKey: 'wrk-test-key',
    fetchImpl: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return jsonResponse({ errcode: 0, readDays: 3, upgrade_info: { message: '可升级', latest_version: '1.0.8' } });
    },
  });
  const result = await gateway.call({ api_name: '/readdata/detail', mode: 'weekly' });
  assert.equal(result.readDays, 3);
  assert.equal(gateway.upgradeInfo.latest_version, '1.0.8');
  assert.equal(requestBody.skill_version, '1.0.7');
});

test('请求头里的版本号来自 package.json', async () => {
  let userAgent = '';
  const gateway = new WeReadGateway({
    apiKey: 'wrk-test-key',
    fetchImpl: async (_url, options) => {
      userAgent = options.headers['user-agent'];
      return jsonResponse({ errcode: 0 });
    },
  });
  await gateway.call({ api_name: '/user' });
  assert.equal(userAgent, `weread-obsidian/${PACKAGE_VERSION}`);
});

test('推荐接口自动携带 context，且移除其中的凭据', async () => {
  let requestBody;
  const gateway = new WeReadGateway({
    apiKey: 'wrk-test-key',
    fetchImpl: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return jsonResponse({ errcode: 0, books: [] });
    },
  });
  await gateway.call(
    { api_name: '/book/recommend', count: 12, maxIdx: 0 },
    { context: '同步数据，不要带上 wrk-should-be-removed' },
  );
  assert.equal(requestBody.api_name, '/book/recommend');
  assert.match(requestBody.context, /同步数据/);
  assert.doesNotMatch(requestBody.context, /wrk-should-be-removed/);
});

test('需要 context 的接口缺少参数时不会发送请求', async () => {
  let calls = 0;
  const gateway = new WeReadGateway({
    apiKey: 'wrk-test-key',
    fetchImpl: async () => { calls += 1; return jsonResponse({}); },
  });
  await assert.rejects(() => gateway.call({ api_name: '/book/recommend' }), /需要 context/);
  assert.equal(calls, 0);
});

test('401 不重试，避免无效请求', async () => {
  let calls = 0;
  const gateway = new WeReadGateway({
    apiKey: 'wrk-test-key',
    retries: 3,
    fetchImpl: async () => { calls += 1; return jsonResponse({ errmsg: 'bad key' }, 401); },
  });
  await assert.rejects(() => gateway.call({ api_name: '/user' }), /HTTP 401/);
  assert.equal(calls, 1);
});

test('单次调用可覆盖重试次数，补全类请求不会反复重试', async () => {
  let calls = 0;
  const gateway = new WeReadGateway({
    apiKey: 'wrk-test-key',
    retries: 3,
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse({ errmsg: 'busy' }, 503);
    },
  });
  await assert.rejects(() => gateway.call({ api_name: '/book/info', bookId: '1' }, { retries: 0 }), /HTTP 503/);
  assert.equal(calls, 1);
});
