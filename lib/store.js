import path from 'node:path';
import { mkdir, readFile, rename, writeFile, copyFile, unlink } from 'node:fs/promises';

export async function atomicWrite(filePath, content, { backupPath = '' } = {}) {
  const target = path.resolve(filePath);
  await mkdir(path.dirname(target), { recursive: true });
  if (backupPath) {
    try {
      await mkdir(path.dirname(backupPath), { recursive: true });
      await copyFile(target, backupPath);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  const temporary = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    await writeFile(temporary, content, 'utf8');
    await rename(temporary, target);
  } finally {
    try { await unlink(temporary); } catch { /* rename 已成功或临时文件不存在 */ }
  }
}

export async function readJson(filePath, fallback = null) {
  try {
    const text = await readFile(filePath, 'utf8');
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback;
    if (error instanceof SyntaxError) return fallback;
    throw error;
  }
}

function accountId(value) {
  const clean = String(value || 'current').replace(/[^A-Za-z0-9_-]/g, '_');
  return clean || 'current';
}

export class PluginStore {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir);
    this.settingsPath = path.join(this.dataDir, 'settings.json');
  }

  async init() {
    await mkdir(this.dataDir, { recursive: true });
  }

  async loadSettings() {
    const value = await readJson(this.settingsPath, {});
    return {
      vaultPath: typeof value.vaultPath === 'string' ? value.vaultPath : '',
      fetchBookExtra: Boolean(value.fetchBookExtra),
      currentUserVid: value.currentUserVid === undefined || value.currentUserVid === null
        ? ''
        : String(value.currentUserVid),
    };
  }

  async saveSettings(patch) {
    const current = await this.loadSettings();
    const next = { ...current, ...patch };
    await atomicWrite(this.settingsPath, `${JSON.stringify(next, null, 2)}\n`, {
      backupPath: path.join(this.dataDir, 'backups', 'settings.json.bak'),
    });
    return next;
  }

  snapshotPaths(userVid) {
    const id = accountId(userVid);
    return {
      json: path.join(this.dataDir, `snapshot-${id}.json`),
      markdown: path.join(this.dataDir, `snapshot-${id}.md`),
      backup: path.join(this.dataDir, 'backups', `snapshot-${id}.json.bak`),
    };
  }

  async loadSnapshot(userVid) {
    const paths = this.snapshotPaths(userVid);
    return readJson(paths.json, null);
  }

  async saveSnapshot(userVid, snapshot, markdown) {
    const paths = this.snapshotPaths(userVid);
    await atomicWrite(paths.json, `${JSON.stringify(snapshot, null, 2)}\n`, { backupPath: paths.backup });
    await atomicWrite(paths.markdown, markdown);
    return paths;
  }
}
