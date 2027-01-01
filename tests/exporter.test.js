import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  MARKER_END,
  MARKER_START,
  buildParts,
  exportToObsidian,
  mergeNote,
  renderBookNote,
  yamlStr,
} from '../lib/exporter.js';

function book(id = 'book-1', title = '测试书') {
  return {
    bookId: id,
    title,
    author: '作者',
    readerLink: 'https://weread.qq.com/example',
    readingProgress: 45,
    markedStatus: 0,
    readInfo: {
      readingBookDate: 1767225600,
      readingProgress: 45,
      readingTime: 7380,
      showDetail: 1,
      readDetail: {
        totalReadDay: 2,
        totalReadingTime: 7380,
        data: [
          { readDate: 1767225600, readTime: 3600 },
          { readDate: 1767312000, readTime: 3780 },
        ],
      },
    },
    bookmarkList: {
      chapters: [{ chapterUid: 1, title: '第一章' }],
      updated: [{ bookmarkId: 'mark-1', chapterUid: 1, markText: '一段划线', createTime: 1767225600 }],
    },
    mineReviews: [{ review: { reviewId: 'review-1', content: '我的想法', createTime: 1767225600 } }],
  };
}

test('单书笔记包含阅读明细和官方链接，不手工拼接 weread 协议', () => {
  const text = renderBookNote(book(), '2026-01-02T03:04:05');
  assert.match(text, /## 阅读明细/);
  assert.match(text, /2026-01-01 \| 1小时0分钟/);
  assert.match(text, /https:\/\/weread.qq.com\/example/);
  assert.doesNotMatch(text, /weread:\/\/reading/);
  assert.match(text, /read_days: 2/);
  assert.match(text, /reading_time_seconds: 7380/);
});

test('增量合并保留自定义 frontmatter 和标记外手写正文', () => {
  const generated = renderBookNote(book(), '2026-01-02');
  const oldText = generated
    .replace('---\n', '---\nrating: 5\n')
    .replace(MARKER_END, `${MARKER_END}\n\n## 我的整理\n\n这段不能丢。`);
  const merged = mergeNote(oldText, renderBookNote(book(), '2026-02-03'));
  assert.match(merged.text, /rating: 5/);
  assert.match(merged.text, /这段不能丢。/);
  assert.match(merged.text, /2026-02-03/);
  assert.equal((merged.text.match(new RegExp(MARKER_START, 'g')) || []).length, 1);
});

test('重名书籍按 bookId 隔离，重复导出保留手写内容并创建备份', async (t) => {
  const vault = await mkdtemp(path.join(tmpdir(), 'weread-obsidian-test-'));
  t.after(() => rm(vault, { recursive: true, force: true }));
  const data = {
    exportedAt: '2026-01-02T03:04:05',
    profile: { name: '测试账号' },
    reading: {},
    notebooksMeta: {},
    notebooks: [],
    noteDetails: [book('id-a', '同名书'), book('id-b', '同名书')],
    errors: [],
  };
  const first = await exportToObsidian(data, vault);
  assert.equal(first.written.length, 3);
  const firstPath = path.join(vault, '同名书 - id-a.md');
  const secondPath = path.join(vault, '同名书 - id-b.md');
  assert.match(await readFile(firstPath, 'utf8'), /bookId: "id-a"/);
  assert.match(await readFile(secondPath, 'utf8'), /bookId: "id-b"/);

  await writeFile(firstPath, `${await readFile(firstPath, 'utf8')}\n\n## 我的补充\n\n保留我。`, 'utf8');
  await exportToObsidian({ ...data, exportedAt: '2026-02-03T03:04:05' }, vault);
  assert.match(await readFile(firstPath, 'utf8'), /保留我。/);
  assert.match(await readFile(path.join(vault, '.weread-obsidian-backup', '同名书 - id-a.md.bak'), 'utf8'), /保留我。/);
});

test('frontmatter 的用户字段不会被程序字段覆盖', () => {
  const { pairs } = buildParts(book(), '2026-01-02');
  assert.equal(pairs.filter(([key]) => key === 'title').length, 1);
  assert.equal(pairs.find(([key]) => key === 'status')[1], 'status: 在读');
});

test('yamlStr 给易误读的值加引号，普通中文书名保持裸值', () => {
  assert.equal(yamlStr('测试书'), '测试书');
  assert.equal(yamlStr('true'), '"true"');
  assert.equal(yamlStr('123'), '"123"');
  assert.equal(yamlStr('a: b'), '"a: b"');
  assert.equal(yamlStr('#tag'), '"#tag"');
  assert.equal(yamlStr('- item'), '"- item"');
  assert.equal(yamlStr(' 前后有空格 '), '" 前后有空格 "');
});

test('与概览同名或仅大小写不同的书籍不会互相覆盖', async (t) => {
  const vault = await mkdtemp(path.join(tmpdir(), 'weread-obsidian-dup-'));
  t.after(() => rm(vault, { recursive: true, force: true }));
  const data = {
    exportedAt: '2026-01-02T03:04:05',
    profile: { name: '测试账号' },
    reading: {}, notebooksMeta: {}, notebooks: [],
    noteDetails: [book('id-1', '微信读书统计'), book('id-2', 'Book'), book('id-3', 'book')],
    errors: [],
  };
  const result = await exportToObsidian(data, vault);
  const files = (await readdir(vault)).sort();
  assert.ok(files.includes('微信读书统计.md'), '概览文件应保留');
  assert.ok(files.some((name) => name === '微信读书统计 - id-1.md'), '与概览同名的书应带 bookId 后缀');
  assert.equal(result.written.length, 4);
  assert.ok(files.includes('Book - id-2.md'));
  assert.ok(files.includes('book - id-3.md'));
});
