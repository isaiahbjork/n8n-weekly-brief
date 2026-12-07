// The number checker. Claude writes sentences that cite facts as {fact.id}; this file decides whether a draft
// may be sent. It rejects a draft if any text outside a citation states a number, if a citation names a fact
// that does not exist, if a sentence says "rose" next to a change that fell (or the reverse), or if a flagged
// anomaly is missing or uncited. Inlined into the "Check numbers" Code node.

import { formatValue, CHANGE_UNITS } from './format.js';

const REF = /\{([a-z0-9_]+(?:\.[a-z0-9_]+)+)\}/gi;

// Spelled-out quantities count as numbers, including "both", "a couple", "half". Ordinal words (first, second,
// third) do not. "One" counts when it is a quantity ("one wholesale win"), not in "one of", "no one" or "one-off".
const NUMBER_WORDS = [
  'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty', 'forty', 'fifty',
  'sixty', 'seventy', 'eighty', 'ninety', 'hundred', 'hundreds', 'thousand', 'thousands', 'million', 'millions',
  'billion', 'dozen', 'dozens', 'twice', 'double', 'doubled', 'doubling', 'triple', 'tripled', 'tripling',
  'quadrupled', 'halved', 'half', 'both', 'pair', 'couple', 'zero', 'single', 'percent', 'percentage',
  'twofold', 'threefold', 'fourfold', 'fivefold', 'tenfold',
];
// Fractions: "a third", "by a quarter", "two fifths" (but not "the third week").
const FRACTION = '(?:\\b(?:a|one|two|three)\\s+(?:third|quarter|fifth|tenth)s?\\b)';
const NUMBER_WORD_RE = new RegExp(`${FRACTION}|\\b(${NUMBER_WORDS.join('|')})\\b|(?<!\\b(?:no|any|every|some|each|this|that|which)\\s)\\bone\\b(?!\\s+of\\b|-|\\s+another\\b)`, 'gi');
const DIGIT_RE = /[$€£]?\d[\d,.:/%]*(?:[-–](?:\d[\d,.]*|[a-z]+))?/gi;

// The report's comparison window is part of its method (named in the email's footer), not a fact about the
// business, so it may be written out: "the 4-week average", "over the last four weeks".
export const METHOD_PHRASES = ['4-week', 'four-week', '4 weeks', 'four weeks'];

const UP = new Set(['rose', 'rise', 'rises', 'rising', 'up', 'increase', 'increased', 'increasing', 'grew', 'grow', 'growing', 'higher',
  'above', 'jumped', 'jump', 'climbed', 'climb', 'gained', 'gain', 'ahead', 'more', 'better', 'improved', 'improving', 'surged', 'surge',
  'rebounded', 'recovered', 'spiked', 'spike', 'soared', 'added', 'over', 'beat', 'outpaced', 'expanded', 'strengthened']);
const DOWN = new Set(['fell', 'fall', 'falls', 'falling', 'down', 'decrease', 'decreased', 'decreasing', 'dropped', 'drop', 'declined',
  'decline', 'lower', 'below', 'slipped', 'slid', 'less', 'fewer', 'shrank', 'behind', 'lost', 'worse', 'off', 'dipped', 'dip', 'sank',
  'sunk', 'eased', 'tumbled', 'under', 'slumped', 'slump', 'softened', 'weakened', 'worsened', 'shed', 'contracted', 'plunged', 'cut', 'trailed']);

/** Numbers written in plain text, in digits or words: [{found, kind: 'digits' | 'words'}]. */
export function findNumbers(text) {
  return [
    ...[...text.matchAll(DIGIT_RE)].map(m => ({ found: m[0].trim().replace(/[.,]$/, ''), kind: 'digits', index: m.index })),
    ...[...text.matchAll(NUMBER_WORD_RE)].map(m => ({ found: m[0], kind: 'words', index: m.index })),
  ].sort((a, b) => a.index - b.index);
}

/** Every string in a draft, with where it sits (for error messages). */
export function draftStrings(draft) {
  const out = [];
  const push = (where, text) => { if (typeof text === 'string') out.push({ where, text }); };
  push('subject', draft.subject);
  push('headline', draft.headline);
  (draft.watch ?? []).forEach((w, i) => { push(`watch[${i}].sentence`, w.sentence); push(`watch[${i}].action`, w.action); });
  (draft.sections ?? []).forEach((s, i) => (s.sentences ?? []).forEach((t, j) => push(`${s.heading ?? 'section ' + i}[${j}]`, t)));
  return out;
}

