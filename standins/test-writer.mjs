// TEST DOUBLE for Claude. Not an LLM: a few fixed rules that answer a Messages API request with a draft in the
// brief's JSON shape, so the workflow, the tests and CI run with no API key. On a first attempt in a week with
// a flagged anomaly it deliberately types one raw number ("about 3x normal"), so the retry path is exercised;
// on the retry it cites facts only. Recorded runs never use it (see RECORDED_RUN.md).
import { plainDraft } from '../src/template.js';

export const TEST_WRITER_MODEL = 'test-writer (rules, not an LLM)';

/** Rebuilds just enough of the facts table from the prompt text: ids, units, directions, anomalies. */
export function tableFromPrompt(text) {
  const m = /<facts>\n([\s\S]*?)\n<\/facts>/.exec(text);
  if (!m) throw new Error('test writer: no <facts> block in the request');
  const rows = JSON.parse(m[1]);
  const facts = rows.map(r => ({ id: r.id, unit: r.unit, value: r.unit === 'pct_change' ? (r.direction === 'up' ? 1 : r.direction === 'down' ? -1 : 0) : r.unit === 'text' ? r.shows_as : 1 }));
  const anomalies = [...text.matchAll(/^- (anomaly\.[\w.]+): (.+?)\. Its facts: (.+)$/gm)]
    .map(x => ({ id: x[1], title: x[2], facts: [...x[3].matchAll(/\{([\w.]+)\}/g)].map(y => y[1]) }));
  return { facts, anomalies };
}

export function writeBriefWithRules(body) {
  const text = body.messages.at(-1).content;
  const table = tableFromPrompt(typeof text === 'string' ? text : text.map(b => b.text).join(''));
  const draft = plainDraft(table);
  const isRetry = /previous draft was rejected/.test(text);
  if (!isRetry && draft.watch.length) draft.watch[0].sentence += ' That is about 3x normal.';
  const out = JSON.stringify(draft);
  return {
    id: `msg_testwriter_${Date.now()}`, type: 'message', role: 'assistant', model: TEST_WRITER_MODEL,
    content: [{ type: 'text', text: out }], stop_reason: 'end_turn', stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
  };
}
