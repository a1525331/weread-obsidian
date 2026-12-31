import test from 'node:test';
import assert from 'node:assert/strict';
import { createGatewayFetch, proxyForUrl } from '../lib/gateway-fetch.js';

const GATEWAY = 'https://i.weread.qq.com/api/agent/gateway';

test('proxyForUrl 按代理环境变量与 NO_PROXY 选择 HTTP 代理', () => {
  assert.equal(String(proxyForUrl(GATEWAY, { HTTPS_PROXY: 'http://127.0.0.1:10808' })), 'http://127.0.0.1:10808/');
  assert.equal(proxyForUrl(GATEWAY, {}), null);
  assert.equal(proxyForUrl(GATEWAY, { HTTPS_PROXY: 'http://127.0.0.1:10808', NO_PROXY: '.weread.qq.com' }), null);
  assert.equal(proxyForUrl(GATEWAY, { HTTPS_PROXY: 'socks5://127.0.0.1:10808' }), null);
});

test('代理不可用时自动回退直连', async () => {
  const calls = [];
  const gatewayFetch = createGatewayFetch({
    env: { HTTPS_PROXY: 'http://127.0.0.1:10808' },
    request: async (_url, options) => {
      calls.push(Boolean(options.proxy));
      if (options.proxy) throw new Error('ECONNREFUSED');
      return { status: 200, headers: { 'content-type': 'application/json' }, text: '{"errcode":0}' };
    },
  });
  const response = await gatewayFetch(GATEWAY, { method: 'POST', body: '{}' });
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [true, false]);
});

test('代理可用时不再重复直连请求', async () => {
  const calls = [];
  const gatewayFetch = createGatewayFetch({
    env: { HTTPS_PROXY: 'http://127.0.0.1:10808' },
    request: async (_url, options) => {
      calls.push(Boolean(options.proxy));
      return { status: 200, headers: {}, text: '{"errcode":0}' };
    },
  });
  const response = await gatewayFetch(GATEWAY, { method: 'POST', body: '{}' });
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [true]);
});
