// Local stand-ins for the services the brief reads from and posts to. Same request and response shapes as the
// real APIs, so going live means changing base URLs and credentials, not the workflow's logic.
//
//   Shopify Admin REST   GET  /shopify/admin/api/2025-10/orders.json   (updated_at_min, limit, page_info; Link header)
//   Stripe               GET  /stripe/v1/subscriptions                 (status=all, limit, starting_after; has_more)
//   HubSpot CRM v3       GET  /hubspot/crm/v3/objects/deals            (properties, propertiesWithHistory, limit, after)
//   GA4 Data API         POST /ga4/v1beta/properties/:id:runReport      (dateRanges, dimensions, metrics)
//   Bank CSV export      GET  /bank/statement.csv                      (from, to)
//   Slack incoming hook  POST /slack/services/:a/:b/:c                 (renders a channel page at /slack)
//   Claude test double   POST /v1/messages                             (only when no API key is set; see below)
//
// node standins/server.mjs  [--port 47710]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeBriefWithRules } from './test-writer.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function createStandins({ dataDir = path.join(root, 'data') } = {}) {
  const read = f => fs.readFileSync(path.join(dataDir, f), 'utf8');
  const orders = JSON.parse(read('shopify-orders.json')).orders;
  const subs = JSON.parse(read('stripe-subscriptions.json')).data;
  const deals = JSON.parse(read('hubspot-deals.json')).results;
  const ga = JSON.parse(read('ga4-sessions.json'));
  const bankCsv = read('bank-statement.csv');
  const slack = [];
  const cursors = new Map(); // page_info -> the filtered list it pages through

  const lastChange = o => Math.max(Date.parse(o.updated_at), ...o.refunds.map(r => Date.parse(r.created_at)));

  return {
    slack,
    shopifyOrders(q) {
      // Like Shopify: a page_info cursor may only travel with limit and fields.
      if (q.get('page_info') && [...q.keys()].some(k => !['page_info', 'limit', 'fields'].includes(k))) {
        throw Object.assign(new Error('page_info cannot be combined with other filters'), { status: 400 });
      }
      const min = q.get('updated_at_min') ? Date.parse(q.get('updated_at_min')) : -Infinity;
      const max = q.get('updated_at_max') ? Date.parse(q.get('updated_at_max')) : Infinity;
      const createdMax = q.get('created_at_max') ? Date.parse(q.get('created_at_max')) : Infinity;
      const sinceId = Number(q.get('since_id') ?? 0);
      const limit = Math.min(Number(q.get('limit') ?? 50), 250);
      let all = cursors.get(q.get('page_info'));
      if (!all) all = orders.filter(o => { const t = lastChange(o); return t >= min && t <= max && Date.parse(o.created_at) <= createdMax && o.id > sinceId; }).sort((a, b) => a.id - b.id);
      const offset = q.get('page_info') ? Number(q.get('page_info').split('.')[1]) : 0;
      const page = all.slice(offset, offset + limit);
      let next = null;
      if (offset + limit < all.length) { next = `c${cursors.size}.${offset + limit}`; cursors.set(next, all); }
      return { body: { orders: page }, next };
    },
    stripeSubscriptions(q) {
      const limit = Math.min(Number(q.get('limit') ?? 10), 100);
      const after = q.get('starting_after');
      const lte = q.get('created[lte]') ? Number(q.get('created[lte]')) : Infinity;
      const list = subs.filter(s => s.created <= lte);
      const start = after ? list.findIndex(s => s.id === after) + 1 : 0;
      const data = list.slice(start, start + limit);
      return { object: 'list', url: '/v1/subscriptions', has_more: start + limit < list.length, data };
    },
    hubspotDeals(q) {
      const limit = Math.min(Number(q.get('limit') ?? 10), 100);
      const start = Number(q.get('after') ?? 0);
      const results = deals.slice(start, start + limit);
      const next = start + limit < deals.length ? { paging: { next: { after: String(start + limit) } } } : {};
      return { results, ...next };
    },
    ga4RunReport(body) {
      const [range] = body.dateRanges ?? [];
      if (!range) throw Object.assign(new Error('dateRanges is required'), { status: 400 });
      const from = range.startDate.replace(/-/g, ''), to = range.endDate.replace(/-/g, '');
      const rows = ga.rows.filter(r => r.date >= from && r.date <= to)
        .map(r => ({ dimensionValues: [{ value: r.date }, { value: r.channel }], metricValues: [{ value: String(r.sessions) }] }));
      return {
        dimensionHeaders: [{ name: 'date' }, { name: 'sessionDefaultChannelGroup' }],
        metricHeaders: [{ name: 'sessions', type: 'TYPE_INTEGER' }],
        rows, rowCount: rows.length, metadata: { currencyCode: 'USD', timeZone: 'America/New_York' }, kind: 'analyticsData#runReport',
      };
    },
    bankStatement(q) {
      const from = q.get('from') ?? '0000-00-00', to = q.get('to') ?? '9999-99-99';
      const [header, ...lines] = bankCsv.trim().split('\n');
      return [header, ...lines.filter(l => l.slice(0, 10) >= from && l.slice(0, 10) <= to)].join('\n') + '\n';
    },
  };
}

