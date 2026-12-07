// Writes the sample business: 16 weeks of Hearthwood Coffee Roasters data in the shapes the real APIs return.
//   node scripts/make-sample-data.mjs
// Deterministic (seeded), so the committed files and the tests always agree.
//
// Three events are planted on purpose; the weekly brief should find each one in the week it starts:
//   1. Refund spike, week of Oct 12: a bad batch of the Kenya refunded on Oct 14-16.
//   2. Stalled deal, week of Nov 2: the Blue Ridge Food Co-op proposal has sat untouched since Oct 13.
//   3. Tracking tag broken Oct 26 - Nov 9: GA4 sessions fall by about half while Shopify orders hold.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zonedToUtc, parseDate, addDays, weekdayOf } from '../src/time.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = f => path.join(root, 'data', f);
const TZ = 'America/New_York';
const FIRST_DAY = '2026-08-10';
const LAST_DAY = '2026-11-29';

// --- seeded random (mulberry32) ------------------------------------------------------------
let seed = 20261207;
const rand = () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (arr, weights) => {
  let r = rand() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < arr.length; i++) if ((r -= weights[i]) < 0) return arr[i];
  return arr.at(-1);
};
const poisson = mean => { let k = 0, p = Math.exp(-mean), s = p; const u = rand(); while (u > s) { k++; p *= mean / k; s += p; } return k; };
const money = n => (Math.round(n * 100) / 100).toFixed(2);

const days = [];
for (let d = FIRST_DAY; d <= LAST_DAY; d = addDays(d, 1)) days.push(d);
const at = (iso, hour, minute = 0) => zonedToUtc({ ...parseDate(iso), hour, minute }, TZ);
// Shopify writes timestamps in the shop's offset, e.g. 2026-10-14T09:12:00-04:00.
const shopTime = instant => {
  const d = new Date(instant);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  const off = Math.round((local - Math.floor(instant / 1000) * 1000) / 60000);
  const sign = off < 0 ? '-' : '+';
  const hh = String(Math.floor(Math.abs(off) / 60)).padStart(2, '0');
  const mm = String(Math.abs(off) % 60).padStart(2, '0');
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${sign}${hh}:${mm}`;
};
const weekIndex = iso => Math.floor((Date.parse(iso) - Date.parse(FIRST_DAY)) / (7 * 86400000));

// --- catalog (read from the dev store) ----------------------------------------------------
const catalog = JSON.parse(fs.readFileSync(out('catalog.json'), 'utf8')).products;
const variants = catalog.flatMap(p => p.variants.map(v => ({ ...v, product: p.title, type: p.product_type })))
  .filter(v => +v.price > 0);
const variantWeight = v => {
  const base = { 'Single Origin': 6, Blend: 9, Sampler: 2, 'Brew Gear': 0.8 }[v.type] ?? 1;
  const size = /2 lb/.test(v.title) ? 0.35 : 1;
  const grind = /Espresso/.test(v.title) ? 0.6 : 1;
  return base * size * grind;
};
const weights = variants.map(variantWeight);
const KENYA = 'Kenya Nyeri Gatomboya AA';

// --- Shopify orders ------------------------------------------------------------------------
const orders = [];
let orderNo = 4127, orderId = 6120443000001, customerId = 8840210000001;
const customers = [];
for (const day of days) {
  const wk = weekIndex(day);
  const weekday = weekdayOf(day);
  const holiday = day >= '2026-11-16' ? 1.22 : day >= '2026-11-02' ? 1.1 : 1;
  const mean = (weekday >= 6 ? 15 : 19) * (1 + wk * 0.006) * holiday;
  const n = poisson(mean);
  for (let i = 0; i < n; i++) {
    const created = at(day, 7, 0) + Math.floor(rand() * 15 * 3600 * 1000);
    const lines = [];
    const count = pick([1, 2, 3], [62, 30, 8]);
    for (let j = 0; j < count; j++) {
      const v = pick(variants, weights);
      const existing = lines.find(l => l.sku === v.sku);
      if (existing) existing.quantity++;
      else lines.push({ sku: v.sku, title: v.product, variant_title: v.title === 'Default Title' ? null : v.title, quantity: 1, price: v.price });
    }
    const subtotal = lines.reduce((a, l) => a + l.quantity * +l.price, 0);
    const returning = customers.length > 40 && rand() < 0.38;
    const customer = returning ? customers[Math.floor(rand() * customers.length)] : (customers.push(customerId++), customers.at(-1));
    const discount = !returning && rand() < 0.22 ? Math.round(subtotal * 10) / 100 : 0;
    const shipping = subtotal - discount >= 45 ? 0 : 6.5;
    const total = subtotal - discount + shipping;
    orders.push({
      id: orderId++, name: `#${orderNo++}`, created_at: shopTime(created), processed_at: shopTime(created), updated_at: shopTime(created),
      currency: 'USD', financial_status: 'paid', source_name: 'web',
      customer: { id: customer },
      discount_codes: discount ? [{ code: 'WELCOME10', amount: money(discount), type: 'percentage' }] : [],
      subtotal_price: money(subtotal - discount), total_discounts: money(discount),
      total_shipping_price_set: { shop_money: { amount: money(shipping), currency_code: 'USD' } },
      total_price: money(total), current_total_price: money(total),
      line_items: lines, refunds: [],
      _created_ms: created,
    });
  }
}

