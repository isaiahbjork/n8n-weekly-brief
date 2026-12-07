// Generates workflows/weekly-brief.json from code. The logic that matters lives in src/*.js; each Code node
// gets the modules it needs inlined (one source for the workflow and the tests), plus a few lines of glue.
//   node scripts/build-workflow.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { BUSINESS } from '../src/config.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uuid = name => { const h = crypto.createHash('sha1').update('weekly-brief:' + name).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`; };

// ---------------------------------------------------------------- module inlining
const ORDER = ['config', 'time', 'format', 'facts', 'checker', 'audit', 'prompt', 'template', 'render'];
const DEPS = {};
const SRC = {};
for (const name of ORDER) {
  const code = fs.readFileSync(path.join(root, 'src', `${name}.js`), 'utf8');
  DEPS[name] = [...code.matchAll(/^import \{([^}]+)\} from '\.\/(\w+)\.js';$/gm)].map(m => ({ names: m[1].trim(), from: m[2] }));
  const exported = [...code.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map(m => m[1]);
  const body = code.replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  SRC[name] = `const __${name} = (() => {\n${DEPS[name].map(d => `const { ${d.names} } = __${d.from};`).join('\n')}\n${body}\nreturn { ${exported.join(', ')} };\n})();`;
}
function modules(...wanted) {
  const need = new Set();
  const visit = n => { if (need.has(n)) return; DEPS[n].forEach(d => visit(d.from)); need.add(n); };
  wanted.forEach(visit);
  return ORDER.filter(n => need.has(n)).map(n => `// ---- src/${n}.js (inlined by scripts/build-workflow.mjs)\n${SRC[n]}`).join('\n\n');
}
const codeNode = (mods, header, glue) => `${header.trim()}\n\n${mods.length ? modules(...mods) + '\n\n' : ''}// ---- this node\n${glue.trim()}`;

// ---------------------------------------------------------------- nodes
const nodes = [];
const connections = {};
const add = (name, type, typeVersion, position, parameters, extra = {}) => { nodes.push({ id: uuid(name), name, type, typeVersion, position, parameters, ...extra }); return name; };
const link = (from, to, fromOutput = 0, toInput = 0) => {
  connections[from] ??= { main: [] };
  while (connections[from].main.length <= fromOutput) connections[from].main.push([]);
  connections[from].main[fromOutput].push({ node: to, type: 'main', index: toInput });
};
const env = name => `$env.${name}`;
const BIZ_TZ = BUSINESS.timezone;
const dt = name => ({ __rl: true, mode: 'name', value: name });
const column = (id, type = 'string') => ({ id, displayName: id, required: false, defaultMatch: false, display: true, type, readOnly: false, removed: false });
const ifNode = (name, position, left, op = { type: 'boolean', operation: 'true', singleValue: true }) => add(name, 'n8n-nodes-base.if', 2.2, position, {
  conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }, conditions: [{ id: uuid(name + 'c'), leftValue: left, rightValue: '', operator: op }], combinator: 'and' },
  looseTypeValidation: true, options: {},
});

