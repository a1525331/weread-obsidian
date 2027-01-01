import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../index.js';

test('卸载清理：dispose 之后 ctx 失效仍能删除 API Key 凭据并删除数据目录', async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'weread-uninstall-wipe-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  await mkdir(path.join(dataDir, 'chrome-reader-profile'), { recursive: true });
  await writeFile(path.join(dataDir, 'settings.json'), '{"vaultPath":"D:/v"}', 'utf8');

  const previousHome = process.env.DSH_HOME;
  const fakeHome = await mkdtemp(path.join(tmpdir(), 'weread-uninstall-home-'));
  process.env.DSH_HOME = fakeHome;
  t.after(() => { if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome; });
  t.after(() => rm(fakeHome, { recursive: true, force: true }));

  const records = new Map([['weread-obsidian/api-key', { kind: 'api-key', key: 'wrk-secret-12345678' }]]);
  const credentials = {
    async readRecord(id) { return records.get(id) || null; },
    async modifyRecord(id, updater) { const value = await updater(records.get(id)); records.set(id, value); },
    async deleteRecord(id) { records.delete(id); },
  };
  let disposed = false;
  const disposeFns = [];
  const rootFiber = { uid: 1, state: 4 };
  rootFiber.parent = { fiber: rootFiber };
  const ctx = {
    root: { fiber: rootFiber },
    fiber: rootFiber,
    webServer: { register() { return () => {}; } },
    effect(callback) { const fn = callback(); if (typeof fn === 'function') disposeFns.push(fn); },
    get() { return undefined; },
  };
  // 模拟 Cordis：dispose 之后再从 ctx 上取服务会抛错
  Object.defineProperty(ctx, 'credentials', {
    configurable: true,
    get() { if (disposed) throw new Error('context disposed'); return credentials; },
  });

  apply(ctx, {
    dataDir,
    skillVersion: '1.0.7',
    gatewayFetch: (url, init) => globalThis.fetch(url, init),
    cookieFallback: false,
    uninstallConfirmMs: 30,
    uninstallPollMs: 10,
  });
  await new Promise((resolve) => setTimeout(resolve, 20));

  disposed = true;
  for (const fn of disposeFns) await fn();
  await new Promise((resolve) => setTimeout(resolve, 250));

  assert.equal(records.has('weread-obsidian/api-key'), false, 'API Key 凭据应被删除');
  assert.equal(existsSync(dataDir), false, '数据目录应被删除');
});