const page = posts => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>#weekly-brief</title><style>
body{margin:0;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#fff;color:#1d1c1d}
header{padding:14px 20px;border-bottom:1px solid #e8e8e8;font-weight:700}
.post{display:flex;gap:10px;padding:12px 20px}.av{width:36px;height:36px;border-radius:6px;background:#3a2a20;color:#fff;display:grid;place-items:center;font-weight:700}
.meta b{margin-right:6px}.meta span{color:#616061;font-size:12px}.txt{white-space:pre-wrap}.txt a{color:#1264a3}
</style><header># weekly-brief <span style="font-weight:400;color:#616061">Slack-shaped stand-in</span></header>
${posts.map(p => `<div class="post"><div class="av">HW</div><div><div class="meta"><b>Weekly Brief</b><span>${p.at}</span></div>
<div class="txt">${String(p.text).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/&lt;(https?:[^|]+)\|([^&]+)&gt;/g, '<a href="$1">$2</a>').replace(/\*([^*\n]+)\*/g, '<b>$1</b>')}</div></div></div>`).join('')}`;

export function startServer({ port = 47710 } = {}) {
  const s = createStandins();
  const json = (res, code, body, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw && /json/.test(req.headers['content-type'] ?? '') ? JSON.parse(raw) : raw;
    try {
      if (req.method === 'GET' && url.pathname === '/shopify/admin/api/2025-10/orders.json') {
        const { body: b, next } = s.shopifyOrders(url.searchParams);
        const headers = {};
        if (next) {
          const n = new URL(req.url, `http://${req.headers.host}`);
          for (const k of [...n.searchParams.keys()]) if (k !== 'limit') n.searchParams.delete(k);
          n.searchParams.set('page_info', next);
          headers.link = `<${n.href}>; rel="next"`;
        }
        return json(res, 200, b, headers);
      }
      if (req.method === 'GET' && url.pathname === '/stripe/v1/subscriptions') return json(res, 200, s.stripeSubscriptions(url.searchParams));
      if (req.method === 'GET' && url.pathname === '/hubspot/crm/v3/objects/deals') return json(res, 200, s.hubspotDeals(url.searchParams));
      if (req.method === 'POST' && /^\/ga4\/v1beta\/properties\/\d+:runReport$/.test(url.pathname)) return json(res, 200, s.ga4RunReport(body));
      if (req.method === 'GET' && url.pathname === '/bank/statement.csv') { res.writeHead(200, { 'content-type': 'text/csv' }); return res.end(s.bankStatement(url.searchParams)); }
      if (req.method === 'POST' && url.pathname.startsWith('/slack/services/')) { s.slack.unshift({ at: new Date().toISOString(), text: body.text ?? '' }); res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
      if (req.method === 'GET' && url.pathname === '/slack') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(page(s.slack)); }
      if (req.method === 'GET' && url.pathname === '/slack.json') return json(res, 200, s.slack);
      // The Claude test double: deterministic, rules-based, same request and response shape as the Messages API.
      // up.sh points n8n here only when ANTHROPIC_API_KEY is empty; recorded runs never use it.
      if (req.method === 'POST' && url.pathname === '/v1/messages') return json(res, 200, writeBriefWithRules(body));
      if (url.pathname === '/health') return json(res, 200, { ok: true });
      json(res, 404, { error: `No stand-in for ${req.method} ${url.pathname}` });
    } catch (e) {
      json(res, e.status ?? 500, { error: e.message });
    }
  });
  return new Promise(resolve => server.listen(port, () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf('--port');
  const port = i > 0 ? Number(process.argv[i + 1]) : Number(process.env.STANDINS_PORT ?? 47710);
  await startServer({ port });
  console.log(`stand-ins on http://localhost:${port}  (Slack channel: http://localhost:${port}/slack)`);
}
