// The README's headline numbers must be the ones scripts/eval.mjs computes from the recorded run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { root } from './helpers.js';

test('the README quotes the recorded run as eval.json scores it', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const ev = JSON.parse(fs.readFileSync(path.join(root, 'executions', 'eval.json'), 'utf8'));
  const n = ev.numbers_cited_in_final_drafts;
  assert.ok(readme.includes(`${n} numbers in the sent briefs, all ${n} cited`), 'numbers cited');
  assert.ok(readme.includes(`rejected ${ev.first_drafts_rejected} first drafts`), 'first drafts rejected');
  assert.ok(readme.includes(`$${ev.cost_usd_per_week.toFixed(3)} a week`), 'cost per week');
  assert.equal(ev.sent_texts_with_an_untraced_number.split(' ')[0], '0');
  assert.ok(readme.includes(`All ${ev.planted_events_in_their_week.split(' of ')[0]} planted problems`), 'planted');
});
