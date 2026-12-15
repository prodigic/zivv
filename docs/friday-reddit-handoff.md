# Friday Reddit handoff rehearsal

The primary finish line is **both public Reddit posts verified**, not the Pages
deploy or a confirmation email. On Dec 4, canonical Gmail arrived at 4:20:50
p.m. Pacific and confirmation containing both post URLs was sent at 4:54:10
p.m.: **33m 20s to confirmation**, an upper bound on time to the second post,
not verified individual publish timestamps. Both posts still used the old
full-list format, so speed alone is not a pass.

## Make both drafts in one offline step

After the current edition's sealed preview is validated, prepare the two drafts
together while the operator continues the existing release path. The command
does not need public Pages to finish, connect to Reddit, or change the store.
It reads the same edition through the actual newsletter routes, not a second
renderer or a previous public post.

Build ETL during preflight, before the email arrives. Install Playwright’s
Chromium once (`npx playwright install --only-shell chromium`). Use the
existing [sealed preview workflow](journaled-candidate-stages.md) to supply
the approved paths and exact trusted identities:

```sh
node scripts/prepare-reddit-handoff.js \
  --bundle <absolute-private-sealed-preview-directory> \
  --operator <absolute-operator-store-directory> \
  --candidate <verified-candidate-id> --source <verified-source-commit> \
  --edition YYYY-MM-DD --out <absolute-private-new-json-path>
```

An already provisioned, supported Chromium executable can be selected with
`--chromium-path <absolute-path>`. The output is unmodified Markdown from both
Copy for Reddit buttons, with candidate identity and preparation timings.
The command fails rather than writing a handoff if either route has a wrong
edition, mismatched clipboard, a full-week section, missing attribution, or
wrong regional link. Keep the output in a private directory outside Git.
This is a draft handoff only. It does not approve public submission or replace
review of event changes, existing release gates, or verification of posted
bodies. If it fails, use the approved manual draft path on that exact edition
and apply the same checks; never fall back to an old public post.

## Measure the real bottleneck

For the next authorized run, capture Pacific or UTC timestamps for: canonical
message received, one-time review/load settled, edition frozen and validated,
both drafts ready, and each verified public post. Record delays at the stage
where they actually occurred (review, preview build, account/UI, or submission).
Compare email-to-second-post with the Dec 4 upper bound and report draft timing
separately. No latency saving is claimed until the live run measures it.
Keep optional work off the critical path, including metadata cleanup and
development rehearsal. Preflight the intended posting session before email
arrival when the real publishing browser is available; do not submit test
posts as part of preflight.

## Reproduce the historical browser check

```sh
npm run build:etl
ZIVV_BASE_PATH=/zivv-test/ npx vite build --outDir .cache/reddit-handoff-smoke
ZIVV_REDDIT_SMOKE_BUILD=.cache/reddit-handoff-smoke \
  node --test scripts/prepare-reddit-handoff.test.js
```

This uses the checked-in edition and does not open the private store. For the
initial Dec 4 replay, rendering and validating both routes took about 5 seconds
in Chromium. That excludes intake, import, preview build, sealing and posting.
A rehearsal on the operator’s sealed preview is still required before using
the new command in the Friday workflow.
