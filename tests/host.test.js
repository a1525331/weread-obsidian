import test from 'node:test';
import assert from 'node:assert/strict';
import { isLoopbackHostHeader, name, inject } from '../index.js';

test('宿主插件声明必需服务', () => {
  assert.equal(name, 'weread-obsidian');
  assert.deepEqual(inject, ['webServer', 'credentials']);
});

test('仅接受本机 Host', () => {
  assert.equal(isLoopbackHostHeader('127.0.0.1:3080'), true);
  assert.equal(isLoopbackHostHeader('localhost:3080'), true);
  assert.equal(isLoopbackHostHeader('[::1]:3080'), true);
  assert.equal(isLoopbackHostHeader('example.com'), false);
  assert.equal(isLoopbackHostHeader('127.0.0.1.evil.com'), false);
  assert.equal(isLoopbackHostHeader(''), false);
});
