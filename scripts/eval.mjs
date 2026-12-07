// Scores the recorded run from what n8n archived (executions/): the README numbers come from here.
//   node scripts/eval.mjs            prints the table and writes executions/eval.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { untracedNumbers } from '../src/audit.js';
import { zonedParts } from '../src/time.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'executions');
const PLANTED = { '2026-10-12': 'anomaly.refunds', '2026-10-26': 'anomaly.tracking', '2026-11-02': 'anomaly.stalled.18273641007' };
const REF = /\{([a-z0-9_]+(?:\.[a-z0-9_]+)+)\}/gi;

const briefs = fs.readdirSync(path.join(dir, 'briefs')).filter(f => f.endsWith('.json')).sort()
  .map(f => JSON.parse(fs.readFileSync(path.join(dir, 'briefs', f), 'utf8')));
const runs = JSON.parse(fs.readFileSync(path.join(dir, 'executions.json'), 'utf8'));
const deliveries = JSON.parse(fs.readFileSync(path.join(dir, 'deliveries.json'), 'utf8'));

const strings = d => [d.subject, d.headline, ...d.watch.flatMap(w => [w.sentence, w.action]), ...d.sections.flatMap(s => s.sentences)];
const watchCites = (draft, anomaly) => {
  const w = draft.watch.find(x => x.anomaly_id === anomaly.id);
  return !!w && [...`${w.sentence} ${w.action}`.matchAll(REF)].some(m => anomaly.facts.includes(m[1]));
};

let planted = 0, flagged = 0, flaggedCovered = 0, firstDraftCovered = 0, numbers = 0;
const untraced = {};
const rejectedKinds = {};
for (const b of briefs) {
  const final = b.drafts.at(-1).draft;
  const first = b.drafts[0].draft;
  const byId = new Map(b.facts.map(f => [f.id, f]));
  for (const a of b.anomalies) {
    flagged++;
    if (watchCites(final, a)) flaggedCovered++;
    if (first && watchCites(first, a)) firstDraftCovered++;
  }
  const p = PLANTED[b.week_start];
  if (p && watchCites(final, b.anomalies.find(a => a.id === p) ?? { id: p, facts: [] })) planted++;
  for (const s of strings(final)) for (const m of s.matchAll(REF)) if (byId.get(m[1])?.unit !== 'text') numbers++;
  const left = untracedNumbers(b.text, b.facts);
  if (left.length) untraced[b.week_start] = left;
  for (const r of b.rejected) for (const v of r.violations) rejectedKinds[`${v.kind}: ${v.found.toLowerCase()}`] = (rejectedKinds[`${v.kind}: ${v.found.toLowerCase()}`] ?? 0) + 1;
}

const written = runs.filter(r => r.outcome === 'wrote the brief');
// Each delivery happened in a run acting for that reader's Monday 07:00 (the 12 weeks were replayed with
// "Run for a given time" set to those hours; the hourly schedule matches the same hours).
let at0700 = 0, deliveredInRuns = 0;
for (const r of runs) for (const line of r.recipients ?? []) {
  deliveredInRuns++;
  const tz = line.split(' ').at(-1);
  const p = zonedParts(Date.parse(r.acting_for), tz);
  if (p.weekday === 1 && p.hour === 7) at0700++;
}
const ms = written.map(r => r.ms).sort((a, b) => a - b);
const cost = briefs.reduce((a, b) => a + b.cost_usd, 0);
const calls = briefs.reduce((a, b) => a + b.attempts, 0);
const result = {
  weeks: briefs.length,
  model: [...new Set(briefs.map(b => b.model))].join(', '),
  planted_events_in_their_week: `${planted} of ${Object.keys(PLANTED).length}`,
  flagged_anomalies_covered: `${flaggedCovered} of ${flagged}`,
  flagged_anomalies_covered_by_first_drafts: `${firstDraftCovered} of ${flagged}`,
  numbers_cited_in_final_drafts: numbers,
  sent_texts_with_an_untraced_number: `${Object.keys(untraced).length} of ${briefs.length}`,
  untraced_numbers_in_sent_texts: untraced,
  first_drafts_rejected: `${briefs.filter(b => !b.drafts[0].ok).length} of ${briefs.length}`,
  sent_after_one_retry: briefs.filter(b => b.status === 'claude_after_retry').length,
  sent_as_plain_template: briefs.filter(b => b.status === 'plain_template').length,
  what_the_checker_caught: rejectedKinds,
  claude_calls: calls,
  input_tokens: briefs.reduce((a, b) => a + b.input_tokens, 0),
  output_tokens: briefs.reduce((a, b) => a + b.output_tokens, 0),
  cost_usd_total: Math.round(cost * 10000) / 10000,
  cost_usd_per_week: Math.round(cost / briefs.length * 10000) / 10000,
  generation_ms_median: ms[Math.floor(ms.length / 2)],
  generation_ms_max: ms.at(-1),
  executions: runs.length,
  emails_sent: deliveries.length,
  deliveries_in_the_run_for_the_readers_0700: `${at0700} of ${deliveredInRuns}`,
};
fs.writeFileSync(path.join(dir, 'eval.json'), JSON.stringify(result, null, 2) + '\n');
for (const [k, v] of Object.entries(result)) console.log(`${k.padEnd(44)} ${typeof v === 'object' ? JSON.stringify(v) : v}`);
