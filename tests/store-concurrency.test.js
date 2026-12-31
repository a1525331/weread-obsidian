import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PluginStore } from '../lib/store.js';

test('并发保存设置与会话映射不会丢失更新', async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'weread-store-concurrency-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = new PluginStore(dataDir);
  await store.init();

  await Promise.all([
    store.saveSettings({ vaultPath: 'D:/Books' }),
    store.saveSettings({ fetchBookExtra: true }),
    store.saveSettings({ currentUserVid: 'user-1' }),
  ]);
  const settings = await store.loadSettings();
  assert.equal(settings.vaultPath, 'D:/Books');
  assert.equal(settings.fetchBookExtra, true);
  assert.equal(settings.currentUserVid, 'user-1');

  await Promise.all(Array.from({ length: 12 }, (_, index) => (
    store.saveBookSession(`v2:user-1:b:${index}`, `sess-${index}`, 'D:/Books/微信阅读')
  )));
  const sessions = await store.loadBookSessions();
  assert.equal(Object.keys(sessions).length, 12);
  assert.equal(sessions['v2:user-1:b:11'].sessionId, 'sess-11');
});
