// Facts first: every number the brief may use is computed here, in code, from the raw API responses.
// Each fact carries an id, a value, a unit, the source and the query that made it, so every number in the
// email can be traced back to a request and a formula. Inlined into the "Build facts" Code node.
import { weekWindow, addDays, localDate } from './time.js';

const DAY = 86_400_000;
const BASELINE_WEEKS = 4;
export const STALL_DAYS = 21;
export const NEW_PAYEE_REVIEW_USD = 1000;

export const STAGE_LABELS = {
  appointmentscheduled: 'First call',
  qualifiedtobuy: 'Tasting done',
  presentationscheduled: 'Samples out',
  contractsent: 'Proposal sent',
  closedwon: 'Won',
  closedlost: 'Lost',
};
const isOpen = stage => stage !== 'closedwon' && stage !== 'closedlost';

const sum = (xs, f = x => x) => xs.reduce((a, x) => a + f(x), 0);
const mean = xs => (xs.length ? sum(xs) / xs.length : 0);
const roundFor = (n, unit) => (unit === 'pct' || unit === 'pct_change' ? Math.round(n * 1e4) / 1e4 : Math.round(n * 100) / 100);
const change = (value, base) => (base ? (value - base) / base : 0);
const inWindow = (t, w) => t >= w.start && t < w.end;

/** Parses the bank's CSV export: Date,Description,Amount,Balance (quoted fields allowed). */
export function parseBankCsv(text) {
  const lines = String(text).trim().split(/\r?\n/);
  const header = lines.shift().split(',').map(h => h.trim().toLowerCase());
  const col = name => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`Bank CSV has no "${name}" column (found: ${header.join(', ')})`);
    return i;
  };
  const [d, desc, amt, bal] = ['date', 'description', 'amount', 'balance'].map(col);
  return lines.filter(Boolean).map(line => {
    const cells = line.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map(c => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"'));
    return { date: cells[d], description: cells[desc], amount: Number(cells[amt]), balance: Number(cells[bal]) };
  });
}

/** Flattens a GA4 runReport response (dimensions: date, sessionDefaultChannelGroup; metric: sessions). */
export function parseGa4(report) {
  const dims = (report.dimensionHeaders ?? []).map(h => h.name);
  const mets = (report.metricHeaders ?? []).map(h => h.name);
  const di = dims.indexOf('date'), ci = dims.indexOf('sessionDefaultChannelGroup'), si = mets.indexOf('sessions');
  if (di < 0 || si < 0) throw new Error('GA4 report needs the date dimension and the sessions metric');
  return (report.rows ?? []).map(r => {
    const raw = r.dimensionValues[di].value;
    return {
      date: `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`,
      channel: ci >= 0 ? r.dimensionValues[ci].value : 'All',
      sessions: Number(r.metricValues[si].value),
    };
  });
}

/** The deal's stage at instant t, from HubSpot's dealstage history (newest first or any order). */
export function stageAt(deal, t) {
  const hist = (deal.propertiesWithHistory?.dealstage ?? [])
    .map(h => ({ value: h.value, at: Date.parse(h.timestamp) }))
    .filter(h => h.at <= t)
    .sort((a, b) => b.at - a.at);
  return hist[0] ?? null;
}

/**
 * Builds the facts table for one reporting week.
 * @param {object} input
 * @param {string} input.weekStart  Monday of the week, e.g. "2026-10-12"
 * @param {string} input.tz         business timezone, e.g. "America/New_York"
 * @param {object[]} input.orders   Shopify Admin REST orders (all pages)
 * @param {object[]} input.subscriptions  Stripe subscriptions (status=all, all pages)
 * @param {object[]} input.deals    HubSpot CRM v3 deals with propertiesWithHistory=dealstage
 * @param {object} input.ga4        GA4 Data API runReport response
 * @param {string} input.bankCsv    the bank's CSV export
 * @param {object} [input.requests] the request line each source was fetched with, quoted in each fact's query
 */
