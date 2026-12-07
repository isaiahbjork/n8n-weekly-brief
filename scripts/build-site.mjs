// Builds the GitHub Pages site (site/) from the recorded run in executions/: every week's email as it was
// sent, the drafts and what the checker said about them, the facts table and the path through n8n.
//   node scripts/build-site.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatValue } from '../src/format.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = path.join(root, 'site');
const URL_BASE = 'https://isaiahbjork.github.io/n8n-weekly-brief/';
const REPO = 'https://github.com/isaiahbjork/n8n-weekly-brief';
fs.mkdirSync(path.join(site, 'briefs'), { recursive: true });
fs.mkdirSync(path.join(site, 'img'), { recursive: true });

const ev = JSON.parse(fs.readFileSync(path.join(root, 'executions', 'eval.json'), 'utf8'));
const runs = JSON.parse(fs.readFileSync(path.join(root, 'executions', 'executions.json'), 'utf8'));
const TAGS = { 'anomaly.refunds': 'refund spike', 'anomaly.tracking': 'tracking gap', 'anomaly.churn': 'churn' };
const weeks = fs.readdirSync(path.join(root, 'executions', 'briefs')).filter(f => f.endsWith('.json')).sort().map(f => {
  const b = JSON.parse(fs.readFileSync(path.join(root, 'executions', 'briefs', f), 'utf8'));
  fs.copyFileSync(path.join(root, 'executions', 'briefs', `${b.week_start}.html`), path.join(site, 'briefs', `${b.week_start}.html`));
  const run = runs.find(r => r.week_start === b.week_start && r.brief);
  return {
    week: b.week_start, subject: b.subject, status: b.status, attempts: b.attempts, cost: b.cost_usd,
    tokens: [b.input_tokens, b.output_tokens],
    tags: b.anomalies.map(a => TAGS[a.id] ?? (a.id.startsWith('anomaly.stalled') ? 'stalled deal' : a.id.replace('anomaly.', ''))),
    drafts: b.drafts.map(d => ({ attempt: d.attempt, ok: d.ok, draft: d.draft, violations: (b.rejected.find(r => r.attempt === d.attempt)?.violations ?? []) })),
    facts: b.facts.map(f => [f.id, f.label, formatValue(f.value, f.unit) + (['pct_change', 'usd_change'].includes(f.unit) && f.value ? (f.value > 0 ? ' up' : ' down') : ''), f.unit, f.source, f.query]),
    run: run ? { id: run.execution_id, ms: run.ms, acting_for: run.acting_for, path: run.path } : null,
  };
});
for (const f of ['canvas.png', 'execution-retry.png', 'evaluation-run.png', 'mailpit.png', 'slack.png', 'archive-table.png']) {
  const src = path.join(root, 'docs', 'screenshots', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(site, 'img', f));
}
for (const f of ['og.png']) { const src = path.join(root, 'docs', f); if (fs.existsSync(src)) fs.copyFileSync(src, path.join(site, f)); }
const signature = fs.readFileSync(path.join(root, 'docs', 'signature.svg'), 'utf8').replace(/fill="#[0-9a-f]+"/gi, 'fill="currentColor"');

