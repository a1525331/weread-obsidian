import test from 'node:test';
import assert from 'node:assert/strict';
import { createAskQueue } from '../lib/ask-queue.js';

test('提问队列用租约领取，租约过期后可重投，ack 后移除', () => {
  let now = 10_000;
  const queue = createAskQueue({ leaseMs: 1_000, maxItems: 2, now: () => now });
  queue.add({ id: 'a', prompt: 'A' });
  queue.add({ id: 'b', prompt: 'B' });
  queue.add({ id: 'c', prompt: 'C' });
  assert.equal(queue.size(), 2, '超过上限时淘汰最旧条目');

  const first = queue.claim();
  assert.deepEqual(first.map((item) => item.id), ['b', 'c']);
  assert.deepEqual(queue.claim(), [], '租约内不会重复投递');

  now += 1_000;
  const retried = queue.claim();
  assert.deepEqual(retried.map((item) => item.id), ['b', 'c']);
  assert.equal(retried[0].attempts, 2);

  const acked = queue.ack('b');
  assert.equal(acked.id, 'b');
  assert.equal(queue.ack('missing'), null);
  now += 1_000;
  assert.deepEqual(queue.claim().map((item) => item.id), ['c']);

  queue.clear();
  assert.equal(queue.size(), 0);
});

test('尝试次数耗尽且租约过期的提问会被移除，不再占队列位置', () => {
  let now = 10_000;
  const queue = createAskQueue({ leaseMs: 1_000, maxItems: 5, maxAttempts: 2, now: () => now });
  queue.add({ id: 'a', prompt: 'A' });
  assert.deepEqual(queue.claim().map((item) => item.id), ['a']);
  now += 1_000;
  assert.deepEqual(queue.claim().map((item) => item.id), ['a']);
  now += 1_000;
  assert.deepEqual(queue.claim(), [], '超过尝试上限后不再重复投递');
  assert.equal(queue.size(), 0, '耗尽的条目应被移除');
});
