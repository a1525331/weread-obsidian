export function createAskQueue({ leaseMs = 60_000, maxItems = 20, now = () => Date.now() } = {}) {
  const items = [];

  function add(item) {
    if (!item?.id) throw new Error('提问缺少标识。');
    const entry = { ...item, claimedAt: 0, attempts: 0 };
    items.push(entry);
    while (items.length > maxItems) items.shift();
    return entry;
  }

  function claim() {
    const timestamp = now();
    const available = items.filter((item) => !item.claimedAt || timestamp - item.claimedAt >= leaseMs);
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