// Refunds: about 1.5% of orders in normal weeks (lost or damaged parcels), refunded 2-9 days later.
const refund = (o, instant, note) => {
  const amount = +o.total_price;
  o.refunds.push({
    id: 9930000000 + o.id % 1000000, created_at: shopTime(instant), note,
    transactions: [{ kind: 'refund', status: 'success', amount: money(amount), currency: 'USD' }],
  });
  o.financial_status = 'refunded';
  o.current_total_price = '0.00';
  o.updated_at = shopTime(instant);
};
for (const o of orders) {
  if (rand() < 0.015) refund(o, o._created_ms + (2 + Math.floor(rand() * 7)) * 86400000 + 3600000, pick(['Parcel lost in transit', 'Bag arrived split', 'Wrong grind shipped'], [3, 2, 1]));
}
// Planted event 1: the Kenya roasted Oct 8 was baked. Most orders with it from Oct 8-13 are refunded Oct 14-16.
const kenyaOrders = orders.filter(o => !o.refunds.length && o.line_items.some(l => l.title === KENYA)
  && o.created_at >= '2026-10-08' && o.created_at < '2026-10-14');
kenyaOrders.forEach((o, i) => {
  if (i % 5 === 4) return; // a few customers kept the bag
  refund(o, at(['2026-10-14', '2026-10-15', '2026-10-16'][i % 3], 10 + (i % 7), (i * 7) % 60), 'Roast defect: KE 02 batch of Oct 8 (baked)');
});
for (const o of orders) delete o._created_ms;

// --- Stripe subscriptions (coffee subscription, billed monthly) ----------------------------
const PLANS = [
  { id: 'price_1QHwOneBag', nickname: 'One bag a month', unit_amount: 1900 },
  { id: 'price_1QHwTwoBags', nickname: 'Two bags a month', unit_amount: 3600 },
  { id: 'price_1QHwFourBags', nickname: 'Four bags a month', unit_amount: 6800 },
];
const subs = [];
let subN = 0;
const newSub = (instant) => {
  const plan = pick(PLANS, [55, 35, 10]);
  const s = {
    id: `sub_1Qhw${String(1000 + subN++).padStart(6, '0')}`, object: 'subscription', status: 'active',
    customer: `cus_Hw${String(5000 + subN)}`, created: Math.floor(instant / 1000), canceled_at: null, ended_at: null,
    currency: 'usd', collection_method: 'charge_automatically',
    items: { object: 'list', data: [{ object: 'subscription_item', quantity: 1, price: { id: plan.id, object: 'price', nickname: plan.nickname, unit_amount: plan.unit_amount, currency: 'usd', recurring: { interval: 'month', interval_count: 1 } } }] },
  };
  subs.push(s);
  return s;
};
for (let i = 0; i < 196; i++) newSub(at('2025-06-01', 9) + Math.floor(rand() * 430 * 86400000));
for (const day of days) {
  const holiday = day >= '2026-11-16' ? 1.6 : 1;
  for (let i = poisson(0.95 * holiday); i > 0; i--) newSub(at(day, 8) + Math.floor(rand() * 12 * 3600000));
  // churn: about 0.13% of active subscriptions a day (roughly 4% a month)
  const active = subs.filter(s => s.status === 'active' && s.created * 1000 < at(day, 0));
  for (const s of active) if (rand() < 0.0013) {
    const t = Math.floor((at(day, 9) + Math.floor(rand() * 10 * 3600000)) / 1000);
    s.status = 'canceled'; s.canceled_at = t; s.ended_at = t;
  }
}

