import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionKeyFor, legacySessionKeysFor, dedicatedSessionKeyFor } from '../lib/session-keys.js';

test('书籍会话键优先使用 bookId，并按账号隔离', () => {
  assert.equal(sessionKeyFor({ bookId: '123', title: '三体' }, 'user-a'), 'v2:user-a:b:123');
  assert.equal(sessionKeyFor({ bookId: '123', title: '三体' }, 'user-b'), 'v2:user-b:b:123');
  assert.equal(sessionKeyFor({ title: '三体' }, 'user-a'), 'v2:user-a:t:三体');
  assert.equal(sessionKeyFor({ bookId: '123' }), 'v2:local:b:123');
  assert.equal(sessionKeyFor({}), '');
});

test('旧版书名与 book: 标识仍可作为迁移来源', () => {
  assert.deepEqual(legacySessionKeysFor({ bookId: '123', title: '三体' }), ['三体', 'book:123']);
  assert.deepEqual(legacySessionKeysFor({ title: '  三体  第一部  ' }), ['三体 第一部']);
  assert.deepEqual(legacySessionKeysFor({}), []);
});

test('主面板使用按账号隔离的 WeRead 专用会话键', () => {
  assert.equal(dedicatedSessionKeyFor('user-a'), 'v2:user-a:d:weread');
  assert.equal(dedicatedSessionKeyFor('user-b'), 'v2:user-b:d:weread');
  assert.equal(dedicatedSessionKeyFor(''), 'v2:local:d:weread');
  assert.notEqual(dedicatedSessionKeyFor('user-a'), sessionKeyFor({ title: '三体' }, 'user-a'));
});