// 1 · when
add('Every hour', 'n8n-nodes-base.scheduleTrigger', 1.2, [0, 0], { rule: { interval: [{ field: 'cronExpression', expression: '0 * * * *' }] } });
add('Run for a given time', 'n8n-nodes-base.webhook', 2.1, [0, 200], { httpMethod: 'POST', path: 'weekly-brief/run', responseMode: 'lastNode', responseData: 'firstEntryJson', options: {} }, { webhookId: uuid('webhook') });
add('Clock', 'n8n-nodes-base.code', 2, [240, 100], { jsCode: codeNode(['time'], `// The time this run acts for, and the business week it reports on. The hourly schedule uses the real clock.
// "Run for a given time" re-runs a past hour (a missed Monday, a backfill, the recorded weeks) and needs the
// BRIEF_RUN_TOKEN header.`, `
const BUSINESS_TZ = $env.BUSINESS_TZ || '${BIZ_TZ}';
const j = $input.first().json;
let now, trigger;
if (j.body !== undefined || j.headers !== undefined) {
  const token = $env.BRIEF_RUN_TOKEN;
  if (!token || j.headers?.['x-brief-token'] !== token) throw new Error('Run for a given time: missing or wrong x-brief-token header');
  now = Date.parse(j.body?.now);
  if (!Number.isFinite(now)) throw new Error('Run for a given time: body.now must be an ISO timestamp, e.g. 2026-10-19T11:00:00Z');
  trigger = 'run for a given time';
} else {
  now = Date.parse(j.timestamp ?? new Date().toISOString());
  trigger = 'hourly schedule';
}
const weekStart = __time.lastCompleteWeekStart(now, BUSINESS_TZ);
return [{ json: { now: new Date(now).toISOString(), trigger, week_start: weekStart, previous_week_start: __time.addDays(weekStart, -7) } }];`) });
add('Recipients', 'n8n-nodes-base.dataTable', 1.1, [460, 100], { resource: 'row', operation: 'get', dataTableId: dt('brief_recipients'), returnAll: true }, { alwaysOutputData: true });
add('Delivered this week', 'n8n-nodes-base.dataTable', 1.1, [560, 0], {
  resource: 'row', operation: 'get', dataTableId: dt('brief_deliveries'),
  // this week and the one before: a reader east of the business can still be on the previous week
  matchType: 'anyCondition',
  filters: { conditions: [{ keyName: 'week_start', condition: 'eq', keyValue: "={{ $('Clock').first().json.week_start }}" }, { keyName: 'week_start', condition: 'eq', keyValue: "={{ $('Clock').first().json.previous_week_start }}" }] }, returnAll: true,
}, { alwaysOutputData: true, executeOnce: true });
add('Who is due now?', 'n8n-nodes-base.code', 2, [680, 100], { jsCode: codeNode(['time'], `// Each reader gets the brief at 07:00 Monday in their own timezone. The schedule fires every hour; a reader is
// due from 07:00 their Monday until the delivery log has them, so a missed hour catches up and nothing repeats.
// The week is the business's last complete week (Monday 00:00 to Monday 00:00, ${BIZ_TZ}).`, `
const BUSINESS_TZ = $env.BUSINESS_TZ || '${BIZ_TZ}';
const now = Date.parse($('Clock').first().json.now);
const recipients = $('Recipients').all().map(i => i.json).filter(r => r.email && r.timezone);
const delivered = $input.all().map(i => i.json).filter(d => d.email && d.week_start);
const all = __time.dueRecipients(now, recipients, { businessTz: BUSINESS_TZ, weekday: 1, hour: 7, delivered });
if (!all.length) return [{ json: { due: false, now: new Date(now).toISOString(), already_delivered: delivered.length } }];
// One week per run: if catch-ups put readers on different weeks, the earliest goes now and the rest next hour.
const weekStart = all.map(r => r.week_start).sort()[0];
const due = all.filter(r => r.week_start === weekStart);
const from = __time.addDays(weekStart, -28);               // the 4 weeks before, for the baseline
const weekEnd = __time.zonedToUtc(__time.parseDate(__time.addDays(weekStart, 7)), BUSINESS_TZ);
const fromUtc = __time.zonedToUtc(__time.parseDate(from), BUSINESS_TZ);
return [{ json: {
  due: true, now: new Date(now).toISOString(), week_start: weekStart, business_tz: BUSINESS_TZ,
  recipients: due.map(r => ({ name: r.name, role: r.role, email: r.email, timezone: r.timezone, local_time: r.local_time })),
  fetch: {
    from_date: from, to_date: __time.addDays(weekStart, 6), bank_from: __time.addDays(from, -56),
    updated_at_min: new Date(fromUtc).toISOString(), created_at_max: new Date(weekEnd - 1000).toISOString(),
    created_lte: Math.floor(weekEnd / 1000) - 1,
  },
} }];`) });
ifNode('Anyone due?', [900, 100], '={{ $json.due }}');
add('Nobody due this hour', 'n8n-nodes-base.noOp', 1, [1120, 280], {});
add('Already written?', 'n8n-nodes-base.dataTable', 1.1, [1120, 40], {
  resource: 'row', operation: 'get', dataTableId: dt('weekly_briefs'), matchType: 'allConditions',
  filters: { conditions: [{ keyName: 'week_start', condition: 'eq', keyValue: '={{ $json.week_start }}' }] }, limit: 1,
}, { alwaysOutputData: true });
ifNode('Written already?', [1340, 40], '={{ !!$json.week_start }}');
add('Use the archived brief', 'n8n-nodes-base.code', 2, [1560, -200], { jsCode: codeNode([], '// This week\'s brief was written at an earlier recipient\'s 07:00. Send the same one; do not ask Claude again.', `
const row = $input.first().json;
const due = $('Who is due now?').first().json;
return [{ json: { week_start: row.week_start, subject: row.subject, html: row.html, text: row.text, status: row.status, recipients: due.recipients, from_archive: true } }];`) });