// --- HubSpot deals (wholesale pipeline) ----------------------------------------------------
const STAGES = ['appointmentscheduled', 'qualifiedtobuy', 'presentationscheduled', 'contractsent', 'closedwon', 'closedlost'];
// Hand-written so that only the planted deal ever sits in one open stage for 21 days or more.
const DEALS = [
  ['18273641001', 'Laurel Park Cafe: house espresso', 7800, [['2026-08-11', 0], ['2026-08-14', 1], ['2026-08-21', 2], ['2026-08-28', 3], ['2026-09-08', 4]]],
  ['18273641002', 'Mountain Air Bakery: drip and retail shelf', 5400, [['2026-08-18', 0], ['2026-08-25', 1], ['2026-09-03', 2], ['2026-09-15', 5]]],
  ['18273641003', 'Pisgah Outfitters: office coffee', 3600, [['2026-08-24', 0], ['2026-09-01', 1], ['2026-09-10', 2], ['2026-09-22', 3], ['2026-10-02', 4]]],
  ['18273641004', 'French Broad Yoga: retail bags', 2100, [['2026-09-02', 0], ['2026-09-09', 1], ['2026-09-18', 5]]],
  ['18273641005', 'Riverside Hotel: breakfast service', 16800, [['2026-09-08', 0], ['2026-09-14', 1], ['2026-09-24', 2], ['2026-10-05', 3], ['2026-10-20', 4]]],
  ['18273641006', 'Weaverville Diner: house blend', 6000, [['2026-09-16', 0], ['2026-09-23', 1], ['2026-10-01', 2], ['2026-10-12', 3], ['2026-10-26', 5]]],
  ['18273641007', 'Blue Ridge Food Co-op: house blend in every store', 14400, [['2026-09-21', 0], ['2026-09-25', 1], ['2026-10-02', 2], ['2026-10-13', 3]]],
  ['18273641008', 'Black Mountain Books: cafe counter', 4200, [['2026-09-29', 0], ['2026-10-06', 1], ['2026-10-16', 2], ['2026-10-27', 3], ['2026-11-05', 4]]],
  ['18273641009', 'Haywood Road Market: grab-and-go', 3000, [['2026-10-07', 0], ['2026-10-15', 1], ['2026-10-27', 2], ['2026-11-06', 3], ['2026-11-19', 4]]],
  ['18273641010', 'Grove Arcade Kiosk: espresso and retail', 9600, [['2026-10-19', 0], ['2026-10-26', 1], ['2026-11-04', 2], ['2026-11-16', 3]]],
  ['18273641011', 'Sunny Point Kitchen: brunch coffee', 7200, [['2026-10-28', 0], ['2026-11-03', 1], ['2026-11-12', 2], ['2026-11-24', 3]]],
  ['18273641012', 'Asheville Climbing Gym: lobby bar', 2400, [['2026-11-09', 0], ['2026-11-13', 1], ['2026-11-23', 2]]],
  ['18273641013', 'Montford Inn: guest rooms', 3300, [['2026-11-17', 0], ['2026-11-24', 1]]],
];
const deals = DEALS.map(([id, name, amount, path]) => {
  const history = path.map(([day, s], i) => ({ value: STAGES[s], timestamp: new Date(at(day, 10 + i % 5, (i * 13) % 60)).toISOString(), sourceType: 'CRM_UI' })).reverse();
  const last = history[0];
  return {
    id, createdAt: history.at(-1).timestamp, updatedAt: last.timestamp, archived: false,
    properties: {
      dealname: name, amount: String(amount), pipeline: 'default', dealstage: last.value,
      closedate: /closed/.test(last.value) ? last.timestamp : null, hs_object_id: id,
      createdate: history.at(-1).timestamp, hs_lastmodifieddate: last.timestamp,
    },
    propertiesWithHistory: { dealstage: history },
  };
});

// --- GA4 sessions by day and channel ------------------------------------------------------
const CHANNELS = [['Organic Search', 0.38], ['Direct', 0.24], ['Paid Social', 0.16], ['Email', 0.12], ['Referral', 0.1]];
const ordersByDay = new Map();
for (const o of orders) { const d = o.created_at.slice(0, 10); ordersByDay.set(d, (ordersByDay.get(d) ?? 0) + 1); }
const traffic = [];
for (const day of days) {
  const sessions = (ordersByDay.get(day) ?? 0) / 0.026 * (0.92 + rand() * 0.16);
  // Planted event 3: a theme publish on Oct 26 dropped the GA4 tag from product and cart pages; fixed Nov 10.
  const tagged = day >= '2026-10-26' && day < '2026-11-10' ? 0.46 : 1;
  for (const [channel, share] of CHANNELS) {
    traffic.push({ date: day.replace(/-/g, ''), channel, sessions: Math.round(sessions * share * tagged * (0.9 + rand() * 0.2)) });
  }
}

