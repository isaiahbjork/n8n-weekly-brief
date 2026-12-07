import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WEEKS, PLANTED, sources, factsFor } from './helpers.js';
import { UNITS } from '../src/format.js';
import { parseBankCsv } from '../src/facts.js';

const fact = (t, id) => t.facts.find(f => f.id === id);

test('each planted event is flagged in the week it starts, and nothing unplanned is flagged', () => {
  for (const w of WEEKS) {
    const ids = factsFor(w).anomalies.map(a => a.id);
    if (PLANTED[w]) assert.ok(ids.includes(PLANTED[w]), `${w} should flag ${PLANTED[w]}, got ${ids}`);
    // the later weeks carry the ongoing ones: the tracking gap runs two weeks, the stalled deal stays stalled
    const allowed = new Set(Object.entries(PLANTED).filter(([pw]) => pw <= w).map(([, id]) => id));
    for (const id of ids) assert.ok(allowed.has(id), `${w}: unexpected anomaly ${id}`);
  }
});

test('the refund spike names the product behind it', () => {
  const t = factsFor('2026-10-12');
  assert.equal(fact(t, 'refunds.top_product.name').value, 'Kenya Nyeri Gatomboya AA');
  assert.ok(fact(t, 'refunds.count').value >= 3 * fact(t, 'refunds.count.base').value);
});

test('the tracking anomaly is sessions down while orders held', () => {
  const t = factsFor('2026-10-26');
  assert.ok(fact(t, 'traffic.sessions.vs_base').value <= -0.35);
  assert.ok(fact(t, 'sales.orders.vs_base').value > -0.15);
});

test('every fact has an id, a known unit, a source and a query; ids are unique', () => {
  for (const w of WEEKS) {
    const t = factsFor(w);
    assert.equal(new Set(t.facts.map(f => f.id)).size, t.facts.length);
    for (const f of t.facts) {
      assert.match(f.id, /^[a-z0-9_]+(\.[a-z0-9_]+)+$/);
      assert.ok(UNITS.includes(f.unit), `${f.id}: unit ${f.unit}`);
      assert.ok(f.source && f.query, `${f.id} needs a source and a query`);
      if (f.unit !== 'text' && f.unit !== 'date') assert.ok(Number.isFinite(f.value), `${f.id} = ${f.value}`);
    }
    for (const a of t.anomalies) for (const id of a.facts) assert.ok(fact(t, id), `${a.id} cites missing ${id}`);
  }
});

test('a week\'s facts use only what was known by its Monday', () => {
  // Cut every source off at the end of the week, as if the brief had run that Monday with live APIs.
  const all = sources();
  for (const w of ['2026-09-14', '2026-10-12', '2026-11-02']) {
    const t = factsFor(w);
    const end = Date.parse(t.week.end_utc);
    const cut = {
      orders: all.orders.filter(o => Date.parse(o.created_at) < end)
        .map(o => ({ ...o, refunds: o.refunds.filter(r => Date.parse(r.created_at) < end) })),
      subscriptions: all.subscriptions.filter(s => s.created * 1000 < end)
        .map(s => (s.canceled_at && s.canceled_at * 1000 >= end ? { ...s, status: 'active', canceled_at: null, ended_at: null } : s)),
      deals: all.deals.filter(d => Date.parse(d.createdAt) < end).map(d => ({
        ...d, propertiesWithHistory: { dealstage: d.propertiesWithHistory.dealstage.filter(h => Date.parse(h.timestamp) < end) },
      })),
      ga4: { ...all.ga4, rows: all.ga4.rows.filter(r => r.dimensionValues[0].value <= t.week.end.replace(/-/g, '')) },
      bankCsv: all.bankCsv.split('\n').filter((l, i) => i === 0 || l.slice(0, 10) <= t.week.end).join('\n'),
    };
    assert.deepEqual(factsFor(w, cut), t);
  }
});

test('the bank CSV parser handles quoted fields and says which column is missing', () => {
  const rows = parseBankCsv('Date,Description,Amount,Balance\n2026-10-01,"ACME, INC",-12.50,100.00\n');
  assert.deepEqual(rows, [{ date: '2026-10-01', description: 'ACME, INC', amount: -12.5, balance: 100 }]);
  assert.throws(() => parseBankCsv('Date,Memo,Amount,Balance\n'), /no "description" column/);
});
