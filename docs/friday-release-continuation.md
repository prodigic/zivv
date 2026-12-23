# Native Friday release continuation

This incremental path tracks [#38](https://github.com/prodigic/zivv/issues/38)
and stacks on [#346](https://github.com/prodigic/zivv/pull/346). It is optional;
it does not install a task, enable controlled publication or authorize Reddit
or email delivery. Use the maintained manual release path for legacy production.

## Entry point

Compile the reviewed checkout with `npm run build:etl`, then use the same Node
executable and Windows account that owns the existing local DPAPI operator store:

```powershell
node scripts/steve-gmail.js continue-loaded-friday --root <absolute-checkout> --worker-budget-ms 600000 --config-file <absolute-private-json>
```

The configuration is secret-free, bounded, a stable single-link regular file
outside Git. It has this shape (all paths must be absolute):

```json
{
  "schemaVersion": 1,
  "operatorDirectory": "C:/private/operator",
  "accountId": "zivvbayarea@gmail.com",
  "editionId": "2026-12-25",
  "archiveDirectory": "C:/private/archive",
  "backupDirectory": "C:/private/recovery",
  "browserExecutable": "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "build": {
    "sourceCommit": "<exact reviewed main ancestor, 40 lowercase hex characters>",
    "purpose": "release",
    "basePath": "/zivv/",
    "npmCli": "C:/private/trusted-npm/bin/npm-cli.js"
  },
  "publication": { "kind": "catalog" }
}
```

`ZIVV_LEDGER_HOME` must identify this same existing operator store. The command
never acquires or imports mail. It authenticates the retained ready source and
unique correction tip, finds its successful existing load/run, archives the
original email and resumes the existing journal. Missing source/load stays
pending; ambiguous evidence requires attention. Friday midnight Pacific gates
new preparation. Existing freeze intents, cutoff, source/build identity and
candidate are reused. A changed build/configuration fails closed.

The fixed worker runs inside the maintained Windows Job Object supervisor. The
deadline owns the complete descendant tree; setup refusal, unconfirmed stop or
unverified report is an error. Only a bounded summary reaches stdout. Existing
production destination leases serialize journaled candidate/publication effects.
No executable hooks, test transports or credentials are accepted in JSON.

## Exact drafts before publication

Catalog mode renders the sealed candidate on loopback only, aborting all external
requests. It uses a fresh browser context and the candidate's processed timestamp
for stable rendering. Both actual UI Raw bodies must equal the Copy for Reddit
input and native clipboard text (Windows CRLF is normalized for that comparison
only). The exact raw UTF-8 bytes are saved unchanged under:

```text
<operator>/weekly-publication/<run-id>/newsletters/<candidate-id>/
  sfmusic.md
  bay-area.md
  receipt.json
```

The receipt binds candidate, manifest, renderer timestamp and both body hashes.
Retries verify these files before reuse. The headings, two established sections,
SF groupings, Steve's List credit and separate regional footers are checked.
There is no full-week section or Reddit navigation/submission. `prepared` means
drafts were verified, not that the site or Reddit was published.

## Publication and recovery boundaries

For an already approved controlled publisher installation, use
`"publication": {"kind":"controlled","workflowCommit":"<40 hex>"}`.
The existing `ZIVV_CONTROLLED_PUBLISHING=enabled`,
`ZIVV_MANUAL_PUBLISHER_JOINED=true` and approved native `GITHUB_TOKEN` are
required. This command never sets them. It delegates claim, dispatch,
reconciliation, verification and exact-cutoff ACK to the existing weekly runner.
One invocation returns pending when native evidence is incomplete; a later
invocation resumes it. It does not wait for hours or select the newest green run.

After verified ACK, a private recovery receipt is written outside the operator
store. It verifies the full encrypted operator capsule where possible. Otherwise
it records a clearly labeled `catalog-weekly` fallback containing the exact
candidate's encrypted snapshot and the ACK's exact published weekly bytes,
including the full-capture failure code. Retries verify/reuse the same receipt.
This limited fallback is not a full restore capsule; #36 remains applicable.

Legacy main observation is explicitly read-only:

```json
{
  "kind": "legacy-main",
  "binding": {
    "sourceCommit": "<40 hex>",
    "runId": 123,
    "runAttempt": 1,
    "candidateId": "<64 hex>",
    "manifestSha256": "<64 hex>"
  }
}
```

The first binding is immutable for that run. Observation queries only that run
and main ref, checks repository/workflow/event/branch/commit/attempt, and reports
supersession or failure. Even success returns
`EXACT_ARTIFACT_AND_LIVE_AUTHORITY_REQUIRED`. It cannot fabricate controlled
publisher authority or ACK legacy production. An exact legacy artifact/live
verification and ACK adapter remains engineering work before this mode is
unattended end to end.

## Disabled scheduler plan and rehearsal

The existing `plan-windows-friday-task.js` also accepts optional
`"phase":"continuation"` in its stdin planning frame. It emits a disabled,
least-privilege task for the fixed command above, with `IgnoreNew`, UTC start,
explicit private config and a task limit longer than the worker deadline. Wake
remains the default. The planner never registers or enables either task. The
continuation config pins one edition; an automatic recurring edition/config
selector and wake-to-continuation activation acceptance are still required.

The real local renderer rehearsal uses only new isolated stores and synthetic
mail evidence. Its cloned fixture alone has a synthetic local reviewed main ref:

```powershell
node src/test/ingestion/fixtures/friday-preview-rehearsal.mjs <absolute-npm-cli> continue-release <absolute-chrome-exe>
```

It loads once, freezes, invokes the actual supervised file-backed CLI through
build/validation and both drafts, repeats it and checks unchanged catalog,
membership and cutoff. Separate authenticated-load fixtures exercise pending
controlled verification, restart after freeze, exact ACK/backup and superseded
or failed main runs. Test transports and draft doubles in those protocol fixtures
are internal only; they do not prove real Gmail or Pages credentials.

Activation remains blocked on approved config discovery/provisioning, supported
Reddit authority, composed restart/uncertain-submit and failure/rollback/alert
rehearsals, full recovery gaps and the legacy bridge or an approved publisher mode
transition. Inspect native config/task presence under the intended principal;
never ask for secrets in chat or alter Windows ACLs. The root thread owns separate
readiness and Dec25 watchdog checks, so do not create duplicates here.

## Independent archive and draft status

Candidate validation and exact draft capture precede the independent text archive
attempt. Archive failures are reported as bounded `archiveAttention` codes and
do not suppress verified drafts or the site's normal publication gates.

A browser launch or context-creation failure is recorded as
`draftsAttention: FRIDAY_DRAFT_BROWSER_UNAVAILABLE`. Catalog mode then requires
attention and does not claim prepared drafts. An explicitly configured site
publication can continue through its unchanged exact-candidate verification, ACK
and backup gates, reporting drafts as incomplete without a draft receipt hash.
Candidate, retained source, receipt and Raw/Copy mismatches still stop the run.
The source is rechecked within the owned publication effect guards, including
immediately before acknowledgement; a changed source cannot advance the cutoff.

The isolated Windows entrypoint fault rehearsal is:

```powershell
node src/test/ingestion/fixtures/friday-preview-rehearsal.mjs <absolute-npm-cli> continue-release-faults <absolute-chrome-exe>
```

It makes the fixture archive target unusable and starts with a missing browser.
It requires explicit incomplete-draft/archive status, then restores only the
fixture's browser path and verifies both Raw/Copy exports and idempotent retry.
No production store, source, task or delivery is involved.