// 2 · facts first
const H = (name, value) => ({ name, value });
const http = (name, position, p, extra = {}) => add(name, 'n8n-nodes-base.httpRequest', 4.2, position, p, { executeOnce: true, retryOnFail: true, maxTries: 3, waitBetweenTries: 2000, ...extra });
const due = `$('Who is due now?').first().json`;
// Shopify's page_info cursor cannot be combined with filters, and n8n re-sends the node's query parameters on
// every page, so the pages are walked with since_id instead (a filter, so it combines with the others).
http('Shopify orders', [1560, 40], {
  url: `={{ ${env('SHOPIFY_API_BASE')} }}/admin/api/2025-10/orders.json`,
  sendQuery: true, queryParameters: { parameters: [H('status', 'any'), H('limit', '250'), H('updated_at_min', `={{ ${due}.fetch.updated_at_min }}`), H('created_at_max', `={{ ${due}.fetch.created_at_max }}`), H('since_id', '0')] },
  sendHeaders: true, headerParameters: { parameters: [H('X-Shopify-Access-Token', `={{ ${env('SHOPIFY_ADMIN_TOKEN')} }}`)] },
  options: {
    pagination: { pagination: { paginationMode: 'updateAParameterInEachRequest', parameters: { parameters: [{ type: 'qs', name: 'since_id', value: '={{ $response.body.orders.at(-1)?.id }}' }] }, paginationCompleteWhen: 'other', completeExpression: '={{ $response.body.orders.length < 250 }}', limitPagesFetched: true, maxRequests: 40 } },
  },
});
http('Stripe subscriptions', [1780, 40], {
  url: `={{ ${env('STRIPE_API_BASE')} }}/v1/subscriptions`,
  sendQuery: true, queryParameters: { parameters: [H('status', 'all'), H('limit', '100'), H('created[lte]', `={{ ${due}.fetch.created_lte }}`)] },
  sendHeaders: true, headerParameters: { parameters: [H('Authorization', `=Bearer {{ ${env('STRIPE_SECRET_KEY')} }}`)] },
  options: { pagination: { pagination: { paginationMode: 'updateAParameterInEachRequest', parameters: { parameters: [{ type: 'qs', name: 'starting_after', value: '={{ $response.body.data.at(-1)?.id }}' }] }, paginationCompleteWhen: 'other', completeExpression: '={{ !$response.body.has_more }}', limitPagesFetched: true, maxRequests: 50 } } },
});
http('HubSpot deals', [2000, 40], {
  url: `={{ ${env('HUBSPOT_API_BASE')} }}/crm/v3/objects/deals`,
  sendQuery: true, queryParameters: { parameters: [H('limit', '100'), H('properties', 'dealname,amount,dealstage,pipeline,closedate'), H('propertiesWithHistory', 'dealstage')] },
  sendHeaders: true, headerParameters: { parameters: [H('Authorization', `=Bearer {{ ${env('HUBSPOT_TOKEN')} }}`)] },
  options: { pagination: { pagination: { paginationMode: 'updateAParameterInEachRequest', parameters: { parameters: [{ type: 'qs', name: 'after', value: '={{ $response.body.paging?.next?.after }}' }] }, paginationCompleteWhen: 'other', completeExpression: '={{ !$response.body.paging?.next }}', limitPagesFetched: true, maxRequests: 50 } } },
});
http('GA4 sessions', [2220, 40], {
  method: 'POST', url: `={{ ${env('GA4_API_BASE')} }}/v1beta/properties/{{ ${env('GA4_PROPERTY_ID')} }}:runReport`,
  sendHeaders: true, headerParameters: { parameters: [H('Authorization', `=Bearer {{ ${env('GA4_ACCESS_TOKEN')} }}`)] },
  sendBody: true, specifyBody: 'json',
  jsonBody: `={{ JSON.stringify({ dateRanges: [{ startDate: ${due}.fetch.from_date, endDate: ${due}.fetch.to_date }], dimensions: [{ name: 'date' }, { name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'sessions' }], limit: 10000 }) }}`,
  options: {},
});
http('Bank statement', [2440, 40], {
  url: `={{ ${env('BANK_CSV_URL')} }}`,
  sendQuery: true, queryParameters: { parameters: [H('from', `={{ ${due}.fetch.bank_from }}`), H('to', `={{ ${due}.fetch.to_date }}`)] },
  options: { response: { response: { responseFormat: 'text', outputPropertyName: 'csv' } } },
});
add('Build facts', 'n8n-nodes-base.code', 2, [2660, 40], { jsCode: codeNode(['facts'], `// Facts first: revenue, orders, AOV, refunds, MRR, churn, pipeline, stalled deals, sessions and cash, each
// against the 4 weeks before, plus the anomaly flags. Every fact keeps the request and formula that made it.`, `
const due = $('Who is due now?').first().json;
const pages = name => $(name).all().map(i => i.json);
const f = due.fetch;
// The HTTP nodes stop at a page cap. A cap reached with more to fetch would undercount, so fail loudly instead.
const [shop, stripe, hub] = ['Shopify orders', 'Stripe subscriptions', 'HubSpot deals'].map(pages);
if (shop.length >= 40 && (shop.at(-1).orders ?? []).length === 250) throw new Error('Shopify orders: page cap reached with more to fetch; raise maxRequests');
if (stripe.at(-1)?.has_more) throw new Error('Stripe subscriptions: page cap reached with more to fetch; raise maxRequests');
if (hub.at(-1)?.paging?.next) throw new Error('HubSpot deals: page cap reached with more to fetch; raise maxRequests');
const table = __facts.buildFacts({
  weekStart: due.week_start, tz: due.business_tz,
  orders: pages('Shopify orders').flatMap(p => p.orders ?? []),
  subscriptions: pages('Stripe subscriptions').flatMap(p => p.data ?? []),
  deals: pages('HubSpot deals').flatMap(p => p.results ?? []),
  ga4: pages('GA4 sessions')[0],
  bankCsv: pages('Bank statement')[0].csv,
  requests: {
    shopify: \`GET /admin/api/2025-10/orders.json?status=any&updated_at_min=\${f.updated_at_min}&created_at_max=\${f.created_at_max}&since_id=…\`,
    stripe: \`GET /v1/subscriptions?status=all&created[lte]=\${f.created_lte}\`,
    hubspot: 'GET /crm/v3/objects/deals?propertiesWithHistory=dealstage',
    ga4: \`POST runReport dateRanges \${f.from_date}..\${f.to_date}, dimensions date + sessionDefaultChannelGroup, metric sessions\`,
    bank: \`GET bank statement CSV \${f.bank_from}..\${f.to_date}\`,
  },
});
return [{ json: { ...table, recipients: due.recipients, attempt: 0, attempts: [] } }];`) });

