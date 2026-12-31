function cleanTitle(value, limit = 180) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, limit);
}

function cleanBookId(value) {
  return String(value || '').trim().slice(0, 80);
}

function accountSegment(userVid) {
  const clean = String(userVid || '').trim().replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  return clean || 'local';
}

export function sessionKeyFor(book, userVid = '') {
  const id = cleanBookId(book?.bookId);
  const title = cleanTitle(book?.title, 140);
  const base = id ? `b:${id}` : title ? `t:${title}` : '';
  return base ? `v2:${accountSegment(userVid)}:${base}` : '';
}

// 主面板专用的 WeRead 问 DSH 会话：每个账号只保留一个，不随当前书籍变化。
export function dedicatedSessionKeyFor(userVid = '') {
  return `v2:${accountSegment(userVid)}:d:weread`;
}

// 旧版映射：有书名时用书名，否则用 book:<id>。仅用于单次迁移和兼容读取。
export function legacySessionKeysFor(book) {
  const keys = [];
  const title = cleanTitle(book?.title);
  const id = cleanBookId(book?.bookId);
  if (title) keys.push(title);
  if (id) keys.push(`book:${id}`);
  return [...new Set(keys)];
}
