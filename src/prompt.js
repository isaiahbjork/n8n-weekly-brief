// The request the "Write the brief" step sends to Claude: a system prompt, the facts table as data, and a
// JSON schema for the answer. Claude sees every value so it can judge what matters, but writes {fact.id}
// wherever a number goes; the renderer fills the numbers in. Inlined into the "Prompt" Code node.
import { formatValue } from './format.js';

export const MODEL = 'claude-sonnet-5-5';
export const SECTIONS = ['Sales', 'Subscriptions', 'Wholesale', 'Traffic', 'Cash'];

// USD per million tokens (input, output) for the cost line in the archive and the run log.
export const PRICES = { 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5], 'claude-opus-5-5': [4, 20] };

export function costUsd(model, usage = {}) {
  const [inP, outP] = PRICES[model] ?? [0, 0];
  const input = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) * 1.25 + (usage.cache_read_input_tokens ?? 0) * 0.05;
  return (input * inP + (usage.output_tokens ?? 0) * outP) / 1e6;
}

const SYSTEM = `You write the Monday brief for the owner of Hearthwood Coffee Roasters, a small-batch roaster in Asheville, NC that sells bags online, runs a coffee subscription and sells wholesale to cafes and shops.

The facts table holds every number you may use. It was computed in code from Shopify, Stripe, HubSpot, GA4 and the bank statement.

How numbers work in this brief:
- Never type a number. Every amount, count, percentage, date or duration goes in as a citation: the fact id in braces, like {sales.net}. The citation is replaced by the value from the table, formatted.
- Quantities in words are numbers too: "three weeks", "twice", "doubled", "a dozen". Cite the fact instead, or leave the number out.
- If a number you want is not in the table, do not compute it and do not estimate it. Say it without the number or leave it out.
- A change fact (unit pct_change) shows its size only, like "17%". Say which way it went in words, matching its direction: "net sales fell {sales.net.vs_base} against the 4-week average".
- Names in the table (products, deals, payees) may be written as they are.

What to write:
- subject: the email subject, under 70 characters, about the most important thing this week.
- headline: one sentence an owner can act on.
- watch: one entry for every flagged anomaly listed below, and only those. sentence says what happened and cites at least one of the anomaly's facts; action is one concrete next step for the owner. Order them by how much money is at stake.
- sections: Sales, Subscriptions, Wholesale, Traffic, Cash, in that order, each two or three short sentences on what moved and why it matters. Skip a section only if nothing in it is worth a sentence.

Write plainly, like a sharp operations manager who respects the owner's time. No greetings, no sign-off, no hype, no exclamation marks, no emoji. Do not repeat a number twice in the brief.`;

export const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['subject', 'headline', 'watch', 'sections'],
  properties: {
    subject: { type: 'string' },
    headline: { type: 'string' },
    watch: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['anomaly_id', 'sentence', 'action'],
        properties: { anomaly_id: { type: 'string' }, sentence: { type: 'string' }, action: { type: 'string' } },
      },
    },
    sections: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['heading', 'sentences'],
        properties: { heading: { type: 'string', enum: SECTIONS }, sentences: { type: 'array', items: { type: 'string' } } },
      },
    },
  },
};

/** What Claude sees for each fact: the display value, and for changes, which way they went. */
export function factsForPrompt(table) {
  return table.facts.map(f => {
    const row = { id: f.id, label: f.label, shows_as: formatValue(f.value, f.unit), unit: f.unit, source: f.source };
    if (f.unit === 'pct_change') row.direction = f.value > 0 ? 'up' : f.value < 0 ? 'down' : 'flat';
    return row;
  });
}

/**
 * The Messages API request body.
 * @param {object} table     buildFacts() output
 * @param {object} [retry]   {draft, violations} from the attempt the checker rejected
 */
export function buildRequest(table, { retry = null, model = MODEL } = {}) {
  const facts = JSON.stringify(factsForPrompt(table), null, 0).replace(/},{/g, '},\n{');
  const anomalies = table.anomalies.length
    ? table.anomalies.map(a => `- ${a.id}: ${a.title}. Its facts: ${a.facts.map(id => `{${id}}`).join(', ')}`).join('\n')
    : '- none this week (leave watch empty)';
  let text = `Week of ${table.week.start} to ${table.week.end} (${table.week.tz}).\n\n<facts>\n${facts}\n</facts>\n\nFlagged anomalies:\n${anomalies}\n\nWrite this week's brief.`;
  if (retry) {
    text += `\n\nYour previous draft was rejected by the number checker:\n${retry.violations}\n\n<previous_draft>\n${JSON.stringify(retry.draft)}\n</previous_draft>\n\nWrite the whole brief again, fixing every point above and keeping the rules.`;
  }
  return {
    model,
    max_tokens: 8000,
    system: SYSTEM,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
    messages: [{ role: 'user', content: text }],
  };
}

/** Pulls the draft out of a Messages API response; throws with the reason if there is none. */
export function parseResponse(res) {
  if (res?.type === 'error' || res?.error) throw new Error(`Claude API error: ${res.error?.message ?? JSON.stringify(res.error)}`);
  if (res.stop_reason === 'refusal') throw new Error('Claude declined to write this brief (stop_reason: refusal)');
  if (res.stop_reason === 'max_tokens') throw new Error('The brief hit max_tokens before it was complete');
  const text = (res.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Claude's answer was not the JSON the schema asks for: ${text.slice(0, 200)}`);
  }
}
