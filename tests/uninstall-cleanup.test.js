import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createUninstallCleanup, installedInAnyProfile, rootStateOf, unloadedAlone } from '../lib/uninstall-cleanup.js';

function fiber(uid, state, parent = null) {
  const node = { uid, state, parent: null };
  node.parent = { fiber: parent || node };
  return node;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('unloadedAlone 只把运行期单独卸载判为 true', () => {
  const root = fiber(1, 4);
  const middle = fiber(2, 4, root);
  const ctx = { fiber: fiber(3, 4, middle) };
  assert.equal(unloadedAlone(ctx, 4), true);

  // DSH 退出：外层 fiber 先被卸载（uid 清空）
  middle.uid = null;
  assert.equal(unloadedAlone(ctx, 4), false);

  // DSH 退出：根 fiber 已离开运行态
  const rootB = fiber(1, 4);
  const middleB = fiber(2, 4, rootB);
  const ctxB = { fiber: fiber(3, 4, middleB) };
  rootB.state = 0;
  assert.equal(unloadedAlone(ctxB, 4), false);

  assert.equal(unloadedAlone({}, 4), false);
});

test('rootStateOf 支持 cordis.root 符号与 ctx.root 两种宿主', () => {
  const bySymbol = { [Symbol.for('cordis.root')]: { fiber: { state: 4 } } };
  assert.equal(rootStateOf(bySymbol), 4);
  const byRoot = { root: { fiber: { state: 6 } } };
  assert.equal(rootStateOf(byRoot), 6);
  assert.equal(rootStateOf({}), undefined);
});

test('installedInAnyProfile 以 profile 的 node_modules 判断包是否还在', async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), 'weread-home-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  assert.equal(installedInAnyProfile(home, 'weread-obsidian'), false);
  const pkgDir = path.join(home, 'profiles', 'desktop', 'node_modules', 'weread-obsidian');
  await mkdir(pkgDir, { recursive: true });
  await writeFile(path.join(pkgDir, 'package.json'), '{}');
  assert.equal(installedInAnyProfile(home, 'weread-obsidian'), true);
});

test('卸载确认前若包仍在（停用/更新中）不清理，包消失并过了确认期才清理', async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), 'weread-home-'));
  const dataDir = await mkdtemp(path.join(tmpdir(), 'weread-data-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const pkgDir = path.join(home, 'profiles', 'desktop', 'node_modules', 'weread-obsidian');
  await mkdir(pkgDir, { recursive: true });
  await writeFile(path.join(pkgDir, 'package.json'), '{}');

  let wiped = 0;
  const cleanup = createUninstallCleanup({
    dataDir, packageName: 'weread-obsidian', home, confirmMs: 60, pollMs: 10,
    onWipe: async () => { wiped += 1; },
  });

  cleanup.schedule();
  await sleep(120);
  assert.equal(wiped, 0);
  assert.equal(existsSync(cleanup.markerPath), true);
  cleanup.cancel();

  await rm(pkgDir, { recursive: true, force: true });
  cleanup.schedule();
  await sleep(180);
  assert.equal(wiped, 1);
  assert.equal(existsSync(cleanup.markerPath), false);
});

test('插件重新加载（更新/重装）会取消待执行的卸载清理', async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), 'weread-home-'));
  const dataDir = await mkdtemp(path.join(tmpdir(), 'weread-data-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  t.after(() => rm(dataDir, { recursive: true, force: true }));

  let wiped = 0;
  const cleanup = createUninstallCleanup({
    dataDir, packageName: 'weread-obsidian', home, confirmMs: 40, pollMs: 10,
    onWipe: async () => { wiped += 1; },
  });
  cleanup.schedule();
  cleanup.cancel();
  await sleep(100);
  assert.equal(wiped, 0);
  assert.equal(existsSync(cleanup.markerPath), false);
});