// 3 · Claude writes with references; the checker decides
add('Prompt', 'n8n-nodes-base.code', 2, [2880, 40], { jsCode: codeNode(['prompt'], `// The request to Claude: facts as data, a JSON schema for the answer, and on a retry, what the checker rejected.`, `
const s = $input.first().json;
const model = $env.ANTHROPIC_MODEL || __prompt.MODEL;
const retry = s.last_check && !s.last_check.ok ? { draft: s.last_draft, violations: s.last_check.text } : null;
return [{ json: { ...s, attempt: s.attempt + 1, model, request: __prompt.buildRequest(s, { retry, model }) } }];`) });
http('Claude writes the brief', [3100, 40], {
  method: 'POST', url: `={{ ${env('ANTHROPIC_BASE_URL')} }}/v1/messages`,
  sendHeaders: true, headerParameters: { parameters: [H('x-api-key', `={{ ${env('ANTHROPIC_API_KEY')} }}`), H('anthropic-version', '2023-06-01')] },
  sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json.request) }}',
  options: { timeout: 240000 },
}, { executeOnce: false, maxTries: 3, waitBetweenTries: 5000, onError: 'continueErrorOutput' });
add('Check numbers', 'n8n-nodes-base.code', 2, [3320, 40], { jsCode: codeNode(['checker', 'prompt'], `// The number checker: any number typed outside a {fact.id} citation, an unknown fact, a direction word that
// contradicts a change, or a flagged anomaly left out or uncited rejects the draft.`, `
const s = $('Prompt').first(0, $runIndex).json;
const res = $input.first().json;
const usage = res.usage ?? {};
const cost = __prompt.costUsd(s.model, usage);
let draft = null, check;
try {
  draft = __prompt.parseResponse(res);
  check = __checker.checkDraft(draft, s);
} catch (e) {
  check = { ok: false, violations: [{ kind: 'bad_response', where: 'response', found: '', detail: e.message }], cited: [] };
}
check.text = __checker.describeViolations(check.violations);
const attempts = [...s.attempts, { attempt: s.attempt, ok: check.ok, violations: check.violations, model: res.model ?? s.model, input_tokens: usage.input_tokens ?? 0, output_tokens: usage.output_tokens ?? 0, cost_usd: cost, draft }];
const { request, ...rest } = s;
return [{ json: { ...rest, last_draft: draft, last_check: check, attempts } }];`) });
ifNode('Passed?', [3540, 40], '={{ $json.last_check.ok }}');
ifNode('Try again?', [3760, 220], '={{ $json.attempt < 2 }}');
add('Plain template', 'n8n-nodes-base.code', 2, [3980, 220], { jsCode: codeNode(['template', 'checker'], `// Two rejected drafts (or the API is down): the plain template, which cites facts only. It goes through the
// same checker; if even that fails, the brief is the headline and the numbers in the tiles.`, `
const base = $('Build facts').first().json;
const j = $input.first().json;
const attempts = j.attempts ?? [];
const apiError = j.error ? (j.error.message ?? String(j.error)) : null;
let draft = __template.plainDraft(base);
const check = __checker.checkDraft(draft, base);
if (!check.ok) draft = { subject: 'Weekly brief: week of {week.start}', headline: 'This week\\'s numbers are below; the written summary could not be checked.', watch: [], sections: [] };
return [{ json: { ...base, attempts, api_error: apiError, last_draft: draft, template: true, template_check: check.violations } }];`) });
add('Render', 'n8n-nodes-base.code', 2, [4200, 40], { jsCode: codeNode(['render'], `// Every number in the email is written here from the facts table and links to a footnote with its query.`, `
const s = $input.first().json;
const status = s.template ? (s.api_error ? 'api_down' : 'plain_template') : s.attempts.length > 1 ? 'claude_after_retry' : 'claude';
const model = s.attempts.at(-1)?.model ?? null;
const out = __render.renderBrief(s.last_draft, s, { status, model: s.template ? null : model });
const sum = k => s.attempts.reduce((a, x) => a + (x[k] ?? 0), 0);
return [{ json: {
  week_start: s.week.start, status, model, attempts: s.attempts.length,
  rejected: JSON.stringify(s.attempts.filter(a => !a.ok).map(a => ({ attempt: a.attempt, violations: a.violations }))),
  drafts: JSON.stringify(s.attempts.map(a => ({ attempt: a.attempt, ok: a.ok, draft: a.draft }))),
  subject: out.subject, html: out.html, text: out.text, slack: out.slack,
  facts: JSON.stringify(s.facts), anomalies: JSON.stringify(s.anomalies), footnotes: out.footnotes.length,
  input_tokens: sum('input_tokens'), output_tokens: sum('output_tokens'), cost_usd: Math.round(sum('cost_usd') * 1e6) / 1e6,
  generated_at: new Date().toISOString(), recipients: s.recipients, api_error: s.api_error ?? null,
} }];`) });

