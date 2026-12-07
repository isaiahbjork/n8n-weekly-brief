// Turns a checked draft into the email (HTML and text), the Slack post and the footnotes. Every number is
// written here, from the facts table, and links to a footnote that names its source and query.
// Inlined into the "Render" Code node.
import { formatValue, shortDate } from './format.js';
import { BUSINESS } from './config.js';

const REF = /\{([a-z0-9_]+(?:\.[a-z0-9_]+)+)\}/gi;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const C = { paper: '#F1EEE8', card: '#FBFAF7', ink: '#1B1A17', muted: '#6B655C', rule: '#DDD6CB', ember: '#AD4524', up: '#2F6B3E', down: '#AD4524' };
const SERIF = "Georgia,'Times New Roman',serif";
const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

export const STATUS_TEXT = {
  claude: 'Written by Claude and passed the number check on the first draft.',
  claude_after_retry: 'Written by Claude. The first draft failed the number check; the second passed.',
  plain_template: 'Claude\'s drafts failed the number check twice, so this is the plain template.',
  api_down: 'The Claude API could not be reached, so this is the plain template.',
};

export function weekLabel(table) {
  const [s, e] = [table.week.start, table.week.end];
  return s.slice(5, 7) === e.slice(5, 7) ? `${shortDate(s)}–${Number(e.slice(8))}` : `${shortDate(s)} – ${shortDate(e)}`;
}

export function renderBrief(draft, table, meta = {}) {
  const byId = new Map(table.facts.map(f => [f.id, f]));
  const notes = [];
  const noteFor = id => {
    let n = notes.findIndex(x => x.id === id);
    if (n < 0) { const f = byId.get(id); notes.push({ id, label: f.label, display: formatValue(f.value, f.unit), source: f.source, query: f.query }); n = notes.length - 1; }
    return n + 1;
  };
  const val = id => formatValue(byId.get(id).value, byId.get(id).unit);
  const html = text => esc(text).replace(REF, (_, id) => {
    const f = byId.get(id);
    if (!f) throw new Error(`render: unknown fact ${id} (the checker should have caught this)`);
    if (f.unit === 'text') return esc(f.value);
    const n = noteFor(id);
    return `<a href="#f${n}" style="color:${C.ink};text-decoration:none;border-bottom:1px solid ${C.ember};font-weight:600">${esc(val(id))}</a><sup style="font:600 9px ${SANS};color:${C.ember}">${n}</sup>`;
  });
  const plain = text => text.replace(REF, (_, id) => val(id));

  const headline = html(draft.headline); // first, so footnotes are numbered in reading order

  // ---- key numbers: written by code, never by the model
  const arrow = id => {
    const f = byId.get(id);
    if (!f || !f.value) return '';
    const up = f.value > 0;
    return `<span style="color:${up ? C.up : C.down}">${up ? '▲' : '▼'} ${esc(val(id))}</span><sup style="font:600 9px ${SANS};color:${C.ember}">${noteFor(id)}</sup> <span style="color:${C.muted}">vs 4-wk avg</span>`;
  };
  const tile = (label, id, sub) => !byId.has(id) ? '' : (noteFor(id), sub = typeof sub === 'function' ? sub() : sub, `<td width="33%" valign="top" style="padding:14px 14px 16px;border-top:1px solid ${C.rule}">
<div style="font:600 10px ${SANS};letter-spacing:.08em;text-transform:uppercase;color:${C.muted}">${esc(label)}</div>
<div style="font:600 24px ${SERIF};color:${C.ink};margin:4px 0 2px"><a href="#f${noteFor(id)}" style="color:${C.ink};text-decoration:none">${esc(val(id))}</a><sup style="font:600 9px ${SANS};color:${C.ember}">${noteFor(id)}</sup></div>
<div style="font:12px ${SANS};color:${C.muted}">${sub ?? ''}</div></td>`);
  const mrrChange = byId.get('subs.mrr.change_4w');
  const tiles = [
    [tile('Net sales', 'sales.net', () => arrow('sales.net.vs_base')), tile('Orders', 'sales.orders', () => arrow('sales.orders.vs_base')), tile('Subscription MRR', 'subs.mrr', () => mrrChange ? `<span style="color:${mrrChange.value >= 0 ? C.up : C.down}">${mrrChange.value >= 0 ? '+' : '−'}${esc(val('subs.mrr.change_4w'))}</span><sup style="font:600 9px ${SANS};color:${C.ember}">${noteFor('subs.mrr.change_4w')}</sup> <span style="color:${C.muted}">in 4 weeks</span>` : '')],
    [tile('Open pipeline', 'pipeline.open.value', () => `${esc(val('pipeline.open.count'))}<sup style="font:600 9px ${SANS};color:${C.ember}">${noteFor('pipeline.open.count')}</sup> open deals`), tile('Sessions', 'traffic.sessions', () => arrow('traffic.sessions.vs_base')), tile('Cash balance', 'cash.balance', () => `${esc(val('cash.in'))}<sup style="font:600 9px ${SANS};color:${C.ember}">${noteFor('cash.in')}</sup> in, ${esc(val('cash.out'))}<sup style="font:600 9px ${SANS};color:${C.ember}">${noteFor('cash.out')}</sup> out`)],
  ];

  const watch = (draft.watch ?? []).map(w => `<tr><td style="padding:12px 16px;border-left:3px solid ${C.ember};background:${C.card}">
<div style="font:15px/1.5 ${SANS};color:${C.ink}">${html(w.sentence)}</div>
<div style="font:13px/1.5 ${SANS};color:${C.muted};margin-top:4px"><b style="color:${C.ember}">Next:</b> ${html(w.action)}</div></td></tr><tr><td style="height:10px"></td></tr>`).join('');
  const sections = (draft.sections ?? []).map(s => `<tr><td style="padding:18px 0 0">
<div style="font:600 11px ${SANS};letter-spacing:.08em;text-transform:uppercase;color:${C.ember};margin-bottom:6px">${esc(s.heading)}</div>
${s.sentences.map(t => `<p style="margin:0 0 8px;font:15px/1.6 ${SANS};color:${C.ink}">${html(t)}</p>`).join('')}</td></tr>`).join('');
  const subject = plain(draft.subject);
  const footnotes = notes.map((x, i) => `<tr><td valign="top" style="padding:5px 8px 5px 0;font:600 11px ${SANS};color:${C.ember}"><a id="f${i + 1}" name="f${i + 1}"></a>${i + 1}</td>
<td style="padding:5px 0;font:12px/1.45 ${SANS};color:${C.ink}"><b>${esc(x.label)}</b> ${esc(x.display)} <span style="color:${C.muted}">· ${esc(x.source)}</span><br><span style="font:11px/1.45 ${MONO};color:${C.muted}">${esc(x.query)}</span></td></tr>`).join('');

  const status = STATUS_TEXT[meta.status] ?? '';
  const body = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.paper}">
