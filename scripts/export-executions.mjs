// Pulls the weekly-brief executions from the local n8n and writes executions/executions.json: per run, the time
// it acted for, the path through the nodes with per-node milliseconds, and what it did. Also writes each
// week's archived brief (email HTML, drafts, checker results) to executions/briefs/.
//   node scripts/export-executions.mjs
import fs from 'node:fs';
import path from 'node:path';
import { n8nClient, root } from './n8n-api.mjs';

const n8n = await n8nClient();
const wf = (await n8n.api('GET', '/workflows')).find(w => w.name === 'Hearthwood · Weekly brief');
if (!wf) throw new Error('No "Hearthwood · Weekly brief" workflow; run scripts/provision.mjs first');

// n8n stores run data "flatted": strings inside objects are indexes into the top-level array.
function unflatten(text) {
  const arr = JSON.parse(text); const memo = new Map();
  const rev = i => {
    if (memo.has(i)) return memo.get(i);
    const v = arr[i];
    if (v === null || typeof v !== 'object') return v;
    const out = Array.isArray(v) ? [] : {}; memo.set(i, out);
    for (const [k, x] of Object.entries(v)) out[k] = typeof x === 'string' ? rev(+x) : x;
    return out;
  };
  return rev(0);
}

const list = [];
for (let lastId; ;) {
  const q = new URLSearchParams({ filter: JSON.stringify({ workflowId: wf.id }), limit: '100', ...(lastId ? { lastId } : {}) });
  const page = await n8n.api('GET', '/executions?' + q);
  const results = page.results ?? page;
  list.push(...results);
  if (results.length < 100) break;
  lastId = results.at(-1).id;
}

const runs = [];
for (const e of list.sort((a, b) => Number(a.id) - Number(b.id))) {
  const full = await n8n.api('GET', `/executions/${e.id}`);
  const rd = unflatten(full.data).resultData.runData;
  const first = (node, run = 0) => rd[node]?.[run]?.data?.main?.find(x => x?.length)?.[0]?.json;
  const steps = Object.entries(rd).flatMap(([name, rs]) => rs.map((r, i) => ({ name: rs.length > 1 ? `${name} #${i + 1}` : name, start: r.startTime, ms: r.executionTime ?? 0, status: r.executionStatus })))
    .sort((a, b) => a.start - b.start);
  const clock = first('Clock');
  const due = first('Who is due now?');
  const render = first('Render');
  const archived = first('Use the archived brief');
  const checks = (rd['Check numbers'] ?? []).map((_, i) => first('Check numbers', i)).map(c => ({ ok: c.last_check.ok, violations: c.last_check.violations }));
  const pages = n => (rd[n]?.[0]?.data?.main?.[0] ?? []).length;
  runs.push({
    execution_id: e.id, status: full.status, mode: full.mode,
    acting_for: clock?.now, trigger: clock?.trigger, ms: new Date(full.stoppedAt) - new Date(full.startedAt),
    week_start: due?.week_start ?? null,
    recipients: (due?.recipients ?? []).map(r => `${r.name} ${r.local_time} ${r.timezone}`),
    outcome: render ? 'wrote the brief' : archived ? 'sent the archived brief' : due?.due === false ? 'nobody due' : full.status,
    ...(render ? {
      brief: { subject: render.subject, status: render.status, model: render.model, attempts: render.attempts, input_tokens: render.input_tokens, output_tokens: render.output_tokens, cost_usd: render.cost_usd, footnotes: render.footnotes },
      checker: checks,
      source_pages: { shopify: pages('Shopify orders'), stripe: pages('Stripe subscriptions'), hubspot: pages('HubSpot deals') },
    } : {}),
    path: steps.map(s => `${s.name} (${s.ms} ms)`),
  });
}

const out = path.join(root, 'executions');
fs.mkdirSync(path.join(out, 'briefs'), { recursive: true });
fs.writeFileSync(path.join(out, 'executions.json'), JSON.stringify(runs, null, 2) + '\n');

const table = await n8n.tableByName('weekly_briefs');
const briefs = (await n8n.rows(table.id)).sort((a, b) => a.week_start.localeCompare(b.week_start));
for (const b of briefs) {
  fs.writeFileSync(path.join(out, 'briefs', `${b.week_start}.html`), b.html);
  fs.writeFileSync(path.join(out, 'briefs', `${b.week_start}.json`), JSON.stringify({
    week_start: b.week_start, status: b.status, model: b.model, attempts: b.attempts, subject: b.subject,
    input_tokens: b.input_tokens, output_tokens: b.output_tokens, cost_usd: b.cost_usd, generated_at: b.generated_at,
    drafts: JSON.parse(b.drafts), rejected: JSON.parse(b.rejected), anomalies: JSON.parse(b.anomalies), facts: JSON.parse(b.facts),
    text: b.text, slack: b.slack,
  }, null, 2) + '\n');
}
const deliveries = await n8n.rows((await n8n.tableByName('brief_deliveries')).id);
fs.writeFileSync(path.join(out, 'deliveries.json'), JSON.stringify(deliveries.map(({ id, createdAt, updatedAt, ...d }) => d), null, 2) + '\n');
console.log(runs.map(r => `#${r.execution_id} ${r.status} ${String(r.ms).padStart(6)} ms  ${r.acting_for}  ${r.week_start ?? ''}  ${r.outcome}${r.brief ? `  ${r.brief.status}, ${r.brief.attempts} draft(s), $${r.brief.cost_usd}` : ''}`).join('\n'));
console.log(`${briefs.length} briefs, ${deliveries.length} deliveries`);
