// Plays the 12 Mondays through the real workflow. For each week it calls "Run for a given time" at each
// recipient's 07:00 local (the hours the hourly schedule would have matched), oldest first, and waits for each
// run to finish. The first call of a week writes the brief; the later ones send the archived copy.
//   node scripts/run-weeks.mjs                       all 12 weeks (Sep 7 to Nov 23, 2026)
//   node scripts/run-weeks.mjs 2026-10-12 [...]      only these weeks
import fs from 'node:fs';
import path from 'node:path';
import { readEnv, root } from './n8n-api.mjs';
import { addDays, sendInstant } from '../src/time.js';

const env = readEnv();
const base = process.env.N8N_URL || `http://localhost:${process.env.N8N_PORT_OVERRIDE || env.N8N_PORT}`;
const recipients = JSON.parse(fs.readFileSync(path.join(root, 'data', 'recipients.json'), 'utf8'));
const FIRST = '2026-09-07';
const weeks = process.argv.slice(2).length ? process.argv.slice(2) : Array.from({ length: 12 }, (_, i) => addDays(FIRST, 7 * i));

const log = [];
for (const week of weeks) {
  const instants = [...new Set(recipients.map(r => sendInstant(week, r)))].sort((a, b) => a - b);
  for (const t of instants) {
    const now = new Date(t).toISOString();
    const started = Date.now();
    const r = await fetch(`${base}/webhook/weekly-brief/run`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-brief-token': env.BRIEF_RUN_TOKEN },
      body: JSON.stringify({ now }),
    });
    const text = await r.text();
    const ms = Date.now() - started;
    const who = recipients.filter(x => sendInstant(week, x) === t).map(x => `${x.name} (${x.timezone})`).join(', ');
    const line = { week, now, status: r.status, ms, due: who, response: text.slice(0, 300) };
    log.push(line);
    console.log(`${week}  ${now}  ${r.status}  ${String(ms).padStart(6)} ms  ${who}`);
    if (!r.ok) console.log('   ', text.slice(0, 500));
  }
}
const logFile = process.env.RUN_LOG ?? path.join(root, 'executions', 'run-weeks.log.json');
fs.mkdirSync(path.dirname(logFile), { recursive: true });
fs.writeFileSync(logFile, JSON.stringify(log, null, 2) + '\n');
if (log.some(l => l.status !== 200)) process.exit(1);
