import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekWindow, zonedToUtc, dueRecipients, sendInstant, lastCompleteWeekStart, parseDate } from '../src/time.js';

const HOUR = 3_600_000;
const iso = t => new Date(t).toISOString();

test('a reporting week is 168 hours, or 167/169 when DST changes inside it', () => {
  assert.equal((weekWindow('2026-10-12', 'America/New_York').end - weekWindow('2026-10-12', 'America/New_York').start) / HOUR, 168);
  const autumn = weekWindow('2026-10-26', 'America/New_York'); // clocks go back Sunday Nov 1
  assert.equal((autumn.end - autumn.start) / HOUR, 169);
  const spring = weekWindow('2027-03-08', 'America/New_York'); // clocks go forward Sunday Mar 14
  assert.equal((spring.end - spring.start) / HOUR, 167);
  assert.throws(() => weekWindow('2026-10-13', 'America/New_York'), /starts on a Monday/);
});

test('wall-clock times resolve correctly in the DST gap and overlap', () => {
  // 02:30 on Mar 14 2027 does not exist in New York; it resolves to just after the jump (03:30 EDT).
  assert.equal(iso(zonedToUtc({ ...parseDate('2027-03-14'), hour: 2, minute: 30 }, 'America/New_York')), '2027-03-14T07:30:00.000Z');
  // 01:30 on Nov 1 2026 happens twice; the first one (EDT) wins.
  assert.equal(iso(zonedToUtc({ ...parseDate('2026-11-01'), hour: 1, minute: 30 }, 'America/New_York')), '2026-11-01T05:30:00.000Z');
});

test('07:00 Monday local, in UTC, moves with each zone\'s own DST change', () => {
  const r = tz => ({ timezone: tz });
  // Oct 26: London is back on GMT, New York is still on EDT, Phoenix never changes.
  assert.equal(iso(sendInstant('2026-10-19', r('Europe/London'))), '2026-10-26T07:00:00.000Z');
  assert.equal(iso(sendInstant('2026-10-19', r('America/New_York'))), '2026-10-26T11:00:00.000Z');
  assert.equal(iso(sendInstant('2026-10-19', r('America/Phoenix'))), '2026-10-26T14:00:00.000Z');
  // A week later New York has changed too.
  assert.equal(iso(sendInstant('2026-10-26', r('America/New_York'))), '2026-11-02T12:00:00.000Z');
});

test('an hourly schedule matches each recipient exactly once a week, across DST changes', () => {
  const people = [
    { name: 'A', timezone: 'America/New_York' }, { name: 'B', timezone: 'America/Phoenix' },
    { name: 'C', timezone: 'Europe/London' }, { name: 'D', timezone: 'Pacific/Auckland' }, { name: 'E', timezone: 'Asia/Kolkata' },
  ];
  const counts = new Map();
  const start = Date.parse('2026-10-18T00:00:00Z');
  for (let t = start; t < start + 21 * 24 * HOUR; t += HOUR) {
    for (const r of dueRecipients(t, people, { businessTz: 'America/New_York' })) {
      const key = `${r.name} ${r.week_start}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  for (const n of counts.values()) assert.equal(n, 1);
  assert.equal(new Set([...counts.keys()].map(k => k.split(' ')[0])).size, people.length);
});

test('a reader far east of the business gets the business\'s last complete week', () => {
  // Monday 07:00 in Auckland is still Sunday afternoon in New York: that week is not over, so it is the one before.
  const t = Date.parse('2026-11-08T18:00:00Z');
  const [r] = dueRecipients(t, [{ name: 'Auckland', timezone: 'Pacific/Auckland' }], { businessTz: 'America/New_York' });
  assert.equal(r.week_start, '2026-10-26');
  assert.equal(lastCompleteWeekStart(Date.parse('2026-11-09T12:00:00Z'), 'America/New_York'), '2026-11-02');
});
