# The recorded run

Recorded 2026-12-06 through n8n 3.4.4 in Docker, with Claude (`claude-sonnet-5-5`, effort `medium`, JSON-schema output) on the sample data. Nothing in `executions/` was edited by hand; `scripts/export-executions.mjs` wrote it from n8n's API and Data Tables.

## How it was made

```sh
node standins/server.mjs &
ANTHROPIC_ENV_FILE=/path/to/anthropic.env ./scripts/up.sh
node scripts/provision.mjs --reset     # empty archive and delivery tables
node scripts/run-weeks.mjs             # 36 calls to "Run for a given time": each reader's 07:00, 12 Mondays
node scripts/export-executions.mjs
node scripts/eval.mjs
```

`run-weeks.mjs` calls the workflow's "Run for a given time" webhook at the hours the hourly schedule would have matched (06:00 or 07:00 UTC for London, 11:00 or 12:00 for New York, 14:00 for Phoenix), oldest first, and waits for each run. Everything after the trigger is the same path the schedule takes.

## What it cost

| | |
|---|---|
| Claude calls | 14 (12 first drafts, 2 retries) |
| Input tokens | 62,531 |
| Output tokens | 10,539 (thinking included) |
| Cost | $0.2305 at $2 / $10 per million tokens, $0.019 a week |
| Time to write a brief | 6.7 s median, 11.3 s with a retry |

Building it took four earlier recordings and one single-week check with Claude, $1.07 more ($1.30 in all). The first recording is why source names like "GA4" are allowed through the checker: its rejected drafts are in `test/fixtures/`.

## What the checker caught

| Week | Draft 1 said | Draft 2 said |
|---|---|---|
| Sep 14 | "Two deals were lost and none were won, so the open pipeline is {pipeline.open.value}…" | "{deals.lost.count} deals were lost and {deals.won.count} were won, so the open pipeline is {pipeline.open.value}…" |
| Sep 14 | subject: "Steady week: sales flat, two wholesale deals lost" | "Steady week: sales flat, wholesale pipeline thinning" |
| Oct 19 | "…push the two proposals, since sales and traffic are both running above the 4-week average." | "…push the open proposals, since sales and traffic are both running above the 4-week average." |

The counts were right both times (two deals were lost that week; two proposals were open). They were rejected because they were typed rather than cited, which is the rule: a number in the brief is a citation or it isn't in the brief.
