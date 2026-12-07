# The same workflow in Make and Zapier

Node by node, where the mapping is honest. Three things don't move over as they are: the facts table, the
number checker and the renderer are code (`src/*.js`), and the retry loop has to be unrolled.

| n8n node | Make | Zapier |
|---|---|---|
| Every hour (Schedule Trigger) | Scenario schedule, every 60 minutes | Schedule by Zapier, every hour |
| Run for a given time (Webhook) | Webhooks: custom webhook | Webhooks by Zapier: Catch Hook |
| Recipients, Delivered this week (Data Tables) | Data store: search records | Zapier Tables: find records |
| Who is due now? (Code) | Iterator over recipients, then a filter: `formatDate(now; "E"; timezone)` is `Mon`, `formatDate(now; "H"; timezone)` is 7 or more, and no delivery record this week. Make's date functions take a timezone, so this maps without code | Code by Zapier (paste `src/time.js`); Formatter can convert one time zone at a time but not loop over readers |
| Anyone due? / Written already? (IF) | Filters and a router | Filter and Paths |
| Already written? / Archive (Data Table) | Data store: get a record by key (`week_start`), add a record | Zapier Tables: find record, create record |
| Shopify orders (HTTP, paged by `since_id`) | Shopify app's order search, or HTTP with a repeater | No "list orders in a date range" action; an API request step or Code by Zapier with `fetch` |
| Stripe subscriptions, HubSpot deals with stage history | HTTP (or each app's "make an API call" module; the deal search modules don't return `propertiesWithHistory`) | API request steps |
| GA4 sessions | Google Analytics 4 app's report module, or HTTP | API request step |
| Bank statement (CSV) | HTTP: get a file, then CSV: parse | Webhooks GET, then Formatter's CSV import |
| **Build facts** (Code, `src/facts.js`) | No general code step on most plans: a webhook to a small function (Cloudflare Worker, Lambda) that runs `facts.js` | Code by Zapier can run it (no dependencies), but a week of orders plus four weeks of baseline is large for a code step's time and memory limits; a function behind a webhook is safer |
| Prompt + Claude writes the brief (HTTP) | HTTP request to the Messages API (the JSON schema goes in `output_config`, which the app modules may not expose) | Anthropic (Claude) app, or an API request step for `output_config` |
| **Check numbers** (Code, `src/checker.js`) | The same function, second endpoint | Code by Zapier: `checker.js` and `format.js` are plain JavaScript with no imports beyond each other |
| Passed? / Try again? (the retry loop) | Unrolled: a second Claude module and a second check on the router's "rejected" branch | Unrolled the same way with Paths |
| Plain template, Render (Code) | Function | Code by Zapier |
| Post to Slack | Slack: create a message | Slack: send channel message |
| One email per recipient + Send the brief | Iterator, then Email (SMTP) or Gmail with HTML content | Looping by Zapier, then Email by Zapier or Gmail (HTML) |
| Delivery log | Data store: add a record | Zapier Tables: create record |
| Error workflow (Slack alert) | A scenario error-handler route to Slack | Zapier's error notifications, or a Paths branch on failure |
| Evaluation workflow (n8n Evaluations) | No equivalent; a scheduled scenario writing scores to a sheet | No equivalent |

## Where n8n is the better fit for this one

- **The hourly check is cheap here.** It runs 168 times a week and does real work 3 times. In n8n that is free.
  In Zapier, a run that stops at a filter uses no tasks. In Make, the modules that run before the filter
  (the trigger and the data-store searches) count as operations every hour, a few hundred a week before
  anything is written.
- **The code stays in the workflow.** The facts, checker and renderer are Code nodes generated from the same
  files the tests import. In Make they live in a separate function you deploy and version on their own.
- **The loop is a loop.** n8n's IF node can route back to the Prompt node; Make and Zapier need the retry
  written out twice, which is fine for one retry and awkward beyond it.
