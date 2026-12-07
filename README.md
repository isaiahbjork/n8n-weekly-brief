# n8n-weekly-brief

A Monday business brief written by Claude in n8n, where every number comes from a facts table built in code and a checker rejects any draft with a number it can't trace.

<p align="center"><img src="docs/brief.gif" width="900" alt="The facts for the week of Oct 26, when a broken tracking tag hid half the sessions; Claude's first draft says sessions 'halved' and the checker rejects it; the second draft's citations render as numbers with footnotes."></p>

**[Open the 12 recorded weeks](https://isaiahbjork.github.io/n8n-weekly-brief/)** (every email as sent, the drafts and what the checker said; no sign-in) · [Workflow JSON](workflows/weekly-brief.json) · [Recorded executions](executions/)

Recorded through a real local n8n 3.4.4 with `claude-sonnet-5-5`, 12 Mondays of sample data for a coffee roaster: **315 numbers in the sent briefs, all 315 cited from the facts table**, and an audit of the sent text found no other number in any of them. The checker rejected 7 of 12 first drafts, each for a quantity typed in words ("two deals", "one wholesale win", "halved"), and all 7 passed on one retry. All 3 planted problems were named in the week each crossed its threshold, every reader was sent their brief in the run for their own Monday 07:00 (London, New York and Phoenix, across two DST changes), and Claude cost $0.027 a week.

- **Facts first.** Code nodes pull the week and the four weeks before from Shopify, Stripe, HubSpot, GA4 and the bank's CSV export, and compute revenue, orders, AOV, refunds, MRR, churn, the open pipeline and proposals, stalled deals, sessions, conversion and cash. Each fact has an id, a value, a unit, a source and the query that made it. Anomalies are flagged in code too.
- **Claude cites, code writes the numbers.** Claude gets the table and a JSON schema and writes `{sales.net}` wherever a number goes. The renderer fills in the value and links it to a footnote naming its source and query.
- **A checker that rejects, not a prompt that asks.** A typed number (in digits, words or fractions), a citation of a fact that doesn't exist, "rose" next to a change that fell, or a flagged anomaly left out sends the draft back once with the reasons. A second failure, or Claude being down, sends a plain template instead, labeled with the reason and reported in Slack.
- **07:00 Monday where each reader is.** The schedule fires hourly and a Code node decides who is due, so London, New York and Phoenix each get it at 07:00 local through both DST changes. A missed hour catches up at the next one, and a delivery log stops repeats. The brief is written once, at the first reader's hour, and archived; later readers get the same one.
- **Scored in n8n.** The 12 recorded weeks are an n8n Evaluations dataset; a second workflow scores each archived brief (planted problem named, anomalies covered, untraced numbers, first draft passed, cost) and n8n charts the runs.

## Quickstart

Node 20+ and Docker. No API key needed: without one, Claude is replaced by a rules-based test writer (below).

```sh
git clone https://github.com/isaiahbjork/n8n-weekly-brief && cd n8n-weekly-brief
node standins/server.mjs &                     # Shopify, Stripe, HubSpot, GA4, bank and Slack stand-ins
./scripts/up.sh && node scripts/provision.mjs && node scripts/run-weeks.mjs
```

That starts n8n 3.4.4 and Mailpit, imports the brief, its error-alert workflow and the evaluation workflow, and plays the 12 Mondays through the brief. The emails are at http://localhost:47725, the Slack-shaped channel at http://localhost:47710/slack, and the runs in n8n at http://localhost:47678 (owner login in `.env.example`). `node scripts/run-evaluation.mjs` then runs the n8n Evaluation over the archived weeks. `npm test` runs the unit and end-to-end tests without Docker; `bash test/n8n.e2e.sh` runs two Mondays inside a throwaway n8n, then the same hours again to check nothing is sent twice, as CI does.

To use Claude, put `ANTHROPIC_API_KEY=...` in a file outside the repo and start n8n with it: `ANTHROPIC_ENV_FILE=/path/to/anthropic.env ./scripts/up.sh`. The key goes into the container's environment and nowhere else; the workflow reads it as `$env.ANTHROPIC_API_KEY`.

## How it works

```mermaid
flowchart LR
  T["Every hour<br/>(or Run for a given time)"] --> D{"Who is due now?<br/>07:00 Monday, reader's tz"}
  D -->|nobody| X["stop"]
  D --> A{"Written already<br/>this week?"}
  A -->|yes| E
  A -->|no| S["Shopify · Stripe · HubSpot<br/>GA4 · bank CSV"]
  S --> F["Build facts<br/>src/facts.js"]
  F --> P["Prompt + Claude<br/>JSON schema, {fact.id} citations"]
  P --> C{"Check numbers<br/>src/checker.js"}
  C -->|rejected, first time| P
  C -->|rejected twice, or API down| TPL["Plain template"]
  C -->|passed| R["Render<br/>src/render.js"]
  TPL --> R
  R --> AR[("Archive<br/>Data Table")]
  R --> SL["Slack post"]
  R --> E["One email per reader<br/>SMTP"] --> L[("Delivery log")]
```

The brief is 33 nodes ([`workflows/weekly-brief.json`](workflows/weekly-brief.json)); a failure anywhere runs [`error-alert.json`](workflows/error-alert.json), which posts the node and the error to Slack (`provision.mjs` sets it as the brief's error workflow; if you import the JSON by hand, set it under the workflow's settings), and [`weekly-brief-evaluation.json`](workflows/weekly-brief-evaluation.json) is the n8n Evaluation. All three are generated by [`scripts/build-workflow.mjs`](scripts/build-workflow.mjs), which inlines the modules in `src/` into the Code nodes, so the tests and the workflows run the same code.

| File | What it does |
|---|---|
| [`src/time.js`](src/time.js) | Reporting weeks in the business's timezone (167, 168 or 169 hours), and which readers are due: Monday, 07:00 or later their time, not yet in the delivery log. |
| [`src/facts.js`](src/facts.js) | The facts table and the anomaly flags, from the raw API responses. |
| [`src/prompt.js`](src/prompt.js) | The system prompt, the facts as data, the JSON schema, the retry message, cost per call. |
| [`src/checker.js`](src/checker.js) | The number checker. |
| [`src/render.js`](src/render.js) | The HTML and text email, the Slack text and the footnotes. |
| [`src/template.js`](src/template.js) | The plain brief for when Claude's drafts fail or the API is down; it goes through the checker too. |
| [`src/audit.js`](src/audit.js) | The audit of the sent text: anything numeric left after blanking every value the facts table can render. |
| [`src/config.js`](src/config.js) | The business: name, description, timezone, sender. |
| [`standins/`](standins/) | Local stand-ins with the real request and response shapes, and the test writer. |

## Why it's built this way

**Claude never sees a blank where a number goes, and never fills one.** Reporting clients ask one question first: how do you stop the AI from inventing numbers? Asking it nicely in the prompt doesn't settle that. Here the model writes `{sales.net.vs_base}` and code writes "17%", so a number in the email is either the table's value or the draft didn't go out. Claude still sees every value, so it can judge what matters and which way things moved.

**The checker is strict, and its strictness was tuned on real drafts.** Words count as numbers, "one", "both" and "half" included: in the recorded run Claude wrote "two wholesale deals lost", "one wholesale win", "a single order" and "sessions halved". Each was true, and each was typed rather than cited, so the checker sent it back; the second drafts dropped the word or cited the fact. Ordinals ("first"), names that contain digits, "one of" and "no one", and the report's own "4-week" window are allowed. An earlier recording found a false positive, "GA4" read as a number; source names are allowed now, and that recording's rejected drafts are test fixtures ([`test/fixtures`](test/fixtures/first-recording-rejections.json)) so it stays fixed and the real catches stay caught. A code review of a later recording found the opposite: "one" and "both" had got through, so they count now, and `src/audit.js` checks the sent text independently of the checker.

**Changes carry no sign; the sentence says which way, and the checker holds it to that.** A change renders as "17%" or "$396", and the checker reads the verb before the citation (or, if there is none, the word after it): "net sales rose {sales.net.vs_base}" is rejected when net sales fell, and so is "MRR rose {subs.mrr.change_4w}" when MRR fell.

**Every flagged anomaly must be in the brief, with one of its facts.** The refund spike, the tracking gap and the stalled deal are found by code, not by Claude. If a draft leaves one out, it goes back. The plain template goes through the same checker, and a test trips every kind of anomaly on purpose to make sure it passes.

**A week is only what was known on its Monday.** Every fact is computed from timestamps inside its window: refunds by their own date, subscription state from `created` and `canceled_at`, deal stages from HubSpot's stage history. A test cuts every source off at the end of the week and checks the facts come out identical.

**Baselines skip the weeks they would distort.** A broken tracking tag undercounts sessions, so the week it is fixed would look like a traffic spike against the four weeks before. Baseline weeks whose orders per session are more than 1.5 times the lowest of the four are left out of the traffic average, and a reported refund spike is left out of the refund average. The query in each footnote says when weeks were left out.

**Written once, delivered at each reader's 07:00, never twice.** A cron in one timezone can't hit 07:00 for readers in three, through DST. The hourly schedule plus a "who is due" check can. A reader stays due from 07:00 their Monday until the delivery log has them, so an n8n restart at 07:00 costs an hour, not a week, and a retried execution or a backfill alongside the schedule doesn't send twice. The archive Data Table means the second and third readers get the same brief without another Claude call. If anything fails, the error workflow posts the node and the message to Slack. If one reader's email fails, the others are logged and sent, the failure is posted to Slack, and that reader is retried next hour. If the brief goes out as the plain template, Slack hears why: two rejected drafts, or the Claude API down.

**Paging that works against the real APIs, and fails loudly at its cap.** n8n re-sends a node's query parameters on every page, and Shopify refuses a `page_info` cursor sent with filters, so orders are paged with `since_id` (the Shopify stand-in refuses the combination too). Stripe pages with `starting_after`, HubSpot with `after`. If a source still has pages left when the node's page cap is reached, Build facts stops with an error rather than report a short count.

## The recorded run

[`executions/`](executions/) holds what n8n did: [`executions.json`](executions/executions.json) (36 runs, each with its path through the nodes and per-node milliseconds), each week's email and drafts in [`briefs/`](executions/briefs), the delivery log, [`eval.json`](executions/eval.json) and the n8n Evaluation run ([`n8n-evaluation.json`](executions/n8n-evaluation.json)). The 12 Mondays were replayed through the "Run for a given time" trigger with the clock set to each reader's 07:00, the hours the hourly schedule matches; everything after the trigger is the schedule's path. `node scripts/eval.mjs` recomputes the numbers above from those files, and CI runs it and fails if they change.

| Week | Flagged | Subject Claude wrote | Checker | Cost |
|---|---|---|---|---|
| Sep 7 | | Quiet week: sales up, Laurel Park Cafe won | passed | $0.015 |
| Sep 14 | | Quiet week: sales flat, wholesale deals lost | rejected "two"; passed on retry | $0.036 |
| Sep 21 | | Net sales up 18%, but cancellations are climbing | rejected "doubled", "One"; passed on retry | $0.033 |
| Sep 28 | | Quiet week: sales and traffic slipped, a wholesale win landed | rejected "one"; passed on retry | $0.030 |
| Oct 5 | | Quiet week: sales flat, new subscriptions well ahead of pace | rejected "single", "one"; passed on retry | $0.032 |
| Oct 12 | refund spike | Refunds spiked on Kenya Nyeri Gatomboya AA, cutting net sales | passed | $0.016 |
| Oct 19 | | Net sales up 18% and Riverside Hotel signed | rejected "two"; passed on retry | $0.030 |
| Oct 26 | tracking gap | Sessions fell but orders rose: check GA4 tracking | rejected "halved"; passed on retry | $0.039 |
| Nov 2 | stalled deal, tracking gap | Co-op deal stalled; traffic dip looks like a tracking gap | rejected "two"; passed on retry | $0.041 |
| Nov 9 | stalled deal | Blue Ridge Co-op proposal has gone quiet; cancellations up | passed | $0.018 |
| Nov 16 | stalled deal | Blue Ridge Food Co-op proposal has gone quiet | passed | $0.019 |
| Nov 23 | stalled deal | Blue Ridge Co-op proposal has gone quiet; sales up on the week | passed | $0.018 |

19 Claude calls, 89K input and 15K output tokens, $0.33 in all; a brief takes about 10 seconds to write, 15 with a retry. Details, and what each earlier recording caught, in [RECORDED_RUN.md](RECORDED_RUN.md).

<p align="center"><img src="docs/screenshots/evaluation-run.png" width="820" alt="The n8n Evaluation run over the 12 archived weeks: planted problem named 1, anomalies covered 1, untraced numbers 0, first draft passed 0.42, cost 0.027 dollars per week"></p>

## What is real and what is a stand-in

Real: n8n 3.4.4 and every node in the workflows, the Data Tables (recipients, archive, delivery log, evaluation dataset), n8n Evaluations, the schedule logic, Claude, SMTP to Mailpit (a local mail catcher), and the product catalog, which was read from the Hearthwood dev store on Shopify.

| Service | Stand-in in `standins/server.mjs` | To go live |
|---|---|---|
| Shopify Admin API (orders) | the REST `orders.json` shape, with `since_id`, `updated_at_min`, `created_at_max`, and refunds | `SHOPIFY_API_BASE=https://<shop>.myshopify.com`, a custom app token with `read_orders` |
| Stripe (subscriptions) | `/v1/subscriptions` list shape with `starting_after` and `created[lte]` | `STRIPE_API_BASE=https://api.stripe.com`, a restricted key with read access to subscriptions |
| HubSpot (deals) | CRM v3 deals with `propertiesWithHistory=dealstage` | `HUBSPOT_API_BASE=https://api.hubapi.com`, a private app token with `crm.objects.deals.read` |
| GA4 (sessions) | the Data API `runReport` shape | `GA4_API_BASE=https://analyticsdata.googleapis.com`, or swap the node's header for n8n's Google credential |
| Bank (CSV export) | a statement CSV at a URL | wherever your bank export lands (a URL, Drive or S3) |
| Slack | an incoming-webhook endpoint that renders a channel page | `SLACK_WEBHOOK_URL` |
| SMTP | Mailpit | the "Mailpit SMTP (local)" credential pointed at Postmark, SES or Google Workspace |

The sample data (`data/`, made by `scripts/make-sample-data.mjs`, seeded) is 16 weeks of orders, subscriptions, deals, traffic and bank lines for Hearthwood Coffee Roasters, a sample brand, with three planted problems: a bad batch refunded in the week of Oct 12, a tracking tag broken from Oct 26 to Nov 9, and a wholesale proposal untouched since Oct 13.

The **test writer** (`standins/test-writer.mjs`) answers the Messages API when no key is set, so the tests and the n8n end-to-end run work without one. It is a few fixed rules, not an LLM: in a week with an anomaly its first draft types a number on purpose, so the retry path runs. The recorded run above never used it.

## Make and Zapier

[make-zapier.md](make-zapier.md) maps each node. Short version: the schedule, the data store, the API calls, Slack and email map; the facts, the checker and the renderer are code, which Code by Zapier can host and Make needs a small function for; the retry loop has to be written out twice.

## Limits

- The data is sample data from stand-ins with the real APIs' shapes. The paging and filters follow each API's documentation and are exercised against the stand-ins, not against live Shopify, Stripe, HubSpot or GA4 accounts.
- The recorded Mondays were replayed with the clock set to each reader's 07:00 rather than waited for; the schedule trigger itself is n8n's.
- The checker checks numbers, citations, the direction of changes and anomaly coverage. It does not check every qualitative claim: "conversion held" next to a citation isn't compared with the baseline, and "no deals" or "none" isn't treated as a number. It errs strict: "the next one" (a pronoun) is flagged and reworded on the retry.
- Twelve weeks is a small sample. Seven of twelve first drafts typing a quantity in words is what this prompt did on this data; the point of the checker is that the rate doesn't change what gets sent, only what it costs (a retry is about $0.02).
- Anomaly thresholds (3x the refund baseline, sessions down 35% with orders holding, 21 days without a stage change, $1,000 to a new payee) are set for a business this size and live in `src/facts.js`; the business itself is `src/config.js`.
- "Run for a given time" is a webhook for backfills, protected by a shared token header. Put n8n behind your own auth before exposing it.
- n8n keeps every hourly execution by default. Set execution pruning (`EXECUTIONS_DATA_PRUNE`) in production; the 165 hourly runs a week where nobody is due stop at "Anyone due?".

## Layout

```
src/                    the logic, inlined into the workflow's Code nodes
workflows/              the generated n8n exports: the brief, its error alert, the evaluation (credential-free)
standins/               API stand-ins and the test writer
scripts/                sample data, build, provision, run the weeks, export, eval, n8n evaluation, site, screenshots
data/                   sample data and the catalog read from the dev store
executions/             the recorded run
test/                   unit tests, the stand-in end-to-end test, the n8n end-to-end script
```

MIT licensed. Built by [Isaiah Bjorklund](https://isaiahbjork.com).