// 4 · deliver and keep a record
const ARCHIVE_COLS = [['week_start'], ['status'], ['model'], ['attempts', 'number'], ['rejected'], ['drafts'], ['subject'], ['html'], ['text'], ['slack'], ['facts'], ['anomalies'], ['input_tokens', 'number'], ['output_tokens', 'number'], ['cost_usd', 'number'], ['generated_at'], ['api_error']];
add('Archive', 'n8n-nodes-base.dataTable', 1.1, [4420, -140], {
  resource: 'row', operation: 'insert', dataTableId: dt('weekly_briefs'),
  columns: { mappingMode: 'defineBelow', value: Object.fromEntries(ARCHIVE_COLS.map(([c]) => [c, `={{ $json.${c} }}`])), matchingColumns: [], schema: ARCHIVE_COLS.map(([c, t]) => column(c, t)), attemptToConvertTypes: false, convertFieldsToString: false },
  options: {},
});
http('Post to Slack', [4420, 40], {
  method: 'POST', url: `={{ ${env('SLACK_WEBHOOK_URL')} }}`,
  sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify({ text: $json.slack }) }}',
  options: {},
}, { executeOnce: false });
add('One email per recipient', 'n8n-nodes-base.code', 2, [4420, 260], { jsCode: codeNode([], '// One item per recipient due this hour, with their name and local send time under the date line.', `
const b = $input.first().json;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const when = local => { const [, m, d] = local.slice(0, 10).split('-').map(Number); return \`\${MONTHS[m - 1]} \${d}\`; };
return b.recipients.map(r => ({ json: {
  week_start: b.week_start, to: \`\${r.name} <\${r.email}>\`, email: r.email, name: r.name, timezone: r.timezone, local_time: r.local_time,
  subject: b.subject, text: b.text, from_archive: !!b.from_archive,
  html: b.html.replace('<!--RECIPIENT-->', \` · for \${r.name}, Monday \${when(r.local_time)}, \${r.local_time.slice(11)} \${r.timezone.split('/').pop().replace(/_/g, ' ')} time\`),
} }));`) });
ifNode('Sent as the template?', [1440, 1000], "={{ $json.status === 'plain_template' || $json.status === 'api_down' }}");
http('Alert: template sent', [1440, 1160], {
  method: 'POST', url: `={{ ${env('SLACK_WEBHOOK_URL')} }}`,
  sendBody: true, specifyBody: 'json',
  jsonBody: "={{ JSON.stringify({ text: `*Weekly brief for the week of ${$json.week_start} went out as the plain template*: ${$json.status === 'api_down' ? 'the Claude API could not be reached (' + $json.api_error + ')' : 'both drafts failed the number check'}.` }) }}",
  options: {},
}, { executeOnce: false });
add('Report failed sends', 'n8n-nodes-base.code', 2, [1960, 1160], { jsCode: codeNode([], '// Readers whose email failed are not in the delivery log, so the next hourly run retries them. Say so in Slack.', `
const failed = $input.all().map(i => \`\${i.json.email ?? '?'}: \${i.json.error?.message ?? i.json.error ?? 'send failed'}\`);
return [{ json: { text: \`*Weekly brief: \${failed.length} email(s) failed* and will be retried next hour.\\n\${failed.join('\\n')}\` } }];`) });
http('Alert: failed sends', [2160, 1160], {
  method: 'POST', url: `={{ ${env('SLACK_WEBHOOK_URL')} }}`,
  sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify({ text: $json.text }) }}', options: {},
}, { executeOnce: false });
add('Send the brief', 'n8n-nodes-base.emailSend', 2.1, [4640, 260], {
  fromEmail: `={{ $env.BRIEF_FROM || ${JSON.stringify(BUSINESS.sender)} }}`, toEmail: '={{ $json.to }}', subject: '={{ $json.subject }}',
  emailFormat: 'both', text: '={{ $json.text }}', html: '={{ $json.html }}', options: { appendAttribution: false },
}, { retryOnFail: true, maxTries: 3, waitBetweenTries: 3000, onError: 'continueErrorOutput' });
const LOG_COLS = [['week_start'], ['email'], ['timezone'], ['local_time'], ['sent_at'], ['from_archive', 'boolean']];
add('Delivery log', 'n8n-nodes-base.dataTable', 1.1, [4860, 260], {
  resource: 'row', operation: 'insert', dataTableId: dt('brief_deliveries'),
  columns: { mappingMode: 'defineBelow', value: { week_start: "={{ $('One email per recipient').item.json.week_start }}", email: "={{ $('One email per recipient').item.json.email }}", timezone: "={{ $('One email per recipient').item.json.timezone }}", local_time: "={{ $('One email per recipient').item.json.local_time }}", sent_at: '={{ $now.toISO() }}', from_archive: "={{ $('One email per recipient').item.json.from_archive }}" }, matchingColumns: [], schema: LOG_COLS.map(([c, t]) => column(c, t)), attemptToConvertTypes: false, convertFieldsToString: false },
  options: {},
});

