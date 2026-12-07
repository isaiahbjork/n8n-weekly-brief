// Sets up a fresh local n8n for the weekly brief: owner account, the Data Tables (recipients seeded from
// data/recipients.json, the evaluation dataset), the SMTP credential for Mailpit, then imports the three
// workflows, makes the alerts workflow the brief's error workflow, and activates the brief.
//   node scripts/provision.mjs            keeps the archive and delivery tables
//   node scripts/provision.mjs --reset    empties them first (before recording the 12 weeks again)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { n8nClient, readEnv, root } from './n8n-api.mjs';

const env = readEnv();
const reset = process.argv.includes('--reset');
const n8n = await n8nClient({ setupOwner: true });

const TABLES = {
  brief_recipients: [['name', 'string'], ['role', 'string'], ['email', 'string'], ['timezone', 'string']],
  weekly_briefs: [['week_start', 'string'], ['status', 'string'], ['model', 'string'], ['attempts', 'number'], ['rejected', 'string'], ['drafts', 'string'], ['subject', 'string'], ['html', 'string'], ['text', 'string'], ['slack', 'string'], ['facts', 'string'], ['anomalies', 'string'], ['input_tokens', 'number'], ['output_tokens', 'number'], ['cost_usd', 'number'], ['generated_at', 'string'], ['api_error', 'string']],
  brief_deliveries: [['week_start', 'string'], ['email', 'string'], ['timezone', 'string'], ['local_time', 'string'], ['sent_at', 'string'], ['from_archive', 'boolean']],
  brief_eval_weeks: [['week_start', 'string'], ['expected', 'string']],
};
// The evaluation dataset: the 12 recorded weeks and the planted problem each one should name.
const PLANTED = { '2026-10-12': 'anomaly.refunds', '2026-10-26': 'anomaly.tracking', '2026-11-02': 'anomaly.stalled.18273641007' };
const EVAL_WEEKS = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, 8, 7 + 7 * i)).toISOString().slice(0, 10));
const existing = await n8n.dataTables();
const ids = {};
for (const [name, cols] of Object.entries(TABLES)) {
  let t = existing.find(x => x.name === name);
  if (t && (reset || name === 'brief_recipients' || name === 'brief_eval_weeks')) { await n8n.deleteDataTable(t.id); t = null; }
  if (!t) t = await n8n.createDataTable(name, cols);
  ids[name] = t.id;
}
const recipients = JSON.parse(fs.readFileSync(path.join(root, 'data', 'recipients.json'), 'utf8'));
await n8n.insertRows(ids.brief_recipients, recipients);
await n8n.insertRows(ids.brief_eval_weeks, EVAL_WEEKS.map(w => ({ week_start: w, expected: PLANTED[w] ?? '' })));

const creds = await n8n.api('GET', '/credentials');
const smtp = creds.find(c => c.name === 'Mailpit SMTP (local)')
  ?? await n8n.api('POST', '/credentials', { name: 'Mailpit SMTP (local)', type: 'smtp', data: { user: '', password: '', host: process.env.SMTP_HOST || `${process.env.STACK || 'weekly-brief'}-mailpit`, port: 1025, secure: false, disableStartTls: true } });

const load = f => JSON.parse(fs.readFileSync(path.join(root, 'workflows', f), 'utf8'));
const wf = load('weekly-brief.json');
const alerts = load('error-alert.json');
const evaluation = load('weekly-brief-evaluation.json');
for (const node of wf.nodes) if (node.type === 'n8n-nodes-base.emailSend') node.credentials = { smtp: { id: smtp.id, name: smtp.name } };
for (const w of await n8n.api('GET', '/workflows')) {
  if (![wf.name, alerts.name, evaluation.name].includes(w.name)) continue;
  if (w.active) await n8n.api('POST', `/workflows/${w.id}/deactivate`, {}).catch(() => {});
  await n8n.api('POST', `/workflows/${w.id}/archive`, {}).catch(() => {});
  await n8n.api('DELETE', `/workflows/${w.id}`).catch(() => {});
}
// The evaluation trigger looks its dataset up by id only, so point it at this instance's table.
for (const node of evaluation.nodes) if (node.type === 'n8n-nodes-base.evaluationTrigger') node.parameters.dataTableId = { __rl: true, mode: 'id', value: ids.brief_eval_weeks };
const alertsWf = await n8n.api('POST', '/workflows', alerts);
const evalWf = await n8n.api('POST', '/workflows', evaluation);
wf.settings.errorWorkflow = alertsWf.id;
const created = await n8n.api('POST', '/workflows', wf);
await n8n.api('POST', `/workflows/${created.id}/activate`, { versionId: created.versionId });
await new Promise(r => setTimeout(r, 2000)); // webhooks register a moment after activation
console.log(JSON.stringify({ workflow: created.id, alerts: alertsWf.id, evaluation: evalWf.id, editor: `${n8n.base}/workflow/${created.id}`, tables: ids, recipients: recipients.length, reset }, null, 2));
