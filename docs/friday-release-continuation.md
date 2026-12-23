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
publisher authority or ACK legacy production. The explicit verified adapter
below provides a separate authority path for an approved installation.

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
rehearsals, full recovery gaps and reviewed main publication or an approved publisher mode
transition. Inspect native config/task presence under the intended principal;
never ask for secrets in chat or alter Windows ACLs. The root thread owns separate
readiness and Dec25 watchdog checks, so do not create duplicates here.

## Verified legacy Pages continuation

An approved installation can explicitly select `legacy-verified` while the two
controlled-publisher flags remain unset or disabled/false, respectively:

```json
{
  "kind": "legacy-verified",
  "binding": {
    "sourceCommit": "<40 hex>",
    "runId": 123,
    "runAttempt": 1,
    "candidateId": "<64 hex>",
    "manifestSha256": "<64 hex>"
  },
  "prior": {
    "directory": "<absolute private retained last-good public tree>",
    "inventorySha256": "<64 hex>",
    "manifestSha256": "<64 hex>"
  }
}
```

The exact binding stays pinned to the existing run and candidate. The adapter
uses genuine GitHub API evidence: all four main-push workflows at that commit,
the exact Pages run/attempt and successful build/deploy jobs, and a current
successful github-pages deployment whose log URL identifies that deploy job. It
also verifies reviewed source ancestry, sealed weekly/configuration bytes and
the matching encrypted snapshot at that commit. Repository publication variables
are rechecked independently. A newer pending main cannot substitute its run or a
latest-green result. A failed, changed, ambiguous or superseded deployment leaves
the cutoff unchanged.

The downloaded github-pages ZIP must match GitHub's SHA-256 digest, contain one
bounded artifact.tar, and reproduce every sealed candidate file exactly. Links,
unsafe paths, duplicate entries, changed bytes and incomplete inventories are
refused. Before browser verification the verified ZIP is retained privately with
an authenticated receipt bound to this run, candidate and deployment intent.
Retries can use these bytes after provider artifact retention expires, while
rechecking all workflow, source, mode and current deployment evidence. An expired
artifact without an authenticated retained copy still requires attention.

The prior tree seeds ordinary cached clients only; it grants no current release
authority. Select it from the preceding verified publication's private retained
bytes. The approved config pins the complete sorted `{path,size,sha256}` inventory
using the maintained canonical promotion digest, plus its manifest hash. Its
weekly cutoff must equal the current ledger's prior published cutoff. The reader
requires local storage outside Git, bounded regular files and no links. This
avoids depending on last week's artifact still being downloadable. A sealed
candidate bundle retains the corresponding complete tree at `workspace/public`.

The adapter checks the complete live inventory both before and after actual fresh
and cached desktop/mobile route and newsletter verification, then rechecks the
exact GitHub deployment. Distinct authenticated journal artifacts record this
legacy authority; no controlled-publisher state/history is fabricated. ACK intent
is durable before the guarded weekly file update. A retry after that update
reconciles the original cutoff exactly without another import or deployment.
The existing backup stage follows authenticated ACK and records any limited
recovery scope separately.

This mode observes an already approved main publication; it does not create or
merge a data PR, deploy, roll back, send email, or interact with Reddit. The
read-only `legacy-main` mode is unchanged. Both modes are optional and mutually
exclusive with controlled publishing. Native config accepts no transport or
browser test doubles. No scheduler is enabled by adding this adapter.

Isolated protocol rehearsals cover pending/superseding main, exact success and
repeat, interruption after retention or ACK, expired retained bytes, changed
prior cache/source/deployment and tampered ACK authentication. They use real
loaded/sealed fixture candidates and the maintained Friday continuation entry,
with synthetic GitHub/live/browser transports. Separate tests invoke the actual
supervised file-backed CLI and retained recovery worker. These do not establish
real native credential availability, a hosted successful deployment, or a full
activation rehearsal. Production activation still requires the remaining #38
acceptance evidence and the owner's approved native config.

## Dec25 manual fallback readiness checkpoint (Dec22)

Production scheduling remains disabled. Until the native acceptance gates pass,
use the maintained operator intake/publication procedure from the current
reviewed main checkout. The December18 publication and exact-cutoff ACK proved
that manual catalog/site path on this Windows principal; this does not prove a
December25 source or future delivery outcome.