// ---------------------------------------------------------------- wiring
link('Every hour', 'Clock'); link('Run for a given time', 'Clock');
link('Clock', 'Recipients'); link('Recipients', 'Delivered this week'); link('Delivered this week', 'Who is due now?'); link('Who is due now?', 'Anyone due?');
link('Anyone due?', 'Already written?', 0); link('Anyone due?', 'Nobody due this hour', 1);
link('Already written?', 'Written already?');
link('Written already?', 'Use the archived brief', 0); link('Written already?', 'Shopify orders', 1);
link('Use the archived brief', 'One email per recipient');
link('Shopify orders', 'Stripe subscriptions'); link('Stripe subscriptions', 'HubSpot deals'); link('HubSpot deals', 'GA4 sessions');
link('GA4 sessions', 'Bank statement'); link('Bank statement', 'Build facts');
link('Build facts', 'Prompt'); link('Prompt', 'Claude writes the brief');
link('Claude writes the brief', 'Check numbers', 0); link('Claude writes the brief', 'Plain template', 1);
link('Check numbers', 'Passed?');
link('Passed?', 'Render', 0); link('Passed?', 'Try again?', 1);
link('Try again?', 'Prompt', 0); link('Try again?', 'Plain template', 1);
link('Plain template', 'Render');
link('Render', 'Archive'); link('Render', 'Post to Slack'); link('Render', 'One email per recipient'); link('Render', 'Sent as the template?');
link('Sent as the template?', 'Alert: template sent', 0);
link('One email per recipient', 'Send the brief'); link('Send the brief', 'Delivery log', 0); link('Send the brief', 'Report failed sends', 1); link('Report failed sends', 'Alert: failed sends');

