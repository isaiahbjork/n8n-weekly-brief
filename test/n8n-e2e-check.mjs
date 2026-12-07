// Checks what the n8n end-to-end run left behind: two archived briefs that went through the retry loop,
// six emails in Mailpit at 07:00 local (none repeated when the same hours run again), and two Slack posts.
import assert from 'node:assert/strict';
import { n8nClient, readEnv } from '../scripts/n8n-api.mjs';

const env = readEnv();
const n8n = await n8nClient();
const briefs = await n8n.rows((await n8n.tableByName('weekly_briefs')).id);
assert.deepEqual(briefs.map(b => b.week_start).sort(), ['2026-10-12', '2026-11-02']);
for (const b of briefs) {
  assert.equal(b.status, 'claude_after_retry', `${b.week_start}: the test writer's first draft should be rejected, the second sent`);
  assert.match(b.rejected, /typed_number/);
}
const mail = await (await fetch(`http://localhost:${process.env.MAILPIT_PORT_OVERRIDE ?? env.MAILPIT_PORT}/api/v1/messages`)).json();
assert.equal(mail.total, 6, 'three readers, two weeks, and no repeats');
const deliveries = await n8n.rows((await n8n.tableByName('brief_deliveries')).id);
assert.equal(deliveries.filter(d => / 07:00$/.test(d.local_time)).length, 6);
const slack = await (await fetch(`http://localhost:${process.env.STANDINS_PORT_OVERRIDE ?? env.STANDINS_PORT}/slack.json`)).json();
assert.equal(slack.length, 2);
console.log('n8n end to end: 2 briefs (each rejected once, then sent), 6 emails at 07:00 local, 2 Slack posts');
