import path from 'node:path';
import { mkdir, readFile, rename, writeFile, copyFile, unlink, stat } from 'node:fs/promises';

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
    throw error;
  }
}

async function readJsonWithBackup(filePath, backupPath, fallback) {
  try {
    return await readJson(filePath, fallback);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    try {
      const backup = await readFile(backupPath, 'utf8');
      const value = JSON.parse(backup.replace(/^\uFEFF/, ''));
      // 立即用备份恢复损坏的主文件，避免下一次保存时把损坏内容复制进备份。
      try { await atomicWrite(filePath, `${JSON.stringify(value, null, 2)}\n`); } catch { /* ignore */ }
      return value;
    } catch {
      throw error;
    }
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
    this.bookSessionsPath = path.join(this.dataDir, 'book-sessions.json');
    this.snapshotCache = new Map();
    this.writeLocks = new Map();
  }

  serialize(key, task) {
    const previous = this.writeLocks.get(key) || Promise.resolve();
    const run = previous.then(task, task);
    const settled = run.then(() => undefined, () => undefined);
    this.writeLocks.set(key, settled);
    settled.then(() => {
      if (this.writeLocks.get(key) === settled) this.writeLocks.delete(key);
    });
    return run;
  }

  async init() {
    await mkdir(this.dataDir, { recursive: true });
  }

  async loadSettings() {
    const value = await readJsonWithBackup(
      this.settingsPath,
      path.join(this.dataDir, 'backups', 'settings.json.bak'),
      {},
    );
    return {
      vaultPath: typeof value.vaultPath === 'string' ? value.vaultPath : '',
      fetchBookExtra: Boolean(value.fetchBookExtra),
      theme: value.theme === 'cards' ? 'cards' : 'native',
      currentUserVid: value.currentUserVid === undefined || value.currentUserVid === null
        ? ''
        : String(value.currentUserVid),
    };
  }

  async saveSettings(patch) {
    return this.serialize(this.settingsPath, async () => {
      const current = await this.loadSettings();
      const next = { ...current, ...patch };
      await atomicWrite(this.settingsPath, `${JSON.stringify(next, null, 2)}\n`, {
        backupPath: path.join(this.dataDir, 'backups', 'settings.json.bak'),
      });
      return next;
    });
  }

  async loadBookSessions() {
    const value = await readJsonWithBackup(
      this.bookSessionsPath,
      path.join(this.dataDir, 'backups', 'book-sessions.json.bak'),
      {},
    );
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const result = {};
    for (const [key, entry] of Object.entries(value)) {
      if (!key) continue;
      if (entry && typeof entry === 'object' && typeof entry.sessionId === 'string' && entry.sessionId) {
        result[key] = {
          sessionId: entry.sessionId,
          workspacePath: typeof entry.workspacePath === 'string' ? entry.workspacePath : '',
          updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : '',
        };
      }
    }
    return result;
  }

  async saveBookSession(bookKey, sessionId, workspacePath) {
    const key = String(bookKey || '').trim().slice(0, 220);
    const id = String(sessionId || '').trim().slice(0, 160);
    if (!key) throw new Error('缺少书名标识。');
    if (!id) throw new Error('缺少会话 ID。');
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.serialize(this.bookSessionsPath, async () => {
          const current = await this.loadBookSessions();
          current[key] = {
            sessionId: id,
            workspacePath: String(workspacePath || '').slice(0, 500),
            updatedAt: new Date().toISOString(),
          };
          await atomicWrite(this.bookSessionsPath, `${JSON.stringify(current, null, 2)}\n`, {
            backupPath: path.join(this.dataDir, 'backups', 'book-sessions.json.bak'),
          });
          return current[key];
        });
      } catch (error) {
        if (attempt === 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)));
      }
    }
    throw new Error('保存会话映射失败。');
  }

  async deleteBookSessions(keys) {
    const list = Array.isArray(keys) ? keys.map((key) => String(key || '').trim()).filter(Boolean) : [];
    if (!list.length) return false;
    return this.serialize(this.bookSessionsPath, async () => {
      const current = await this.loadBookSessions();
      let changed = false;
      for (const key of list) {
        if (Object.prototype.hasOwnProperty.call(current, key)) {
          delete current[key];
          changed = true;
        }
      }
      if (!changed) return false;
      await atomicWrite(this.bookSessionsPath, `${JSON.stringify(current, null, 2)}\n`, {
        backupPath: path.join(this.dataDir, 'backups', 'book-sessions.json.bak'),
      });
      return true;
    });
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
    const id = accountId(userVid);
    let fileStat = null;
    try { fileStat = await stat(paths.json); } catch (error) {
      if (error?.code === 'ENOENT') { this.snapshotCache.delete(id); return null; }
      throw error;
    }
    const cached = this.snapshotCache.get(id);
    if (cached && cached.mtimeMs === fileStat.mtimeMs && cached.size === fileStat.size) return cached.value;
    const value = await readJsonWithBackup(paths.json, paths.backup, null);
    if (value !== null) this.snapshotCache.set(id, { mtimeMs: fileStat.mtimeMs, size: fileStat.size, value });
    return value;
  }

  async saveSnapshot(userVid, snapshot, markdown) {
    const paths = this.snapshotPaths(userVid);
    const id = accountId(userVid);
    return this.serialize(`snapshot:${id}`, async () => {
      await atomicWrite(paths.json, `${JSON.stringify(snapshot, null, 2)}\n`, { backupPath: paths.backup });
      await atomicWrite(paths.markdown, markdown);
      // 写入后刷新缓存，避免后续 state 请求重复读取与解析整份快照。
      try {
        const fileStat = await stat(paths.json);
        this.snapshotCache.set(id, { mtimeMs: fileStat.mtimeMs, size: fileStat.size, value: snapshot });
      } catch { this.snapshotCache.delete(id); }
      return paths;
    });
  }
}
