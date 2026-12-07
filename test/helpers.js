import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStandins } from '../standins/server.mjs';
import { buildFacts } from '../src/facts.js';
import { addDays } from '../src/time.js';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TZ = 'America/New_York';
export const WEEKS = Array.from({ length: 12 }, (_, i) => addDays('2026-09-07', 7 * i));
export const PLANTED = { '2026-10-12': 'anomaly.refunds', '2026-10-26': 'anomaly.tracking', '2026-11-02': 'anomaly.stalled.18273641007' };

let cached;
/** The sample data, read through the stand-ins' handlers in the shapes the real APIs return. */
export function sources() {
  if (cached) return cached;
  const s = createStandins();
  const orders = [];
  for (let q = new URLSearchParams({ limit: '250' }); ;) {
    const r = s.shopifyOrders(q);
    orders.push(...r.body.orders);
    if (!r.next) break;
    q = new URLSearchParams({ limit: '250', page_info: r.next });
  }
  const subscriptions = [];
  for (let after; ;) {
    const r = s.stripeSubscriptions(new URLSearchParams({ limit: '100', ...(after ? { starting_after: after } : {}) }));
    subscriptions.push(...r.data);
    if (!r.has_more) break;
    after = r.data.at(-1).id;
  }
  const deals = s.hubspotDeals(new URLSearchParams({ limit: '100' })).results;
  const ga4 = s.ga4RunReport({ dateRanges: [{ startDate: '2026-08-01', endDate: '2026-12-31' }] });
  const bankCsv = s.bankStatement(new URLSearchParams());
  cached = { orders, subscriptions, deals, ga4, bankCsv };
  return cached;
}

export const factsFor = (weekStart, src = sources()) => buildFacts({ weekStart, tz: TZ, ...src });

export const recorded = weekStart => JSON.parse(fs.readFileSync(path.join(root, 'executions', 'briefs', `${weekStart}.json`), 'utf8'));
