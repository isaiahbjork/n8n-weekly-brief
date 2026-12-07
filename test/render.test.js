import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WEEKS, factsFor, recorded } from './helpers.js';
import { renderBrief } from '../src/render.js';
import { formatValue } from '../src/format.js';

test('every number in a recorded brief\'s sentences is a footnoted fact value', () => {
  for (const w of WEEKS) {
    const t = factsFor(w);
    const { draft } = recorded(w).drafts.at(-1);
    const out = renderBrief(draft, t, { status: 'claude' });
    const shown = [...new Set(out.footnotes.map(n => n.display))].sort((a, b) => b.length - a.length);
    const names = t.facts.filter(f => f.unit === 'text').map(f => String(f.value));
    const lines = out.text.split('WHERE EVERY NUMBER COMES FROM')[0].split('\n').slice(2); // skip the header line
    for (const line of lines) {
      // blank out every footnoted value, every name, and the report's own window; nothing numeric may remain
      const rest = [...shown, ...names, 'GA4', '4-week', '4 weeks'].reduce((s, x) => s.split(x).join(' '), line);
      assert.doesNotMatch(rest, /\d/, `${w}: a number in "${line}" is not a footnoted value`);
    }
  }
});

test('footnotes are numbered in reading order and each names its source and query', () => {
  const t = factsFor('2026-11-02');
  const out = renderBrief(recorded('2026-11-02').drafts.at(-1).draft, t, { status: 'claude', model: 'claude-sonnet-5-5' });
  const draft = recorded('2026-11-02').drafts.at(-1).draft;
  const firstInHeadline = [...draft.headline.matchAll(/\{([a-z0-9_.]+)\}/g)].map(m => m[1]).find(id => t.facts.find(f => f.id === id).unit !== 'text');
  assert.equal(out.footnotes[0].id, firstInHeadline ?? 'sales.net');
  out.footnotes.forEach((n, i) => {
    assert.ok(out.html.includes(`id="f${i + 1}"`));
    assert.ok(n.source && n.query);
    assert.equal(n.display, formatValue(t.facts.find(f => f.id === n.id).value, t.facts.find(f => f.id === n.id).unit));
  });
  assert.ok(out.html.includes('<!--RECIPIENT-->'), 'delivery fills in the recipient line');
});

test('rendering refuses a citation the checker would have caught', () => {
  assert.throws(() => renderBrief({ subject: 'x', headline: '{sales.nope}', watch: [], sections: [] }, factsFor('2026-09-07')), /unknown fact sales\.nope/);
});
