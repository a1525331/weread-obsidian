import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const required = ['index.js', 'client.js', 'cordis.patch.yml', 'README.md', 'LICENSE', 'assets/icon.png', 'locale/zh-CN.json', 'locale/en.json'];

if (!manifest.dsh?.bundle?.patch) throw new Error('package.json 缺少 dsh.bundle.patch。');
if (manifest.private === true) throw new Error('发布插件不能声明 private: true。');
if (manifest.exports['./client'] !== './client.js') throw new Error('client export 不正确。');
if ((manifest.files || []).some((entry) => /legacy/i.test(entry))) throw new Error('legacy/ 含个人路径，不能进入发布包。');
for (const file of required) await access(path.join(root, file));

const screenshots = JSON.parse(await readFile(path.join(root, 'screenshots.json'), 'utf8'));
if (!Array.isArray(screenshots) || screenshots.length < 1 || screenshots.length > 8) {
  throw new Error('screenshots.json 必须列出 1-8 张截图。');
}
for (const shot of screenshots) {
  if (typeof shot !== 'string' || shot.startsWith('/') || shot.includes('..') || !shot.startsWith('assets/screenshots/')) {
    throw new Error(`截图路径无效：${String(shot)}`);
  }
  await access(path.join(root, shot));
}

const patch = await readFile(path.join(root, 'cordis.patch.yml'), 'utf8');
if (!patch.includes(`name: ${manifest.name}`)) throw new Error('cordis.patch.yml 的包名与 package.json 不一致。');
if (!patch.includes('id: weread-obsidian')) throw new Error('cordis.patch.yml 缺少稳定插件 id。');

const publishFiles = ['index.js', 'client.js', 'lib/gateway.js', 'lib/store.js', 'lib/sync.js', 'lib/exporter.js', 'lib/reader.js', 'lib/reader-bootstrap.js', 'lib/ask-queue.js', 'lib/session-keys.js', 'package.json', 'cordis.patch.yml'];
for (const file of publishFiles) {
  const text = await readFile(path.join(root, file), 'utf8');
  if (/BaiduNetdiskDownload|BaiduSyncdisk|C:\\Users\\|D:\\Baidu/i.test(text)) {
    throw new Error(`${file} 含个人绝对路径，不能发布。`);
  }
  if (/weread:\/\/reading/i.test(text)) throw new Error(`${file} 仍手工拼接 weread://reading。`);
}
console.log('插件清单、入口文件和个人信息检查通过。');