<div style="display:none;max-height:0;overflow:hidden">${esc(plain(draft.headline))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.paper}"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%">
<tr><td style="font:600 11px ${SANS};letter-spacing:.14em;text-transform:uppercase;color:${C.muted}">${esc(BUSINESS.name)} · Weekly brief</td></tr>
<tr><td style="font:13px ${SANS};color:${C.muted};padding-top:4px">Week of ${esc(weekLabel(table))}<!--RECIPIENT--></td></tr>
<tr><td style="padding:18px 0 20px;font:600 24px/1.3 ${SERIF};color:${C.ink}">${headline}</td></tr>
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${tiles.map(r => `<tr>${r.join('')}</tr>`).join('')}</table></td></tr>
${watch ? `<tr><td style="padding:22px 0 8px;font:600 11px ${SANS};letter-spacing:.08em;text-transform:uppercase;color:${C.ink}">Needs attention</td></tr><tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${watch}</table></td></tr>` : ''}
${sections}
<tr><td style="padding:26px 0 6px;border-bottom:1px solid ${C.rule};font:600 11px ${SANS};letter-spacing:.08em;text-transform:uppercase;color:${C.ink}">Where every number comes from</td></tr>
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${footnotes}</table></td></tr>
<tr><td style="padding:20px 0 0;font:12px/1.5 ${SANS};color:${C.muted}">${esc(status)} Numbers are computed in code from Shopify, Stripe, HubSpot, GA4 and the bank statement; the 4-week average is the four weeks before this one.${meta.model ? ` Model: ${esc(meta.model)}.` : ''}</td></tr>
</table></td></tr></table></body></html>`;

  const text = [
    `${BUSINESS.name.toUpperCase()} · WEEKLY BRIEF · Week of ${weekLabel(table)}`,
    '', plain(draft.headline), '',
    ...(draft.watch?.length ? ['NEEDS ATTENTION', ...draft.watch.map(w => `- ${plain(w.sentence)} Next: ${plain(w.action)}`), ''] : []),
    ...(draft.sections ?? []).flatMap(s => [s.heading.toUpperCase(), ...s.sentences.map(plain), '']),
    'WHERE EVERY NUMBER COMES FROM',
    ...notes.map((x, i) => `[${i + 1}] ${x.label}: ${x.display} (${x.source}) ${x.query}`),
    '', status,
  ].join('\n');

  const slack = [
    `*Weekly brief · ${weekLabel(table)}*`,
    plain(draft.headline),
    ...(draft.watch?.length ? ['', '*Needs attention*', ...draft.watch.map(w => `• ${plain(w.sentence)} _Next: ${plain(w.action)}_`)] : []),
    '', ['sales.net', 'sales.orders', 'subs.mrr', 'traffic.sessions', 'cash.balance'].filter(id => byId.has(id)).map(id => `${byId.get(id).label}: ${val(id)}`).join(' · '),
  ].join('\n');

  return { subject, html: body, text, slack, footnotes: notes };
}
