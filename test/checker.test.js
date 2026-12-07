import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WEEKS, factsFor, recorded, root } from './helpers.js';
import { checkDraft, claimedDirection } from '../src/checker.js';
import { plainDraft } from '../src/template.js';

const table = factsFor('2026-10-12'); // the refund-spike week
const draft = (over = {}) => ({
  subject: 'Refunds spiked on {refunds.top_product.name}',
  headline: 'Refunds pulled net sales down {sales.net.vs_base} against the 4-week average.',
  watch: [{ anomaly_id: 'anomaly.refunds', sentence: '{refunds.count} orders were refunded, against {refunds.count.base} normally.', action: 'Pull the batch and check it today.' }],
  sections: [{ heading: 'Sales', sentences: ['Net sales came to {sales.net}.'] }],
  ...over,
});
const kinds = d => checkDraft(d, table).violations.map(v => `${v.kind}:${v.found}`);

test('a draft that cites every number passes', () => {
  assert.deepEqual(checkDraft(draft(), table).violations, []);
});

test('typed numbers are rejected, in digits or in words, and a typed fact value points at its id', () => {
  const v = checkDraft(draft({ headline: 'Refunds hit $612 this week, roughly double, and twelve more than usual.' }), table).violations;
  assert.deepEqual(v.map(x => x.found), ['$612', 'double', 'twelve']);
  const typedFact = checkDraft(draft({ headline: `Net sales were ${'$4,125'}.` }), table).violations[0];
  assert.match(typedFact.detail, /cite \{sales\.net\}/);
});

test('quantities in words count, including one, both and half, but not "one of" or "no one"', () => {
  const found = t => checkDraft(draft({ headline: t }), table).violations.map(v => v.found);
  assert.deepEqual(found('One wholesale win and both proposals moved.'), ['One', 'both']);
  assert.deepEqual(found('Refunds were roughly half of normal.'), ['half']);
  assert.deepEqual(found('One of the deals moved and no one called; a one-off order.'), []);
  assert.deepEqual(found('Refunds took a third of sales, a threefold jump; the third week running.'), ['a third', 'threefold']);
});

test('names with digits, ordinals and the report\'s own 4-week window are not numbers', () => {
  const ok = draft({ sections: [{ heading: 'Traffic', sentences: ['GA4 shows the first steady week; MRR is up over the last four weeks.', 'Check the 4-week average before the second batch.'] }] });
  assert.deepEqual(kinds(ok), []);
});

test('a citation of a fact that does not exist is rejected', () => {
  assert.deepEqual(kinds(draft({ headline: 'Net sales were {sales.netto}.' })), ['unknown_fact:{sales.netto}']);
});

test('a direction word that contradicts the change is rejected', () => {
  // sales.net.vs_base is negative this week
  assert.deepEqual(kinds(draft({ headline: 'Net sales rose {sales.net.vs_base}.' })), ['wrong_direction:{sales.net.vs_base}']);
  assert.deepEqual(kinds(draft({ headline: 'Net sales were {sales.net.vs_base} higher than usual.' })), ['wrong_direction:{sales.net.vs_base}']);
  assert.deepEqual(kinds(draft({ headline: 'Orders rose, but net sales fell {sales.net.vs_base}.' })), []);
  assert.deepEqual(kinds(draft({ headline: 'Net sales fell {sales.net.vs_base} more than orders suggest.' })), []);
  for (const verb of ['improved', 'surged', 'rebounded']) assert.deepEqual(kinds(draft({ headline: `Net sales ${verb} {sales.net.vs_base}.` })), ['wrong_direction:{sales.net.vs_base}'], verb);
  for (const verb of ['dipped', 'sank', 'eased', 'tumbled']) assert.deepEqual(kinds(draft({ headline: `Net sales ${verb} {sales.net.vs_base}.` })), [], verb);
  assert.equal(claimedDirection('Sessions were flat at {x.y}.', 21, 5), null);
});

test('a dollar change is direction-checked too', () => {
  const t = factsFor('2026-11-09');
  const mrr = t.facts.find(f => f.id === 'subs.mrr.change_4w');
  const said = mrr.value < 0 ? 'rose' : 'fell';
  const d = { ...draft(), watch: t.anomalies.map(a => ({ anomaly_id: a.id, sentence: `{${a.facts[0]}}`, action: 'x' })), headline: `MRR ${said} {subs.mrr.change_4w}.` };
  assert.deepEqual(checkDraft(d, t).violations.map(v => v.kind), ['wrong_direction']);
});

test('every flagged anomaly must be in the brief and cite one of its facts', () => {
  assert.deepEqual(kinds(draft({ watch: [] })), ['missed_anomaly:anomaly.refunds']);
  assert.deepEqual(kinds(draft({ watch: [{ anomaly_id: 'anomaly.refunds', sentence: 'Refunds were high.', action: 'Look into it.' }] })), ['uncited_anomaly:anomaly.refunds']);
  assert.deepEqual(kinds(draft({ watch: [...draft().watch, { anomaly_id: 'anomaly.made_up', sentence: 'x', action: 'y' }] })), ['unknown_anomaly:anomaly.made_up']);
});

test('all 12 recorded final drafts pass and every rejected first draft is still rejected', () => {
  for (const w of WEEKS) {
    const rec = recorded(w);
    const t = factsFor(w);
    for (const d of rec.drafts) assert.equal(checkDraft(d.draft, t).ok, d.ok, `${w} attempt ${d.attempt}`);
    assert.equal(rec.drafts.at(-1).ok, true);
  }
});

test('the first recording\'s GA4 false positive is fixed; its real catches still fail', () => {
  const { drafts } = JSON.parse(fs.readFileSync(path.join(root, 'test/fixtures/first-recording-rejections.json'), 'utf8'));
  const now = Object.fromEntries(drafts.map(d => [d.week_start, checkDraft(d.draft, factsFor(d.week_start)).violations.map(v => v.found)]));
  for (const w of ['2026-11-02', '2026-10-26']) assert.ok(!now[w].includes('4'), `${w}: "GA4" is a name, not a number`);
  assert.ok(now['2026-10-26'].includes('halved'));
  assert.ok(now['2026-09-21'].includes('doubled'));
});

test('the plain template passes the checker in every week', () => {
  for (const w of WEEKS) {
    const t = factsFor(w);
    assert.deepEqual(checkDraft(plainDraft(t), t).violations, [], w);
  }
});
