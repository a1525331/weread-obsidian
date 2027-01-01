import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_CONFIRM_MS = 120 * 1000;
const DEFAULT_POLL_MS = 5000;

/** Cordis 在 dsh 0.2.3 用全局 cordis.root 符号挂根 Context，旧版直接提供 ctx.root。 */
export function rootStateOf(ctx) {
  try {
    const root = Reflect.get(ctx, Symbol.for('cordis.root')) ?? ctx.root;
    return root?.fiber?.state;
  } catch {
    return undefined;
  }
}

/**
 * 插件是否在 DSH 运行期间被单独卸载/停用/重载，而不是 DSH 退出。
 * 判据与官方插件 @agents-anywhere/dsh-agent-bridge 一致：DSH 退出时先卸载外层作用域，
 * 祖先 fiber 的 uid 会被清空或状态改变；只有插件自己的 fiber 被释放时，祖先都还处于启动时的活跃状态。
 */
export function unloadedAlone(ctx, active) {
  if (active === undefined || active === null) return false;
  try {
    for (let fiber = ctx.fiber; ;) {
      const parent = fiber.parent.fiber;
      if (parent === fiber) return true;
      if (parent.uid === null || parent.state !== active) return false;
      fiber = parent;
    }
  } catch {
    return false;
  }
}

/** 任一 profile 的 node_modules 里仍装着这个包（停用、更新、重装时都会保留它）。 */
export function installedInAnyProfile(home, packageName) {
  const profiles = path.join(home, 'profiles');
  let entries;
  try {
    entries = fs.readdirSync(profiles, { withFileTypes: true });
  } catch {
    return false;
  }
  return entries.some((entry) => entry.isDirectory()
    && fs.existsSync(path.join(profiles, entry.name, 'node_modules', packageName, 'package.json')));
}

/**
 * 卸载清理：运行期卸载时 DSH 先 reload 再 pnpm remove，而「更新」也会先 removeBundle 再 installBundle，
 * 两者在 dispose 那一刻无法区分。因此卸载后先写标记并观察 confirmMs：包目录消失且持续观察期结束才清理；
 * 观察期内插件被重新加载（apply 会调用 cancel）或包目录仍在，都按「不是卸载」处理。
 */
export function createUninstallCleanup({
  dataDir,
  packageName,
  home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh'),
  onWipe,
  confirmMs = DEFAULT_CONFIRM_MS,
  pollMs = DEFAULT_POLL_MS,
} = {}) {
  const marker = path.join(dataDir, '.uninstall-pending');
  let timer = null;

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function cancel() {
    stop();
    try { fs.rmSync(marker, { force: true }); } catch { /* ignore */ }
  }

  function schedule() {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(marker, JSON.stringify({ at: Date.now() }));
    } catch {
      return;
    }
    stop();
    const deadline = Date.now() + confirmMs;
    let sawRemoved = false;
    timer = setInterval(() => {
      try {
        if (!fs.existsSync(marker)) { stop(); return; }
        if (installedInAnyProfile(home, packageName)) {
          // 包消失后又出现（重装/更新）或观察期结束仍装着，都不是卸载；
          // 卸载刚开始时包仍在（pnpm remove 尚未完成）要继续观察到 deadline。
          if (sawRemoved || Date.now() >= deadline) stop();
          return;
        }
        sawRemoved = true;
        if (Date.now() < deadline) return;
        stop();
        try { fs.rmSync(marker, { force: true }); } catch { /* ignore */ }
        Promise.resolve(onWipe?.()).catch(() => {});
      } catch { stop(); }
    }, pollMs);
    timer.unref?.();
  }

  return { cancel, schedule, markerPath: marker };
}