const title = 'n8n-weekly-brief: a Monday report where Claude never types a number';
const desc = 'An n8n workflow that builds a facts table from Shopify, Stripe, HubSpot, GA4 and the bank, has Claude write the weekly brief by citing fact ids, and rejects any number it cannot trace. 12 Mondays recorded.';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = n => `$${n.toFixed(3)}`;

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="n8n-weekly-brief">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${URL_BASE}"><meta property="og:image" content="${URL_BASE}og.png">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:image:alt" content="A weekly brief email where every number links to a footnote with its source query. Signed Isaiah Bjorklund.">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${URL_BASE}og.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>
:root{--bg:#111;--panel:#151515;--panel2:#0c0c0c;--line:#232323;--line2:#2e2e2e;--text:#ededed;--muted:rgba(237,237,237,.64);--soft:rgba(237,237,237,.42);
--accent:#ec5c13;--accent-soft:rgba(236,92,19,.13);--good:#4ade80;--good-soft:rgba(74,222,128,.12);--bad:#f87171;--bad-soft:rgba(248,113,113,.14);
--sans:'Geist',ui-sans-serif,system-ui,sans-serif;--mono:'Geist Mono',ui-monospace,Menlo,monospace}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 var(--sans);-webkit-font-smoothing:antialiased;font-feature-settings:"tnum" 1}
a{color:inherit}code{font:12.5px var(--mono)}
.wrap{max-width:1240px;margin:0 auto;padding:0 24px}
header{padding:36px 0 28px;display:grid;grid-template-columns:1fr auto;gap:24px;align-items:end}
.brand{font:500 12px var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--soft)}
h1{font-weight:600;font-size:clamp(30px,4.4vw,48px);line-height:1.04;letter-spacing:-.035em;margin:12px 0 14px;max-width:820px}
h1 em{font-style:normal;color:var(--accent)}
.lede{color:var(--muted);max-width:720px;margin:0}
.links{display:flex;gap:10px;flex-wrap:wrap;margin-top:20px}
.btn{display:inline-flex;align-items:center;gap:8px;height:38px;padding:0 14px;border-radius:8px;border:1px solid var(--line2);background:var(--panel);text-decoration:none;font-weight:500;font-size:14px}
.btn.primary{background:var(--accent);border-color:var(--accent);color:#fff6f0}.btn:hover{border-color:#444}
.sig{color:var(--text);width:190px;opacity:.92}.sig svg{width:100%;height:auto;display:block}
.stats{display:grid;grid-template-columns:repeat(5,1fr);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin:8px 0 36px}
.stat{padding:16px 18px;border-right:1px solid var(--line);background:var(--panel)}.stat:last-child{border-right:0}
.stat b{display:block;font-size:26px;font-weight:600;letter-spacing:-.02em}.stat span{color:var(--muted);font-size:13px;line-height:1.4;display:block;margin-top:2px}
.label{font:500 11px var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--soft);margin:0 0 12px}
h2{font-size:24px;letter-spacing:-.02em;margin:0 0 6px;font-weight:600}.sub{color:var(--muted);margin:0 0 18px;max-width:760px}
.viewer{display:grid;grid-template-columns:260px 1fr;gap:18px;margin-bottom:48px}
.weeks{display:flex;flex-direction:column;gap:6px}
.wk{all:unset;cursor:pointer;display:block;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--panel)}
.wk:hover{border-color:#3a3a3a}.wk:focus-visible,.tab:focus-visible,.btn:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.wk[aria-selected=true]{border-color:var(--accent);background:#1a1411}
.wk .d{font-weight:600;font-size:14px}.wk .s{color:var(--muted);font-size:12.5px;line-height:1.35;margin-top:2px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.chips{display:flex;gap:5px;flex-wrap:wrap;margin-top:6px}
.chip{font:500 10.5px var(--mono);letter-spacing:.04em;padding:2px 7px;border-radius:999px;background:#202020;color:var(--muted)}
.chip.a{background:var(--accent-soft);color:#f59a6a}.chip.r{background:var(--bad-soft);color:var(--bad)}
.pane{border:1px solid var(--line);border-radius:12px;background:var(--panel);overflow:hidden;min-width:0}
.tabs{display:flex;gap:2px;padding:8px;border-bottom:1px solid var(--line);background:var(--panel2);flex-wrap:wrap}
.tab{all:unset;cursor:pointer;padding:7px 12px;border-radius:7px;font-size:13.5px;color:var(--muted)}
.tab[aria-selected=true]{background:#222;color:var(--text)}
.meta{margin-left:auto;align-self:center;font:12px var(--mono);color:var(--soft);padding-right:6px}
.body{height:820px;overflow:auto}
iframe{width:100%;height:100%;border:0;background:#F1EEE8;display:block}
.attempt{padding:18px 20px;border-bottom:1px solid var(--line)}
.verdict{display:inline-flex;gap:8px;align-items:center;font:500 12px var(--mono);padding:3px 9px;border-radius:999px}
.verdict.ok{background:var(--good-soft);color:var(--good)}.verdict.no{background:var(--bad-soft);color:var(--bad)}
.viol{margin:10px 0 0;padding:0;list-style:none}.viol li{font-size:13.5px;color:var(--muted);padding:3px 0}.viol b{color:var(--bad);font-weight:500}
.sent{margin:12px 0 0;font-size:14.5px;line-height:1.65}.sent p{margin:0 0 6px}.sent .h{font:500 11px var(--mono);letter-spacing:.1em;text-transform:uppercase;color:var(--soft);margin:12px 0 4px}
.ref{font:12px var(--mono);color:#f59a6a;background:var(--accent-soft);padding:1px 5px;border-radius:5px;white-space:nowrap}
.typed{background:var(--bad-soft);color:var(--bad);border-bottom:1px solid var(--bad);padding:0 2px;border-radius:3px}
table{border-collapse:collapse;width:100%;font-size:13px}
th{position:sticky;top:0;background:var(--panel2);text-align:left;font:500 11px var(--mono);letter-spacing:.08em;text-transform:uppercase;color:var(--soft);padding:9px 12px;border-bottom:1px solid var(--line)}
td{padding:8px 12px;border-bottom:1px solid #1c1c1c;vertical-align:top}td.id{font:12px var(--mono);color:#f59a6a;white-space:nowrap}td.q{font:11.5px/1.45 var(--mono);color:var(--soft);word-break:break-word}td.v{white-space:nowrap;font-weight:500}
.path{padding:14px 20px;font:12.5px var(--mono)}.path div{display:grid;grid-template-columns:230px 70px 1fr;gap:10px;align-items:center;padding:3px 0}
.bar{height:6px;border-radius:3px;background:var(--accent);min-width:2px}.path .n{color:var(--muted)}
.shot{border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#000;margin:0 0 10px}.shot img{display:block;width:100%;height:auto}
.cap{color:var(--muted);font-size:13.5px;margin:0 0 40px}
.two{display:grid;grid-template-columns:1.25fr 1fr;gap:18px}
.how{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:0 0 44px}
.how div{border:1px solid var(--line);border-radius:12px;padding:16px;background:var(--panel)}.how b{display:block;margin-bottom:6px}.how p{margin:0;color:var(--muted);font-size:14px}
.how .k{font:500 11px var(--mono);color:var(--accent);letter-spacing:.1em}
footer{border-top:1px solid var(--line);padding:26px 0 48px;display:flex;justify-content:space-between;gap:20px;align-items:center;flex-wrap:wrap;color:var(--muted);font-size:13.5px}
footer .sig{width:150px}
@media (max-width:980px){.stats{grid-template-columns:repeat(2,1fr)}.stat{border-bottom:1px solid var(--line)}.viewer{grid-template-columns:1fr}.weeks{flex-direction:row;overflow-x:auto;padding-bottom:4px}.wk{min-width:200px}.two,.how{grid-template-columns:1fr}header{grid-template-columns:1fr}.path div{grid-template-columns:1fr 60px}.path .bar{display:none}}
@media (max-width:560px){.wrap{padding:0 16px}.stats{grid-template-columns:1fr}.body{height:640px}}
</style></head>
<body><div class="wrap">
<header><div>
<div class="brand">n8n-weekly-brief · open source · MIT</div>
<h1>A Monday report where Claude <em>never types a number</em>.</h1>
<p class="lede">An n8n workflow for a coffee roaster. Code builds a facts table from Shopify, Stripe, HubSpot, GA4 and the bank statement. Claude writes the brief by citing fact ids, and a checker rejects any draft with a number it can't trace, then sends one email per reader at 07:00 their time. Below are 12 Mondays recorded with <code>${esc(ev.model)}</code> through a real local n8n 3.4.4, on sample data, replayed with the clock set to each reader&rsquo;s 07:00.</p>
<div class="links"><a class="btn primary" href="${REPO}">View on GitHub</a><a class="btn" href="${REPO}/blob/main/workflows/weekly-brief.json">Workflow JSON</a><a class="btn" href="${REPO}/tree/main/executions">Recorded runs</a></div>
</div><div class="sig" title="Isaiah Bjorklund">${signature}</div></header>

<div class="stats">
<div class="stat"><b>${ev.numbers_cited_in_final_drafts} / ${ev.numbers_cited_in_final_drafts}</b><span>numbers in the sent briefs cited from the facts table; an audit of the sent text found no other</span></div>
<div class="stat"><b>${ev.first_drafts_rejected.replace(' of ', ' / ')}</b><span>first drafts sent back for a quantity typed in words; each passed on one retry</span></div>
<div class="stat"><b>${ev.planted_events_in_their_week.replace(' of ', ' / ')}</b><span>planted problems named in the week each crossed its threshold</span></div>
<div class="stat"><b>${money(ev.cost_usd_per_week)}</b><span>Claude cost per weekly brief (${ev.claude_calls} calls, ${money(ev.cost_usd_total)} total)</span></div>
<div class="stat"><b>${ev.deliveries_in_the_run_for_the_readers_0700.replace(' of ', ' / ')}</b><span>readers sent their brief in the run for their own Monday 07:00, across two DST changes</span></div>
</div>

<p class="label">The 12 recorded weeks</p>
<h2>Every brief as it was sent, and what the checker said</h2>
<p class="sub">Pick a week. <b>Email</b> is the HTML the readers got; every number links to a footnote with the query behind it. <b>Checker</b> shows Claude's drafts: citations in orange, anything typed in red. <b>Facts</b> is the table Claude wrote from. <b>Run</b> is the path through n8n.</p>
<div class="viewer">
<nav class="weeks" role="tablist" id="weeks"></nav>
<section class="pane"><div class="tabs" role="tablist" id="tabs">
<button class="tab" data-t="email" aria-selected="true">Email</button><button class="tab" data-t="checker">Checker</button><button class="tab" data-t="facts">Facts</button><button class="tab" data-t="run">Run</button><span class="meta" id="meta"></span>
</div><div class="body" id="body"></div></section>
</div>

<p class="label">How it works</p>
<div class="how">
<div><span class="k">01</span><b>Who is due?</b><p>The schedule fires hourly. A reader is due at 07:00 Monday in their own timezone, so DST is never a cron problem. The brief is written once, at the first reader's hour.</p></div>
<div><span class="k">02</span><b>Facts first</b><p>Code computes revenue, AOV, refunds, MRR, churn, pipeline, stalled deals, sessions and cash, each against the 4 weeks before, with the request and formula that made it.</p></div>
<div><span class="k">03</span><b>Claude cites</b><p>Claude gets the table and a JSON schema, and writes <code>{fact.id}</code> wherever a number goes. Code renders the value and a footnote.</p></div>
<div><span class="k">04</span><b>Code checks</b><p>Any typed number (in digits or words), unknown fact, wrong-way change or missed anomaly rejects the draft. One retry with the reasons, then a plain template.</p></div>
</div>

<p class="label">In n8n</p>
<div class="shot"><img src="img/execution-retry.png" alt="The n8n execution for the week of Oct 26: the first draft fails the number check, the loop runs Prompt and Claude again, and the second draft passes" loading="lazy"></div>
<p class="cap">The run for the week of Oct 26 in n8n 3.4.4, when a broken tag hid half the sessions. The first draft's subject said sessions "halved", a quantity no fact backs, so the checker sent it back once and the second draft passed. The logic in the Code nodes is <code>src/*.js</code>, inlined by the build script and unit-tested outside n8n.</p>
<div class="shot"><img src="img/evaluation-run.png" alt="The n8n Evaluation run over the 12 archived weeks" loading="lazy"></div>
<p class="cap">The 12 weeks as an n8n Evaluation: each archived brief scored for the planted problem, anomaly coverage, numbers the facts table can't account for, whether the first draft passed, and cost.</p>
<div class="two">
<div><div class="shot"><img src="img/mailpit.png" alt="The refund-spike brief in the Mailpit inbox" loading="lazy"></div><p class="cap">The refund-spike week as Maya received it (real SMTP to a local catcher).</p></div>
<div><div class="shot"><img src="img/slack.png" alt="The Slack-shaped channel stand-in with the weekly posts" loading="lazy"></div><p class="cap">The same brief, short form, in a Slack-shaped stand-in channel.</p></div>
</div>

<footer><div>Built by Isaiah Bjorklund · <a href="${REPO}">github.com/isaiahbjork/n8n-weekly-brief</a> · MIT. Hearthwood Coffee Roasters is a sample brand; its orders, subscriptions, deals, traffic and bank lines are generated sample data.</div><div class="sig">${signature}</div></footer>
</div>
<script id="data" type="application/json">${JSON.stringify(weeks).replace(/</g, '\\u003c')}</script>
<script>
const W = JSON.parse(document.getElementById('data').textContent);
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const day = iso => { const [, m, d] = iso.split('-').map(Number); return MONTHS[m - 1] + ' ' + d; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let cur = Math.max(0, W.findIndex(w => w.week === (location.hash.slice(1) || '2026-10-26'))), tab = 'email';
const weeksEl = document.getElementById('weeks');
W.forEach((w, i) => {
  const b = document.createElement('button');
  b.className = 'wk'; b.setAttribute('role', 'tab');
  const chips = w.tags.map(t => '<span class="chip a">' + esc(t) + '</span>').join('') + (w.attempts > 1 ? '<span class="chip r">retried</span>' : '');
  b.innerHTML = '<div class="d">Week of ' + day(w.week) + '</div><div class="s">' + esc(w.subject) + '</div>' + (chips ? '<div class="chips">' + chips + '</div>' : '');
  b.onclick = () => { cur = i; history.replaceState(null, '', '#' + w.week); render(); };
  weeksEl.appendChild(b);
});
document.querySelectorAll('.tab').forEach(t => t.onclick = () => { tab = t.dataset.t; render(); });
function marked(text, violations) {
  let h = esc(text);
  for (const v of violations) if (v.kind === 'typed_number' && v.found) h = h.split(esc(v.found)).join('<span class="typed">' + esc(v.found) + '</span>');
  return h.replace(/\\{([a-z0-9_.]+)\\}/gi, '<span class="ref">{$1}</span>');
}
function draftHtml(d, violations) {
  const p = (t, where) => '<p>' + marked(t, violations.filter(v => v.where === where || v.where.startsWith(where))) + '</p>';
  let h = '<div class="h">Subject</div>' + p(d.subject, 'subject') + '<div class="h">Headline</div>' + p(d.headline, 'headline');
  if (d.watch.length) h += '<div class="h">Needs attention</div>' + d.watch.map((w, i) => p(w.sentence, 'watch[' + i + '].sentence') + p('Next: ' + w.action, 'watch[' + i + '].action')).join('');
  for (const s of d.sections) h += '<div class="h">' + esc(s.heading) + '</div>' + s.sentences.map((t, j) => p(t, s.heading + '[' + j + ']')).join('');
  return h;
}
function render() {
  const w = W[cur];
  [...weeksEl.children].forEach((b, i) => b.setAttribute('aria-selected', i === cur));
  document.querySelectorAll('.tab').forEach(t => t.setAttribute('aria-selected', t.dataset.t === tab));
  document.getElementById('meta').textContent = (w.attempts > 1 ? 'passed on retry' : 'passed first time') + ' · $' + w.cost.toFixed(4) + ' · ' + (w.tokens[0] + w.tokens[1]).toLocaleString() + ' tokens';
  const body = document.getElementById('body');
  if (tab === 'email') body.innerHTML = '<iframe title="The brief for the week of ' + day(w.week) + '" src="briefs/' + w.week + '.html"></iframe>';
  if (tab === 'checker') body.innerHTML = w.drafts.map(d => '<div class="attempt"><span class="verdict ' + (d.ok ? 'ok">Draft ' + d.attempt + ': passed' : 'no">Draft ' + d.attempt + ': rejected') + '</span>' +
    (d.violations.length ? '<ul class="viol">' + d.violations.map(v => '<li><b>' + esc(v.found) + '</b> in ' + esc(v.where) + ': ' + esc(v.detail) + '</li>').join('') + '</ul>' : '') +
    '<div class="sent">' + draftHtml(d.draft, d.violations) + '</div></div>').join('');
  if (tab === 'facts') body.innerHTML = '<table><thead><tr><th>Fact</th><th>Value</th><th>Source and query</th></tr></thead><tbody>' +
    w.facts.map(f => '<tr><td class="id">' + esc(f[0]) + '</td><td class="v">' + esc(f[2]) + '</td><td><div>' + esc(f[1]) + ' · ' + esc(f[4]) + '</div><div class="q">' + esc(f[5]) + '</div></td></tr>').join('') + '</tbody></table>';
  if (tab === 'run') {
    const steps = (w.run?.path ?? []).map(s => { const m = /^(.*) \\((\\d+) ms\\)$/.exec(s); return { n: m[1], ms: +m[2] }; });
    const max = Math.max(...steps.map(s => s.ms), 1);
    body.innerHTML = '<div class="path"><div class="n" style="grid-template-columns:1fr">Execution #' + w.run.id + ', acting for ' + esc(w.run.acting_for) + ', ' + w.run.ms.toLocaleString() + ' ms end to end</div>' +
      steps.map(s => '<div><span>' + esc(s.n) + '</span><span class="n">' + s.ms + ' ms</span><span class="bar" style="width:' + Math.max(0.3, s.ms / max * 100) + '%"></span></div>').join('') + '</div>';
  }
}
addEventListener('hashchange', () => { const i = W.findIndex(w => w.week === location.hash.slice(1)); if (i >= 0 && i !== cur) { cur = i; render(); } });
render();
</script></body></html>
`;
fs.writeFileSync(path.join(site, 'index.html'), html);
fs.writeFileSync(path.join(site, '.nojekyll'), '');
console.log(`site/: ${weeks.length} weeks`);
