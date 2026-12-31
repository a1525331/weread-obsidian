import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PluginStore } from '../lib/store.js';

test('快照读取命中内存缓存，外部修改后可自动失效', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wob-store-cache-'));
  try {
    const store = new PluginStore(dir);
    const snapshot = { value: 'one', items: Array.from({ length: 200 }, (_, index) => index) };
    await store.saveSnapshot('7', snapshot, '# md');
    const first = await store.loadSnapshot('7');
    const second = await store.loadSnapshot('7');
    assert.equal(first, second, '相同文件应复用缓存对象，避免重复读取与解析');
    assert.deepEqual(first, snapshot);

    const paths = store.snapshotPaths('7');
    await fs.writeFile(paths.json, JSON.stringify({ value: 'two' }), 'utf8');
    const third = await store.loadSnapshot('7');
    assert.equal(third.value, 'two', '外部修改快照文件后应重新读取');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
