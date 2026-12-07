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

test('with the delivery log, an hourly schedule sends each reader exactly once a week, at 07:00 local', () => {
  const people = [
    { name: 'A', email: 'a@x', timezone: 'America/New_York' }, { name: 'B', email: 'b@x', timezone: 'America/Phoenix' },
    { name: 'C', email: 'c@x', timezone: 'Europe/London' }, { name: 'D', email: 'd@x', timezone: 'Pacific/Auckland' }, { name: 'E', email: 'e@x', timezone: 'Asia/Kolkata' },
  ];
  const log = []; // the delivery log: {week_start, email}
  const sends = [];
  const start = Date.parse('2026-10-18T00:00:00Z');
  for (let t = start; t < start + 21 * 24 * HOUR; t += HOUR) {
    for (const r of dueRecipients(t, people, { businessTz: 'America/New_York', delivered: log })) {
      sends.push({ ...r, t });
      log.push({ week_start: r.week_start, email: r.email });
    }
  }
  const perWeek = new Map();
  for (const s of sends) perWeek.set(`${s.name} ${s.week_start}`, (perWeek.get(`${s.name} ${s.week_start}`) ?? 0) + 1);
  for (const n of perWeek.values()) assert.equal(n, 1);
  for (const s of sends) assert.match(s.local_time, / 07:00$/);
  assert.equal(new Set(sends.map(s => s.name)).size, people.length);
});

test('a missed 07:00 run is caught up at the next hour, and not repeated after that', () => {
  const r = [{ name: 'Maya', email: 'maya@x', timezone: 'America/New_York' }];
  const eight = Date.parse('2026-10-19T12:00:00Z'); // 08:00 EDT: the 07:00 run never happened
  const [late] = dueRecipients(eight, r, { businessTz: 'America/New_York' });
  assert.equal(late.local_time, '2026-10-19 08:00');
  assert.deepEqual(dueRecipients(eight + HOUR, r, { businessTz: 'America/New_York', delivered: [{ week_start: late.week_start, email: 'MAYA@x' }] }), []);
  assert.deepEqual(dueRecipients(Date.parse('2026-10-20T12:00:00Z'), r, { businessTz: 'America/New_York' }), []); // Tuesday
});

test('a reader far east of the business gets the business\'s last complete week', () => {
  // Monday 07:00 in Auckland is still Sunday afternoon in New York: that week is not over, so it is the one before.
  const t = Date.parse('2026-11-08T18:00:00Z');
  const [r] = dueRecipients(t, [{ name: 'Auckland', timezone: 'Pacific/Auckland' }], { businessTz: 'America/New_York' });
  assert.equal(r.week_start, '2026-10-26');
  assert.equal(lastCompleteWeekStart(Date.parse('2026-11-09T12:00:00Z'), 'America/New_York'), '2026-11-02');
});