// ---------------------------------------------------------------- layout (three rows and a delivery column)
const POS = {
  'Every hour': [0, -80], 'Run for a given time': [0, 100], Clock: [200, 0], Recipients: [380, 0], 'Delivered this week': [560, 0], 'Who is due now?': [740, 0],
  'Anyone due?': [920, 0], 'Nobody due this hour': [1100, 160], 'Already written?': [1100, -20], 'Written already?': [1280, -20],
  'Use the archived brief': [1760, -20],
  'Shopify orders': [220, 420], 'Stripe subscriptions': [420, 420], 'HubSpot deals': [620, 420], 'GA4 sessions': [820, 420], 'Bank statement': [1020, 420], 'Build facts': [1240, 420],
  Prompt: [220, 820], 'Claude writes the brief': [420, 820], 'Check numbers': [620, 820], 'Passed?': [820, 820], 'Try again?': [1020, 980], 'Plain template': [1240, 980], Render: [1440, 820],
  Archive: [1760, 640], 'Post to Slack': [1760, 820], 'One email per recipient': [1760, 1000], 'Send the brief': [1960, 1000], 'Delivery log': [2160, 940],
  'Sent as the template?': [1440, 1000], 'Alert: template sent': [1440, 1160], 'Report failed sends': [2160, 1080], 'Alert: failed sends': [2160, 1220],
};
for (const n of nodes) if (POS[n.name]) n.position = POS[n.name];

// ---------------------------------------------------------------- sticky notes
const note = (name, position, width, height, content, color = 7) => add(name, 'n8n-nodes-base.stickyNote', 1, position, { content, width, height, color });
note('1 · When', [-80, -220], 1500, 500, '## 1 · Who is due this hour?\nThe schedule fires hourly. Each reader gets the brief at **07:00 Monday in their own timezone**, across DST changes. It is written once a week, at the first reader\'s 07:00; later readers get the archived copy.');
note('2 · Facts', [140, 300], 1280, 300, '## 2 · Facts first\nThe week and the 4 weeks before from Shopify, Stripe, HubSpot, GA4 and the bank CSV. **Build facts** computes every number in code (id, unit, source, query) and flags anomalies.');
note('3 · Write', [140, 660], 1420, 680, '## 3 · Claude cites, code checks\nClaude writes `{fact.id}` where a number goes and never types one. **Check numbers** rejects typed numbers, unknown facts, wrong-way changes and missed anomalies. One retry, then the plain template.', 4);
note('4 · Deliver', [1620, -220], 720, 1560, '## 4 · Deliver and archive\nThe HTML email with a footnote for every number (SMTP), a Slack-shaped post, the archive row, and a delivery log line per reader.');

const workflow = {
  name: 'Hearthwood · Weekly brief',
  nodes, connections,
  settings: { executionOrder: 'v1', saveManualExecutions: true, saveDataSuccessExecution: 'all', saveDataErrorExecution: 'all', saveExecutionProgress: true, timezone: 'UTC' },
  pinData: {},
  meta: { templateCredsSetupCompleted: true },
};