export function buildFacts({ weekStart, tz, orders, subscriptions, deals, ga4, bankCsv, requests = {} }) {
  const week = weekWindow(weekStart, tz);
  const weeks = [week];
  for (let i = 1; i <= BASELINE_WEEKS; i++) weeks.push(weekWindow(addDays(weekStart, -7 * i), tz));
  const baseWeeks = weeks.slice(1);
  const facts = [];
  const anomalies = [];
  const req = key => requests[key] ?? key;
  const add = (id, label, value, unit, source, query) => {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`Fact ${id} is not a finite number`);
    facts.push({ id, label, value: typeof value === 'number' ? roundFor(value, unit) : value, unit, source, query });
  };
  const baseNote = `mean of the ${BASELINE_WEEKS} weeks ${baseWeeks.at(-1).week_start} to ${baseWeeks[0].week_end}`;
  // skip: which baseline weeks to leave out of the average (a spike that was already flagged), by value
  const withBase = (id, label, perWeek, unit, source, query, skip = null) => {
    const [value, ...all] = weeks.map(perWeek);
    const keep = skip ? all.filter(v => !skip(v, all)) : all;
    const base = mean(keep);
    const note = keep.length < all.length ? `, leaving out ${all.length - keep.length} spike week(s)` : '';
    add(id, label, value, unit, source, query);
    add(`${id}.base`, `${label}, ${BASELINE_WEEKS}-week average`, base, unit, source, `${baseNote}${note} of: ${query}`);
    add(`${id}.vs_base`, `${label}, change against the ${BASELINE_WEEKS}-week average`, change(value, base), 'pct_change', source, `(${id} - ${id}.base) / ${id}.base`);
    return { value, base, change: change(value, base) };
  };

  add('week.start', 'First day of the week', week.week_start, 'date', 'Calendar', `Monday 00:00 ${tz}`);
  add('week.end', 'Last day of the week', week.week_end, 'date', 'Calendar', `Sunday, the week ends Monday 00:00 ${tz}`);

  // ---- Shopify: orders, sales, refunds --------------------------------------------------
  const created = orders.map(o => ({ o, t: Date.parse(o.created_at) }));
  const refunds = orders.flatMap(o => (o.refunds ?? []).map(r => ({ o, t: Date.parse(r.created_at), amount: sum(r.transactions ?? [], x => (x.kind === 'refund' && x.status !== 'failure' ? Number(x.amount) : 0)) })));
  const productSales = o => Number(o.total_price) - Number(o.total_shipping_price_set?.shop_money?.amount ?? 0);
  const ordersIn = w => created.filter(x => inWindow(x.t, w));
  const refundsIn = w => refunds.filter(x => inWindow(x.t, w));
  const ordersQ = `${req('shopify')} -> orders with created_at in the week`;
  const refundsQ = `${req('shopify')} -> refunds[] with created_at in the week`;

  const ord = withBase('sales.orders', 'Orders', w => ordersIn(w).length, 'count', 'Shopify orders', `count of ${ordersQ}`);
  const gross = withBase('sales.gross', 'Product sales', w => sum(ordersIn(w), x => productSales(x.o)), 'usd', 'Shopify orders', `sum(total_price - shipping) of ${ordersQ}`);
  // A refund spike already reported shouldn't make the next four weeks look unusually good.
  const median = xs => { const v = [...xs].sort((a, b) => a - b); return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2; };
  const spike = (v, all) => v > 3 * median(all) && v >= 5 * Math.max(1, median(all));
  const refAmt = withBase('refunds.amount', 'Refunds', w => sum(refundsIn(w), x => x.amount), 'usd', 'Shopify orders', `sum(transactions.amount where kind = refund) of ${refundsQ}`, (v, all) => spike(v, all) && v >= 250);
  const refCount = withBase('refunds.count', 'Refunded orders', w => refundsIn(w).length, 'count', 'Shopify orders', `count of ${refundsQ}`, spike);
  withBase('sales.net', 'Net sales', w => sum(ordersIn(w), x => productSales(x.o)) - sum(refundsIn(w), x => x.amount), 'usd', 'Shopify orders', 'sales.gross - refunds.amount');
  withBase('sales.aov', 'Average order value', w => { const os = ordersIn(w); return os.length ? sum(os, x => productSales(x.o)) / os.length : 0; }, 'usd_cents', 'Shopify orders', 'sales.gross / sales.orders');
  add('refunds.rate', 'Refunds as a share of product sales', gross.value ? refAmt.value / gross.value : 0, 'pct', 'Shopify orders', 'refunds.amount / sales.gross');

  const top = new Map();
  for (const x of refundsIn(week)) for (const title of new Set((x.o.line_items ?? []).map(l => l.title))) top.set(title, (top.get(title) ?? 0) + 1);
  const [topName, topCount] = [...top].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? [];
  if (topName) {
    add('refunds.top_product.name', 'Product on the most refunded orders', topName, 'text', 'Shopify orders', `line_items.title most common among ${refundsQ}`);
    add('refunds.top_product.count', 'Refunded orders that included that product', topCount, 'count', 'Shopify orders', `count of ${refundsQ} with a line item titled refunds.top_product.name`);
  }
  if (refCount.value >= 5 && refCount.value >= 3 * refCount.base) {
    anomalies.push({ id: 'anomaly.refunds', title: 'Refunds far above normal', facts: ['refunds.count', 'refunds.count.base', 'refunds.amount', 'refunds.top_product.name', 'refunds.top_product.count'].filter(id => facts.some(f => f.id === id)) });
  }

  // ---- Stripe: subscriptions --------------------------------------------------------------
  const subQ = `${req('stripe')}`;
  const activeAt = t => subscriptions.filter(s => s.created * 1000 <= t && (!s.canceled_at || s.canceled_at * 1000 > t));
  const monthly = s => sum(s.items?.data ?? [], i => {
    const r = i.price?.recurring ?? {};
    const perMonth = r.interval === 'year' ? 1 / 12 : r.interval === 'week' ? 52 / 12 : 1;
    return (i.price.unit_amount / 100) * (i.quantity ?? 1) * perMonth / (r.interval_count ?? 1);
  });
  const mrrAt = t => sum(activeAt(t), monthly);
  add('subs.mrr', 'Subscription MRR at the end of the week', mrrAt(week.end), 'usd', 'Stripe subscriptions', `sum(unit_amount x quantity, per month) of subscriptions active at ${new Date(week.end).toISOString()} from ${subQ}`);
  add('subs.mrr.change_4w', 'MRR change over the last 4 weeks', mrrAt(week.end) - mrrAt(weeks[BASELINE_WEEKS].end), 'usd_change', 'Stripe subscriptions', 'subs.mrr minus MRR at the end of the week 4 weeks earlier');
  add('subs.active', 'Active subscriptions at the end of the week', activeAt(week.end).length, 'count', 'Stripe subscriptions', `count of subscriptions active at the end of the week from ${subQ}`);
  withBase('subs.new', 'New subscriptions', w => subscriptions.filter(s => inWindow(s.created * 1000, w)).length, 'count', 'Stripe subscriptions', `count of subscriptions with created in the week from ${subQ}`);
  const canceled = withBase('subs.canceled', 'Canceled subscriptions', w => subscriptions.filter(s => s.canceled_at && inWindow(s.canceled_at * 1000, w)).length, 'count', 'Stripe subscriptions', `count of subscriptions with canceled_at in the week from ${subQ}`);
  const activeStart = activeAt(week.start).length;
  add('subs.churn_rate', 'Weekly churn', activeStart ? canceled.value / activeStart : 0, 'pct', 'Stripe subscriptions', 'subs.canceled / subscriptions active at the start of the week');
  if (canceled.value >= 8 && canceled.value >= 3 * canceled.base) {
    anomalies.push({ id: 'anomaly.churn', title: 'Cancellations well above normal', facts: ['subs.canceled', 'subs.canceled.base', 'subs.churn_rate'] });
  }

  // ---- HubSpot: wholesale pipeline ---------------------------------------------------------
  const dealQ = req('hubspot');
  const live = deals.filter(d => Date.parse(d.createdAt) <= week.end);
  const openAtEnd = live.map(d => ({ d, s: stageAt(d, week.end) })).filter(x => x.s && isOpen(x.s.value));
  const amount = d => Number(d.properties?.amount ?? 0);
  add('pipeline.open.count', 'Open wholesale deals', openAtEnd.length, 'count', 'HubSpot deals', `count of deals whose dealstage at the end of the week (from history) is not closed, ${dealQ}`);
  add('pipeline.open.value', 'Open pipeline, annual value', sum(openAtEnd, x => amount(x.d)), 'usd', 'HubSpot deals', 'sum(amount) of those deals');
  const proposals = openAtEnd.filter(x => x.s.value === 'contractsent');
  add('pipeline.proposal.count', 'Deals at proposal stage', proposals.length, 'count', 'HubSpot deals', 'open deals whose stage is contractsent');
  add('pipeline.proposal.value', 'Annual value at proposal stage', sum(proposals, x => amount(x.d)), 'usd', 'HubSpot deals', 'sum(amount) of open deals at contractsent');
  const movesIn = w => deals.flatMap(d => {
    const hist = (d.propertiesWithHistory?.dealstage ?? []).map(h => ({ ...h, at: Date.parse(h.timestamp) })).sort((a, b) => a.at - b.at);
    return hist.slice(1).filter(h => inWindow(h.at, w)).map(h => ({ d, to: h.value }));
  });
  const moves = movesIn(week);
  const won = moves.filter(m => m.to === 'closedwon');
  add('deals.moved.count', 'Deals that changed stage this week', moves.length, 'count', 'HubSpot deals', `count of dealstage history entries dated in the week (after the first), ${dealQ}`);
  add('deals.won.count', 'Deals won this week', won.length, 'count', 'HubSpot deals', 'history entries moving to closedwon in the week');
  add('deals.won.value', 'Annual value won this week', sum(won, m => amount(m.d)), 'usd', 'HubSpot deals', 'sum(amount) of deals won in the week');
  add('deals.lost.count', 'Deals lost this week', moves.filter(m => m.to === 'closedlost').length, 'count', 'HubSpot deals', 'history entries moving to closedlost in the week');
  won.forEach((m, i) => add(`deals.won.${i + 1}.name`, 'Deal won this week', m.d.properties.dealname, 'text', 'HubSpot deals', `dealname of deal ${m.d.id}`));

  const stalled = openAtEnd
    .map(x => ({ ...x, days: Math.floor((week.end - x.s.at) / DAY) }))
    .filter(x => x.days >= STALL_DAYS)
    .sort((a, b) => b.days - a.days);
  add('deals.stall_threshold', 'Days without a stage change before a deal counts as stalled', STALL_DAYS, 'days', 'Report settings', 'STALL_DAYS in src/facts.js');
  add('deals.stalled.count', 'Stalled open deals', stalled.length, 'count', 'HubSpot deals', 'open deals whose latest dealstage entry is at least deals.stall_threshold days before the end of the week');
  for (const x of stalled) {
    const p = `deal.${x.d.id}`;
    add(`${p}.name`, 'Stalled deal', x.d.properties.dealname, 'text', 'HubSpot deals', `dealname of deal ${x.d.id}`);
    add(`${p}.stage`, 'Its stage', STAGE_LABELS[x.s.value] ?? x.s.value, 'text', 'HubSpot deals', `latest dealstage of deal ${x.d.id} (${x.s.value})`);
    add(`${p}.amount`, 'Its annual value', amount(x.d), 'usd', 'HubSpot deals', `amount of deal ${x.d.id}`);
    add(`${p}.stage_since`, 'In that stage since', localDate(x.s.at, tz), 'date', 'HubSpot deals', `timestamp of the latest dealstage entry of deal ${x.d.id}`);
    add(`${p}.days_in_stage`, 'Days without a stage change', x.days, 'days', 'HubSpot deals', `whole days from ${p}.stage_since to the end of the week`);
    anomalies.push({ id: `anomaly.stalled.${x.d.id}`, title: `Deal stalled: ${x.d.properties.dealname}`, facts: [`${p}.name`, `${p}.stage`, `${p}.amount`, `${p}.days_in_stage`, `${p}.stage_since`] });
  }

  // ---- GA4: sessions -------------------------------------------------------------------------
  const ga = parseGa4(ga4);
  const sessionsIn = w => {
    const first = w.week_start, last = w.week_end;
    return sum(ga.filter(r => r.date >= first && r.date <= last), r => r.sessions);
  };
  const gaQ = req('ga4');
  // A broken tag undercounts sessions, which shows up as conversion far above normal. Baseline weeks whose
  // orders per session are over 1.5x the lowest of the four are left out of the traffic baseline, so the week a
  // tag is fixed doesn't look like a traffic spike.
  const conv = w => { const s = sessionsIn(w); return s ? ordersIn(w).length / s : null; };
  const lowest = Math.min(...baseWeeks.map(conv).filter(c => c !== null));
  const trafficBase = baseWeeks.filter(w => conv(w) !== null && conv(w) <= lowest * 1.5);
  const skipped = baseWeeks.length - trafficBase.length;
  const sessQ = `sum(sessions) for dates in the week from ${gaQ}`;
  const sessValue = sessionsIn(week);
  const sessBase = mean(trafficBase.map(sessionsIn));
  const skipNote = skipped ? `, leaving out ${skipped} week(s) whose orders per session were over 1.5x the lowest (a tracking gap)` : '';
  add('traffic.sessions', 'Website sessions', sessValue, 'count', 'GA4 sessions', sessQ);
  add('traffic.sessions.base', `Website sessions, ${BASELINE_WEEKS}-week average`, sessBase, 'count', 'GA4 sessions', `${baseNote}${skipNote} of: ${sessQ}`);
  add('traffic.sessions.vs_base', `Website sessions, change against the ${BASELINE_WEEKS}-week average`, change(sessValue, sessBase), 'pct_change', 'GA4 sessions', '(traffic.sessions - traffic.sessions.base) / traffic.sessions.base');
  if (skipped) add('traffic.base_weeks_skipped', 'Baseline weeks left out of the traffic average (tracking gap)', skipped, 'count', 'GA4 sessions', 'baseline weeks with orders per session over 1.5x the lowest of the four');
  const sess = { value: sessValue, base: sessBase, change: change(sessValue, sessBase) };
  add('traffic.conversion', 'Orders per session', conv(week) ?? 0, 'pct', 'GA4 sessions + Shopify orders', 'sales.orders / traffic.sessions');
  add('traffic.conversion.base', 'Orders per session, 4-week average', mean(trafficBase.map(conv)), 'pct', 'GA4 sessions + Shopify orders', `${baseNote}${skipNote} of sales.orders / traffic.sessions`);
  if (sess.change <= -0.35 && ord.change > -0.15) {
    anomalies.push({ id: 'anomaly.tracking', title: 'Sessions fell but orders held: likely a tracking problem, not demand', facts: ['traffic.sessions', 'traffic.sessions.vs_base', 'sales.orders', 'sales.orders.vs_base', 'traffic.conversion', 'traffic.conversion.base'] });
  } else if (sess.change <= -0.35) {
    anomalies.push({ id: 'anomaly.traffic', title: 'Sessions and orders fell together', facts: ['traffic.sessions', 'traffic.sessions.vs_base', 'sales.orders', 'sales.orders.vs_base'] });
  }
  if (gross.change <= -0.25) {
    anomalies.push({ id: 'anomaly.sales', title: 'Product sales well below the 4-week average', facts: ['sales.gross', 'sales.gross.base', 'sales.gross.vs_base'] });
  }

  // ---- Bank: cash ----------------------------------------------------------------------------
  const bank = parseBankCsv(bankCsv);
  const bankQ = req('bank');
  const txIn = w => bank.filter(t => t.date >= w.week_start && t.date <= w.week_end);
  const thisWeek = txIn(week);
  add('cash.in', 'Money in', sum(thisWeek.filter(t => t.amount > 0), t => t.amount), 'usd', 'Bank statement', `sum(Amount > 0) for dates in the week from ${bankQ}`);
  add('cash.out', 'Money out', -sum(thisWeek.filter(t => t.amount < 0), t => t.amount), 'usd', 'Bank statement', `-sum(Amount < 0) for dates in the week from ${bankQ}`);
  const before = bank.filter(t => t.date <= week.week_end);
  add('cash.balance', 'Bank balance at the end of the week', before.length ? before.at(-1).balance : 0, 'usd', 'Bank statement', 'Balance on the last line dated on or before the last day of the week');
  const lookback = bank.filter(t => t.date >= addDays(week.week_start, -56) && t.date < week.week_start && t.amount < 0);
  let thresholdAdded = false;
  thisWeek.filter(t => t.amount < 0).forEach((t, i) => {
    const prior = lookback.filter(p => p.description === t.description).map(p => -p.amount);
    const unusual = prior.length ? -t.amount > 2 * Math.max(...prior) : -t.amount >= NEW_PAYEE_REVIEW_USD;
    if (unusual && !prior.length && !thresholdAdded) {
      add('cash.new_payee_threshold', 'Payments to a new payee above this are flagged', NEW_PAYEE_REVIEW_USD, 'usd', 'Report settings', 'NEW_PAYEE_REVIEW_USD in src/facts.js');
      thresholdAdded = true;
    }
    if (!unusual) return;
    const p = `cash.unusual.${i + 1}`;
    add(`${p}.payee`, 'Payee', t.description, 'text', 'Bank statement', `Description of the line dated ${t.date}`);
    add(`${p}.amount`, 'Amount paid', -t.amount, 'usd', 'Bank statement', `Amount of the line dated ${t.date}`);
    add(`${p}.date`, 'Paid on', t.date, 'date', 'Bank statement', `Date of that line`);
    if (prior.length) add(`${p}.prior_max`, 'Largest earlier payment to that payee (8 weeks)', Math.max(...prior), 'usd', 'Bank statement', 'max(-Amount) to the same payee in the 8 weeks before');
    anomalies.push({ id: `anomaly.${p}`, title: prior.length ? `Unusually large payment to ${t.description}` : `Large payment to a new payee: ${t.description}`, facts: [...facts.filter(f => f.id.startsWith(p + '.')).map(f => f.id), ...(prior.length ? [] : ['cash.new_payee_threshold'])] });
  });

  return {
    week: { start: week.week_start, end: week.week_end, tz, start_utc: new Date(week.start).toISOString(), end_utc: new Date(week.end).toISOString() },
    facts,
    anomalies,
  };
}
