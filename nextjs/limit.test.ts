import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trafficLimiter } from './src/limit.ts';

const T = Date.parse('2026-12-13T14:00:00Z');
const pay = { method: 'POST', route: '/api/pay', status: 500 };

test('a million successful requests become one number', () => {
  const l = trafficLimiter();
  for (let i = 0; i < 1_000_000; i++) l.ok(T);
  assert.deepEqual(l.take(T), []);
  assert.equal(l.pending(), true);
  assert.deepEqual(l.take(T + 60_000), [{ minute: T, ok: 1_000_000, failed: [], other: 0 }]);
  assert.deepEqual(l.take(T + 60_000), []);
  assert.equal(l.pending(), false);
});

test('an outage sends a few examples and the full count', () => {
  const l = trafficLimiter();
  let sent = 0;
  for (let i = 0; i < 100_000; i++) if (l.failed(pay, T)) sent++;
  assert.equal(sent, 5);
  assert.equal(l.take(T + 60_000)[0].failed[0].count, 100_000);
  assert.equal(l.failed(pay, T + 60_000), true);
});

test('a loud problem does not hide a new one, even with the budget used up', () => {
  const l = trafficLimiter({ perMinute: 5 });
  for (let i = 0; i < 1000; i++) l.failed(pay, T);
  assert.equal(l.failed({ ...pay, route: '/api/login' }, T), true);
  assert.equal(l.failed({ ...pay, route: '/api/login' }, T), false);
});

test('memory stays bounded', () => {
  const l = trafficLimiter({ maxProblems: 100 });
  let sent = 0;
  for (let i = 0; i < 5000; i++) if (l.failed({ ...pay, route: `/r${i}` }, T)) sent++;
  assert.equal(sent, 100);
  assert.equal(l.take(T + 60_000)[0].other, 4900);
  for (let i = 2; i < 100; i++) l.ok(T + i * 60_000);
  assert.ok(l.take(T + 200 * 60_000).length <= 10);
});