// ---------------------------------------------------------------- the error workflow (set as the main one's)
const errorWorkflow = {
  name: 'Hearthwood · Weekly brief alerts',
  nodes: [
    { id: uuid('err-trigger'), name: 'When the brief fails', type: 'n8n-nodes-base.errorTrigger', typeVersion: 1, position: [0, 0], parameters: {} },
    { id: uuid('err-describe'), name: 'Describe the failure', type: 'n8n-nodes-base.code', typeVersion: 2, position: [220, 0], parameters: { jsCode: `const e = $input.first().json;
const node = e.execution?.lastNodeExecuted ?? 'unknown node';
const message = e.execution?.error?.message ?? 'no message';
return [{ json: { text: \`*Weekly brief failed* at "\${node}": \${message}\\nExecution \${e.execution?.id ?? '?'}: \${e.execution?.url ?? ''}\\nReaders not yet in the delivery log are retried at the next hourly run.\` } }];` } },
    { id: uuid('err-slack'), name: 'Alert in Slack', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [440, 0], retryOnFail: true, maxTries: 3, waitBetweenTries: 3000,
      parameters: { method: 'POST', url: `={{ ${env('SLACK_WEBHOOK_URL')} }}`, sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify({ text: $json.text }) }}', options: {} } },
  ],
  connections: { 'When the brief fails': { main: [[{ node: 'Describe the failure', type: 'main', index: 0 }]] }, 'Describe the failure': { main: [[{ node: 'Alert in Slack', type: 'main', index: 0 }]] } },
  settings: { executionOrder: 'v1' }, pinData: {},
};

// ---------------------------------------------------------------- the evaluation workflow (n8n Evaluations)
const evalNodes = [
  { id: uuid('ev-trigger'), name: 'When fetching a dataset row', type: 'n8n-nodes-base.evaluationTrigger', typeVersion: 4.7, position: [0, 0], parameters: { source: 'dataTable', dataTableId: dt('brief_eval_weeks') } },
  { id: uuid('ev-archive'), name: 'Archived brief', type: 'n8n-nodes-base.dataTable', typeVersion: 1.1, position: [220, 0], parameters: { resource: 'row', operation: 'get', dataTableId: dt('weekly_briefs'), matchType: 'allConditions', filters: { conditions: [{ keyName: 'week_start', condition: 'eq', keyValue: '={{ $json.week_start }}' }] }, limit: 1 } },
  { id: uuid('ev-score'), name: 'Score the brief', type: 'n8n-nodes-base.code', typeVersion: 2, position: [440, 0], parameters: { jsCode: codeNode(['audit'], `// Scores one archived brief: was the planted problem named, was every flagged anomaly covered, did any number
// in the sent text escape the facts table, did the first draft pass, what did it cost.`, `
const row = $('When fetching a dataset row').first().json;
const b = $input.first().json;
const drafts = JSON.parse(b.drafts), facts = JSON.parse(b.facts), anomalies = JSON.parse(b.anomalies);
const final = drafts.at(-1).draft;
const watched = new Set((final.watch ?? []).map(w => w.anomaly_id));
return [{ json: {
  planted_named: !row.expected || watched.has(row.expected) ? 1 : 0,
  anomalies_covered: anomalies.length ? anomalies.filter(a => watched.has(a.id)).length / anomalies.length : 1,
  untraced_numbers: __audit.untracedNumbers(b.text, facts).length,
  first_draft_passed: drafts[0].ok ? 1 : 0,
  cost_usd: b.cost_usd,
} }];`) } },
  { id: uuid('ev-metrics'), name: 'Set metrics', type: 'n8n-nodes-base.evaluation', typeVersion: 4.7, position: [660, 0], parameters: {
    operation: 'setMetrics', metric: 'customMetrics',
    metrics: { assignments: ['planted_named', 'anomalies_covered', 'untraced_numbers', 'first_draft_passed', 'cost_usd'].map(n => ({ id: uuid('m-' + n), name: n, value: `={{ $json.${n} }}`, type: 'number' })) },
  } },
];
const evaluation = {
  name: 'Hearthwood · Weekly brief evaluation',
  nodes: evalNodes,
  connections: Object.fromEntries(evalNodes.slice(0, -1).map((n, i) => [n.name, { main: [[{ node: evalNodes[i + 1].name, type: 'main', index: 0 }]] }])),
  settings: { executionOrder: 'v1' }, pinData: {},
};

const outDir = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : path.join(root, 'workflows');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'weekly-brief.json'), JSON.stringify(workflow, null, 2) + '\n');
fs.writeFileSync(path.join(outDir, 'error-alert.json'), JSON.stringify(errorWorkflow, null, 2) + '\n');
fs.writeFileSync(path.join(outDir, 'weekly-brief-evaluation.json'), JSON.stringify(evaluation, null, 2) + '\n');
console.log(`${path.relative(root, outDir) || '.'}/: weekly-brief.json (${nodes.filter(n => n.type !== 'n8n-nodes-base.stickyNote').length} nodes, ${nodes.filter(n => n.type === 'n8n-nodes-base.stickyNote').length} notes), error-alert.json, weekly-brief-evaluation.json`);