// --- Bank statement (operating account, CSV) ----------------------------------------------
const bank = [];
const payoutByDay = new Map();
for (const o of orders) {
  const d = o.created_at.slice(0, 10);
  payoutByDay.set(d, (payoutByDay.get(d) ?? 0) + (+o.total_price) * 0.971 - 0.3);
  for (const r of o.refunds) { const rd = r.created_at.slice(0, 10); payoutByDay.set(rd, (payoutByDay.get(rd) ?? 0) - +r.transactions[0].amount); }
}
for (let d = '2026-08-01'; d <= LAST_DAY; d = addDays(d, 1)) {
  const wd = weekdayOf(d);
  const tx = (desc, amount) => bank.push({ date: d, description: desc, amount: Math.round(amount * 100) / 100 });
  if (wd <= 5) {
    // Shopify pays out the previous business day's sales
    const prev = [addDays(d, -1), ...(wd === 1 ? [addDays(d, -2), addDays(d, -3)] : [])];
    const amt = prev.reduce((a, x) => a + (payoutByDay.get(x) ?? 0), 0);
    if (amt > 0) tx('SHOPIFY PAYOUT', amt);
  }
  if (wd === 3) {
    const t = at(d, 0);
    const mrr = subs.filter(s => s.created * 1000 < t && (!s.canceled_at || s.canceled_at * 1000 > t)).reduce((a, s) => a + s.items.data[0].price.unit_amount / 100, 0);
    tx('STRIPE TRANSFER', (mrr * 12 / 52) * 0.968);
    tx('SHOPIFY SHIPPING LABELS', -(520 + rand() * 160));
  }
  if (d.endsWith('-01')) tx('WNC PROPERTIES RENT', -3400);
  if (d.endsWith('-05')) tx('DUKE ENERGY', -(410 + rand() * 90));
  if (d.endsWith('-12')) tx('DOMINION GAS (ROASTER)', -(290 + rand() * 60));
  if (wd === 5 && weekIndex(d) % 2 === 0) tx('GUSTO PAYROLL', -(5800 + rand() * 300));
  if (wd === 2 && weekIndex(d) % 2 === 1) tx('CAFE IMPORTS GREEN COFFEE', -(2900 + rand() * 700));
  if (wd === 4 && weekIndex(d) % 3 === 0) tx('PACIFIC BAG CO PACKAGING', -(640 + rand() * 120));
}
let balance = 18420.55;
const csv = ['Date,Description,Amount,Balance'];
for (const t of bank) { balance += t.amount; csv.push(`${t.date},${t.description},${t.amount.toFixed(2)},${balance.toFixed(2)}`); }

// --- recipients ----------------------------------------------------------------------------
const recipients = [
  { name: 'Maya', role: 'Owner', email: 'maya@hearthwood.example', timezone: 'America/New_York' },
  { name: 'Theo', role: 'Bookkeeper', email: 'theo@hearthwood.example', timezone: 'America/Phoenix' },
  { name: 'Ines', role: 'Partner (London)', email: 'ines@hearthwood.example', timezone: 'Europe/London' },
];

fs.mkdirSync(path.join(root, 'data'), { recursive: true });
fs.writeFileSync(out('shopify-orders.json'), JSON.stringify({ orders }) + '\n');
fs.writeFileSync(out('stripe-subscriptions.json'), JSON.stringify({ object: 'list', data: subs }) + '\n');
fs.writeFileSync(out('hubspot-deals.json'), JSON.stringify({ results: deals }, null, 1) + '\n');
fs.writeFileSync(out('ga4-sessions.json'), JSON.stringify({ property: 'properties/412093551', rows: traffic }) + '\n');
fs.writeFileSync(out('bank-statement.csv'), csv.join('\n') + '\n');
fs.writeFileSync(out('recipients.json'), JSON.stringify(recipients, null, 2) + '\n');
console.log(`orders ${orders.length} (refunded ${orders.filter(o => o.refunds.length).length}), subscriptions ${subs.length}, deals ${deals.length}, traffic rows ${traffic.length}, bank lines ${bank.length}`);
