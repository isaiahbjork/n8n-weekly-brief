// Runs the "Weekly brief evaluation" workflow as an n8n Evaluation (one test case per recorded week, read from
// the brief_eval_weeks Data Table) and saves the run and its per-week metrics to executions/n8n-evaluation.json.
//   node scripts/run-evaluation.mjs
import fs from 'node:fs';
import path from 'node:path';
import { n8nClient, root } from './n8n-api.mjs';

const n8n = await n8nClient();
const wf = (await n8n.api('GET', '/workflows')).find(w => w.name === 'Hearthwood · Weekly brief evaluation');
if (!wf) throw new Error('No evaluation workflow; run scripts/provision.mjs first');
const started = await n8n.api('POST', `/workflows/${wf.id}/test-runs/new`, {});
const runId = started.id ?? started.testRunId ?? started.data?.id;
let run;
for (let i = 0; i < 120; i++) {
  await new Promise(r => setTimeout(r, 1000));
  const runs = await n8n.api('GET', `/workflows/${wf.id}/test-runs`);
  run = (runs.data ?? runs).find(r => !runId || r.id === runId) ?? (runs.data ?? runs)[0];
  if (run && ['completed', 'error', 'cancelled'].includes(run.status)) break;
}
if (run?.status !== 'completed') throw new Error(`Evaluation run did not complete: ${JSON.stringify(run)}`);
const cases = await n8n.api('GET', `/workflows/${wf.id}/test-runs/${run.id}/test-cases`);
const out = {
  workflow: wf.name, test_run: run.id, status: run.status, run_at: run.runAt ?? run.createdAt, completed_at: run.completedAt,
  metrics: run.metrics,
  cases: (cases.data ?? cases).map(c => ({ status: c.status, inputs: c.inputs, metrics: c.metrics })),
};
fs.writeFileSync(path.join(root, 'executions', 'n8n-evaluation.json'), JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify({ status: out.status, metrics: out.metrics, cases: out.cases.length }, null, 2));
