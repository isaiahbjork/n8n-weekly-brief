// End to end without n8n: the stand-ins over real HTTP, fetched with the same URLs and pagination the workflow
// uses, then facts, the Claude request (answered by the test writer), the checker with one retry, and the email.
// The same path runs inside n8n in CI (test/n8n.e2e.sh).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../standins/server.mjs';
import { buildFacts } from '../src/facts.js';
import { buildRequest, parseResponse } from '../src/prompt.js';
import { checkDraft, describeViolations } from '../src/checker.js';
import { plainDraft } from '../src/template.js';
import { renderBrief } from '../src/render.js';
import { WEEKS, PLANTED, TZ } from './helpers.js';
import { addDays, zonedToUtc, parseDate } from '../src/time.js';

let server, base;
before(async () => { server = await startServer({ port: 0 }); base = `http://localhost:${server.address().port}`; });
after(() => server.close());

const getJson = async url => { const r = await fetch(url); assert.equal(r.status, 200, url); return { body: await r.json(), link: r.headers.get('link') }; };

async function fetchSources(weekStart) {
  const from = addDays(weekStart, -28);
  const end = zonedToUtc(parseDate(addDays(weekStart, 7)), TZ);
  const orders = [];
  // As the workflow does it: the same filters on every page, walked with since_id.
  for (let sinceId = 0; ;) {
    const { body } = await getJson(`${base}/shopify/admin/api/2025-10/orders.json?status=any&limit=250&updated_at_min=${new Date(zonedToUtc(parseDate(from), TZ)).toISOString()}&created_at_max=${new Date(end - 1000).toISOString()}&since_id=${sinceId}`);
    orders.push(...body.orders);
    if (body.orders.length < 250) break;
    sinceId = body.orders.at(-1).id;
  }
  const subscriptions = [];
  for (let after = ''; ;) {
    const { body } = await getJson(`${base}/stripe/v1/subscriptions?status=all&limit=100&created[lte]=${Math.floor(end / 1000) - 1}${after ? `&starting_after=${after}` : ''}`);
    subscriptions.push(...body.data);
    if (!body.has_more) break;
    after = body.data.at(-1).id;
  }
  const deals = (await getJson(`${base}/hubspot/crm/v3/objects/deals?limit=100&propertiesWithHistory=dealstage`)).body.results;
  const ga4 = await (await fetch(`${base}/ga4/v1beta/properties/412093551:runReport`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dateRanges: [{ startDate: from, endDate: addDays(weekStart, 6) }] }) })).json();
  const bankCsv = await (await fetch(`${base}/bank/statement.csv?from=${addDays(from, -56)}&to=${addDays(weekStart, 6)}`)).text();
  return { orders, subscriptions, deals, ga4, bankCsv };
}

const claude = async body => parseResponse(await (await fetch(`${base}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json());

test('12 Mondays: facts, a rejected first draft where anomalies are flagged, a clean retry, the email', async () => {
  for (const w of WEEKS) {
    const table = buildFacts({ weekStart: w, tz: TZ, ...(await fetchSources(w)) });
    let draft = await claude(buildRequest(table));
    let check = checkDraft(draft, table);
    if (table.anomalies.length) {
      assert.equal(check.ok, false, `${w}: the test writer types a number on the first attempt in anomaly weeks`);
      draft = await claude(buildRequest(table, { retry: { draft, violations: describeViolations(check.violations) } }));
      check = checkDraft(draft, table);
    }
    assert.ok(check.ok, `${w}: ${describeViolations(check.violations)}`);
    if (PLANTED[w]) assert.ok(draft.watch.some(x => x.anomaly_id === PLANTED[w]), `${w}: ${table.anomalies.map(a => a.id)} / ${draft.watch.map(x => x.anomaly_id)}`);
    const out = renderBrief(draft, table, { status: 'claude' });
    assert.ok(out.html.length > 5000 && out.footnotes.length > 10);
  }
});

test('the Shopify stand-in refuses a page_info cursor sent with filters, as Shopify does', async () => {
  const first = await fetch(`${base}/shopify/admin/api/2025-10/orders.json?limit=250`);
  const next = first.headers.get('link').match(/<([^>]+)>/)[1];
  assert.equal((await fetch(next)).status, 200);
  assert.equal((await fetch(next + '&status=any')).status, 400);
});

test('the Slack-shaped stand-in records posts and serves the channel page', async () => {
  await fetch(`${base}/slack/services/T/B/x`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: '*Weekly brief*' }) });
  const page = await (await fetch(`${base}/slack`)).text();
  assert.match(page, /<b>Weekly brief<\/b>/);
});

test('the plain template is a valid fallback for a week with every anomaly kind present', async () => {
  const table = buildFacts({ weekStart: '2026-11-02', tz: TZ, ...(await fetchSources('2026-11-02')) });
  assert.ok(checkDraft(plainDraft(table), table).ok);
});