Before the Friday operation, verify the current main checkout, canonical store
location and ledger status, previous published cutoff, encrypted snapshot/key
verification, absence of competing workers, source/account access, and local
preview/browser availability. Keep private operator artifacts outside Git. Do not
reimport December18 or invent a December25 source. On arrival preserve the exact
December25 source and corrections, load once under the existing lease, freeze
only after review, and retain the exact Raw = Copy newsletter exports immediately.
Keep Local Acts, Recently Added, the SF groupings, Steve's credit and regional
footers. Continue archive and exact artifact/live publication verification before
ACK; label a limited backup separately from full recovery.

Reddit delivery requires the operator's supported authenticated account and
resolution of the human-verification restriction. The native catalog/site runner
cannot establish that authority. Reconcile every destination receipt before a
manual submission or retry. Existing instructions for external email require the
applicable draft approval; this readiness work sends no email or keys.

The minimum owner input for the unattended native setup is the local path to an
already approved private wake configuration and continuation configuration under
the intended Windows principal, together with confirmation that their existing
credential-directory references belong to that principal's DPAPI store. If they
do not exist, the owner must provision the approved credentials through the
maintained private stdin flow, rather than pasting secrets in chat. A metadata
presence check finding no pointer does not prove credentials are absent elsewhere.
The reviewed task principal, host availability after logout/restart, exact task
definitions and successful composed rehearsal must then be evidenced before
registration/activation. No new grants or ACL changes are part of this checkpoint.

Outstanding readiness blockers: the 180-second controlled-resume failure also
reproduced on unchanged #347; the retained selected-load scope rejection; exact
hosted checks on the repaired draft heads; supported Reddit authority; complete
restart/uncertain-submit/failed-deployment/rollback/alert acceptance; and the full
operator-capsule #36 gap. These prevent an unattended-ready claim. The Dec22
checkpoint is an operator fallback plan with explicit day-of checks, not an
enabled Dec25 schedule or a full delivery guarantee.

## Dec24 catalog and drafts acceptance decision

Dec22 evidence: no-config manual Windows CLI loads and repeats isolated synthetic
source once without moving a weekly cutoff; the local controlled resume test can
complete within its unchanged 180-second limit, but earlier timeouts remain
unexplained. Optional test-only stage timings distinguish separate invocations.
This is progress, not proof of reliable unattended delivery.

By Dec23, retain a successful real supervised Windows catalog/drafts rehearsal
with exact Raw = Copy = clipboard bodies, restart after freeze, repeat trigger,
stable source/run/candidate/member identities and unchanged publication cutoff.
Reconcile the selected-load scope refusal using its retained fixture; do not
reuse an expired signed start or relax its boundary. Refresh main into draft
branches normally and require checks for the resulting exact heads. #349's
hosted green and Windows local failure must both be considered before readiness.

By Dec24 noon Pacific, decide against the following evidence, independently for
catalog preparation and publication: approved native source config/credential
references under the intended principal; proven source profile; source-absent
6pm alert and through-Sunday catch-up; one edition lease; restart/repeated-trigger
and unconfirmed-effect reconciliation; actual exact newsletter receipt; exact
candidate CI/main/Pages/live coverage and ACK; last-good retained on deployment
failure; verified recovery scope. Retain the attempt and exact gate results.
No blind task activation based on a passing build or prepared XML.

The agent can prepare non-secret configs/task definitions, inspect existing
config metadata, validate provided existing paths/account status, run isolated
fixtures and land eligible reviewed code within standing authorization. OAuth
consent, a new grant, secret-manager input and any changes to Windows permissions
remain owner actions. The maintained provisioning command is
`node scripts/steve-gmail.js provision --credential-dir <approved-private-dir>`;
its input comes from the owner's private stdin pipe, never chat, arguments or
environment variables. That command secures a directory with Windows ACLs;
the current no-ACL-change instruction means the agent must not invoke it.
An existing valid grant/config may be inspected and used within authorized scope
without asking for another grant. No credential availability is inferred from a
top-level presence check.

If any activation gate remains unmet, keep Dec25 production tasks disabled and
prepare the separately recoverable manual catalog/site route. Explicitly report
that unattended delivery is blocked and which stage requires owner/operator
input. No approved source config means no unattended Gmail acquisition; a manual
source file does not change that fact. Reddit stays suspended pending supported
authority. The catalog/drafts rehearsal grants no Reddit/email authority. Full
recovery #36 and the future observed-Friday acceptance remain separately open.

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
