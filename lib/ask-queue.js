export function createAskQueue({ leaseMs = 60_000, maxItems = 20, maxAttempts = 3, now = () => Date.now() } = {}) {
  const items = [];

  function add(item) {
    if (!item?.id) throw new Error('提问缺少标识。');
    const entry = { ...item, claimedAt: 0, attempts: 0 };
    items.push(entry);
    while (items.length > maxItems) {
      // 溢出时优先淘汰最旧的未认领条目，避免丢掉正在等待 ack 的提问。
      const disposable = items.findIndex((entryItem) => !entryItem.claimedAt);
      items.splice(disposable >= 0 ? disposable : 0, 1);
    }
    return entry;
  }

  function claim() {
    const timestamp = now();
    // 尝试次数已耗尽且租约过期的条目直接移除，避免一直占着队列位置。
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index];
      if (item.attempts >= maxAttempts && (!item.claimedAt || timestamp - item.claimedAt >= leaseMs)) items.splice(index, 1);
    }
    const available = items.filter((item) => item.attempts < maxAttempts
      && (!item.claimedAt || timestamp - item.claimedAt >= leaseMs));
    for (const item of available) {
      item.claimedAt = timestamp;
      item.attempts += 1;
    }
    return available;
  }

  function ack(id) {
    const index = items.findIndex((item) => item.id === String(id || ''));
    if (index < 0) return null;
    return items.splice(index, 1)[0];
  }

  function clear() {
    items.length = 0;
  }

  function size() {
    return items.length;
  }

  return { add, claim, ack, clear, size };
}
