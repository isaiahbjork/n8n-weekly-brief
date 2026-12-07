// Screenshots of the running stack for the README and the site: the n8n canvas, the execution where the
// checker rejected a draft, the archive Data Table, an email in Mailpit and the Slack-shaped channel.
//   npm i --no-save playwright-core && npx playwright install chromium   (or set CHROMIUM_PATH)
//   node scripts/screenshots.mjs
import fs from 'node:fs';
import path from 'node:path';
import { n8nClient, readEnv, root } from './n8n-api.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE ?? 'playwright-core');
const env = readEnv();
const out = path.join(root, 'docs', 'screenshots');
fs.mkdirSync(out, { recursive: true });
const n8n = await n8nClient();
const wf = (await n8n.api('GET', '/workflows')).find(w => w.name === 'Hearthwood · Weekly brief');
const runs = JSON.parse(fs.readFileSync(path.join(root, 'executions', 'executions.json'), 'utf8'));
const retried = runs.find(r => r.week_start === '2026-10-26' && r.brief); // the first draft's subject said sessions "halved"
const archive = await n8n.tableByName('weekly_briefs');

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const base = `http://localhost:${env.N8N_PORT}`;
await page.goto(`${base}/signin`);
await page.fill('input[type=email], input[name=email], input[name=emailOrLdapLoginId]', env.N8N_OWNER_EMAIL);
await page.fill('input[type=password]', env.N8N_OWNER_PASSWORD);
await page.keyboard.press('Enter');
await page.waitForURL(u => !/signin/.test(String(u)), { timeout: 15000 });

const tidy = async () => {
  await page.waitForTimeout(2500);
  // close n8n's "Production checklist" and any toast so they don't cover the canvas
  await page.evaluate(() => {
    document.querySelectorAll('[class*="checklist" i] button[aria-label*="close" i], .el-notification__closeBtn').forEach(b => b.click());
  });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
};
// n8n's "Production checklist" opens as a popover over the canvas and the run list
const hidePanels = () => page.addStyleTag({ content: '[class*="popoverContent"]{display:none!important}' });
const canvasReady = () => page.waitForSelector('.vue-flow__node', { timeout: 20000 }).then(() => page.waitForTimeout(1200));

await page.goto(`${base}/workflow/${wf.id}`);
await tidy(); await hidePanels(); await canvasReady();
await page.keyboard.press('Shift+1');
await page.waitForTimeout(800);
await page.screenshot({ path: path.join(out, 'canvas.png') });

await page.goto(`${base}/workflow/${wf.id}/executions/${retried.execution_id}`);
await tidy(); await hidePanels(); await canvasReady();
await page.screenshot({ path: path.join(out, 'execution-retry.png') });

// the n8n Evaluation over the 12 archived weeks
const evalWf = (await n8n.api('GET', '/workflows')).find(w => w.name === 'Hearthwood · Weekly brief evaluation');
await page.setViewportSize({ width: 1900, height: 1000 });
await page.goto(`${base}/workflow/${evalWf.id}/evaluation`);
await tidy(); await hidePanels();
await page.waitForTimeout(1500);
try { // chart the metric that matters: numbers in the sent text that the facts table can't account for
  await page.locator('.el-select, [class*="select" i]').first().click();
  await page.getByText('untraced_numbers', { exact: true }).last().click();
  await page.waitForTimeout(800);
} catch {}
await page.screenshot({ path: path.join(out, 'evaluation.png') });
try { // one run, week by week
  await page.getByText('#2', { exact: true }).first().click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(out, 'evaluation-run.png') });
} catch {}
await page.setViewportSize({ width: 1600, height: 1000 });

await page.goto(`${base}/projects/${n8n.project.id}/datatables/${archive.id}`);
await tidy();
await page.screenshot({ path: path.join(out, 'archive-table.png') });

// Mailpit: the refund-spike week as Maya received it
const mp = `http://localhost:${env.MAILPIT_PORT}`;
const list = await (await fetch(`${mp}/api/v1/search?query=${encodeURIComponent('to:maya@hearthwood.example subject:Kenya')}`)).json();
const msg = list.messages[0];
await ctx.setDefaultTimeout(15000);
await page.setViewportSize({ width: 1400, height: 1000 });
await page.goto(`${mp}/view/${msg.ID}`);
await page.waitForTimeout(2000);
await page.screenshot({ path: path.join(out, 'mailpit.png') });
await page.goto(mp);
await page.waitForTimeout(1500);
await page.screenshot({ path: path.join(out, 'mailpit-inbox.png') });

await page.setViewportSize({ width: 1000, height: 900 });
await page.goto(`http://localhost:${env.STANDINS_PORT}/slack`);
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(out, 'slack.png') });

await browser.close();
console.log(fs.readdirSync(out).join('\n'));
