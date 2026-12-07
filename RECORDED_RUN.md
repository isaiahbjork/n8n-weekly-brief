# The recorded run

Recorded 2026-12-06 through n8n 3.4.4 in Docker, with Claude (`claude-sonnet-5-5`, effort `medium`, JSON-schema output) on the sample data. Nothing in `executions/` was edited by hand; `scripts/export-executions.mjs` and `scripts/run-evaluation.mjs` wrote it from n8n's API and Data Tables.

## How it was made

```sh
node standins/server.mjs &
ANTHROPIC_ENV_FILE=/path/to/anthropic.env ./scripts/up.sh
node scripts/provision.mjs --reset     # empty archive and delivery tables
node scripts/run-weeks.mjs             # 36 calls to "Run for a given time": each reader's 07:00, 12 Mondays
node scripts/export-executions.mjs
node scripts/run-evaluation.mjs        # the n8n Evaluation over the 12 archived weeks
node scripts/eval.mjs
```

Since the recording, four nodes were added on paths it never took: a Slack alert when the brief goes out as the plain template, and the handling of a failed send (the rest are logged, the failure is posted, that reader is retried next hour). The checker also learned fractions and more direction words; the recorded drafts check the same way under it (a test holds that).

`run-weeks.mjs` calls the workflow's "Run for a given time" webhook at the hours the hourly schedule would have matched (06:00 or 07:00 UTC for London, 11:00 or 12:00 for New York, 14:00 for Phoenix), oldest first, and waits for each run. Everything after the trigger is the path the schedule takes. The emails' "Date" headers are the time of the replay, not the Monday.

## What it cost

| | |
|---|---|
| Claude calls | 19 (12 first drafts, 7 retries) |
| Input tokens | 88,606 |
| Output tokens | 15,113 (thinking included) |
| Cost | $0.3283 at $2 / $10 per million tokens, $0.027 a week |
| Time to write a brief | 9.9 s median, 15.2 s at most (with a retry) |

## What the checker caught

| Week | Draft 1 | Draft 2 |
|---|---|---|
| Sep 14 | subject: "…sales flat, **two** wholesale deals lost" | "…sales flat, wholesale deals lost" |
| Sep 21 | subject: "…but cancellations **doubled**-plus and signups slowed" | "…but cancellations are climbing" |
| Sep 21 | "**One** deal worth {pipeline.proposal.value} is at proposal stage" | "The deal at proposal stage is worth {pipeline.proposal.value}" |
| Sep 28 | subject: "…**one** wholesale win" | "…a wholesale win landed" |
| Oct 5 | "Refunds were small at {refunds.amount}, a **single** order with…" | "…on an order that included…" |
| Oct 5 | "…so the proposal is the next **one** to close" (a pronoun; the checker errs strict) | "…the deal to push toward a close" |
| Oct 19 | "…push the **two** proposals worth {pipeline.proposal.value}" | "…push the proposals worth {pipeline.proposal.value}" |
| Oct 26 | subject: "Sessions **halved** but orders rose: check GA4 tracking" | "Sessions fell but orders rose: check GA4 tracking" |
| Nov 2 | "…any change made in the past **two** weeks" | "…any recent change" |

Every one of those was true. They were rejected because they were typed rather than cited, which is the rule: a number in the brief is a citation or it isn't in the brief.

## Earlier recordings

Building it took five earlier 12-week recordings and one single-week check, $1.30 in all, $1.63 with this one. Each changed something:

| Recording | First drafts rejected | What it changed |
|---|---|---|
| 1 | 6 of 12 | "GA4" was read as a number (a false positive in 2 drafts); source names are allowed since. Its rejected drafts are in `test/fixtures/`. |
| 2 | 3 of 12 ("two", "doubled", a typed "$16,800") | Shopify paging moved to `since_id` after the stand-in was made as strict as Shopify about `page_info`. |
| 3 | 3 of 12 | Footnotes numbered in reading order. |
| 4 | 3 of 12 | Baselines leave out tracking-gap and refund-spike weeks, so the week after a fix doesn't read as a spike. |
| 5 | 2 of 12 | A code review found "one wholesale win" and "both" in sent briefs: "one", "both", "half" and "single" count as numbers since, and `src/audit.js` checks the sent text. |
| this one | 7 of 12 | The stricter checker; 0 untraced numbers in the sent text. |