/** The literal text of a sentence with citations and allowed names blanked out (same length, so offsets hold). */
export function literalText(text, allowed) {
  let t = text.replace(REF, m => ' '.repeat(m.length));
  for (const phrase of allowed) {
    if (!phrase) continue;
    let i = t.toLowerCase().indexOf(phrase.toLowerCase());
    while (i >= 0) {
      t = t.slice(0, i) + ' '.repeat(phrase.length) + t.slice(i + phrase.length);
      i = t.toLowerCase().indexOf(phrase.toLowerCase(), i + phrase.length);
    }
  }
  return t;
}

const words = s => s.toLowerCase().match(/[a-z]+/g) ?? [];

/** Which way a sentence says a cited change went: 'up', 'down' or null (it makes no claim). */
export function claimedDirection(text, refIndex, refLength) {
  const masked = text.replace(REF, m => ' '.repeat(m.length)); // fact ids contain dots; keep them out of clause breaks
  const clauseStart = Math.max(masked.lastIndexOf('.', refIndex), masked.lastIndexOf(';', refIndex), masked.lastIndexOf(',', refIndex), -1) + 1;
  // The verb before the citation decides ("fell {x} more than expected"); words after it only when there is none
  // ("{x} lower than the average").
  const before = words(masked.slice(clauseStart, refIndex)).slice(-6).reverse();
  const after = words(masked.slice(refIndex + refLength).split(/[.;,]/)[0]).slice(0, 3);
  for (const w of [...before, ...after]) {
    if (UP.has(w)) return 'up';
    if (DOWN.has(w)) return 'down';
  }
  return null;
}

/**
 * @param {object} draft      {subject, headline, watch: [{anomaly_id, sentence, action}], sections: [{heading, sentences}]}
 * @param {object} table      the output of buildFacts(): {facts, anomalies}
 * @returns {{ok: boolean, violations: object[], cited: string[]}}
 */
export function checkDraft(draft, table) {
  const byId = new Map(table.facts.map(f => [f.id, f]));
  // Names may contain digits ("GA4", a deal called "Q4 order"): text facts and the source systems' names.
  const names = [...table.facts.filter(f => f.unit === 'text').map(f => String(f.value)), ...table.facts.map(f => f.source.split(' ')[0])];
  const allowed = [...new Set([...names, ...METHOD_PHRASES])].sort((a, b) => b.length - a.length);
  const violations = [];
  const cited = new Set();

  for (const { where, text } of draftStrings(draft)) {
    for (const m of text.matchAll(REF)) {
      const fact = byId.get(m[1]);
      if (!fact) { violations.push({ kind: 'unknown_fact', where, found: m[0], detail: `there is no fact with id ${m[1]}` }); continue; }
      cited.add(fact.id);
      if (CHANGE_UNITS.includes(fact.unit) && fact.value !== 0) {
        const said = claimedDirection(text, m.index, m[0].length);
        const is = fact.value > 0 ? 'up' : 'down';
        if (said && said !== is) violations.push({ kind: 'wrong_direction', where, found: m[0], detail: `the sentence says ${said}, but ${fact.id} went ${is}` });
      }
    }
    for (const n of findNumbers(literalText(text, allowed))) {
      const same = n.kind === 'digits' ? table.facts.filter(f => f.unit !== 'text' && formatValue(f.value, f.unit) === n.found).map(f => `{${f.id}}`) : [];
      const detail = n.kind === 'words' ? 'a quantity in words; cite a fact or reword without it'
        : same.length ? `typed instead of cited; cite ${same.slice(0, 3).join(' or ')}` : 'a number that is not in the facts table; cite a fact or reword without it';
      violations.push({ kind: 'typed_number', where, found: n.found, detail });
    }
  }

  const anomalyIds = new Set(table.anomalies.map(a => a.id));
  const watched = new Map((draft.watch ?? []).map(w => [w.anomaly_id, w]));
  for (const w of draft.watch ?? []) {
    if (!anomalyIds.has(w.anomaly_id)) violations.push({ kind: 'unknown_anomaly', where: 'watch', found: w.anomaly_id, detail: 'not one of this week\'s flagged anomalies' });
  }
  for (const a of table.anomalies) {
    const w = watched.get(a.id);
    if (!w) { violations.push({ kind: 'missed_anomaly', where: 'watch', found: a.id, detail: `flagged this week (${a.title}) but not in the brief` }); continue; }
    const refs = [...`${w.sentence} ${w.action}`.matchAll(REF)].map(m => m[1]);
    if (!refs.some(id => a.facts.includes(id))) violations.push({ kind: 'uncited_anomaly', where: 'watch', found: a.id, detail: `cite at least one of: ${a.facts.join(', ')}` });
  }

  return { ok: violations.length === 0, violations, cited: [...cited] };
}

/** One line per violation, for the retry prompt and the run log. */
export function describeViolations(violations) {
  return violations.map(v => `- ${v.where}: "${v.found}" (${v.kind}): ${v.detail}`).join('\n');
}
