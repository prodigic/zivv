# Reviewed weekly import

Implementation checkpoint for #31 and #39 in the [Friday delivery plan](friday-delivery-plan.md).

The current manual importer can accept some rows while recording others for
review. `reviewSteveImport()` and `loadReviewedSteveImport()` provide the strict
path required by the Friday runner. Any unresolved reconciliation, core conflict,
unresolved normalization warning or dropped bill blocks the entire guarded load.
Existing manual commands retain their behavior.

Formatting heuristics for an exact name already present in the canonical artist
catalog are resolved by that known identity (for example `U2`). Unknown suspicious
names still require review; duplicate performer/bill warnings and dropped rows
always block.

## Review and load contract

Review takes prepared content and one explicit original import observation time.
It runs under the shared catalog writer lock and returns a clean report plus a
receipt binding exact input bytes, import configuration, input ledger revision,
report decision, importer/run identity and observation time. It writes no catalog
or import report; the lock may refresh the encrypted snapshot. Do not describe
review as making no filesystem writes.

Loading parses the receipt and checks the same inputs inside the SQLite writer
transaction. A changed ledger requires review again. Ownership is checked before
work, before writes and after the guarded save; ownership loss at the last check
rolls back the SQLite catalog transaction. Policy files are checked again after
the save and ownership check, immediately before the transaction returns;
configuration drift also rolls back the catalog.
An orphan report may remain if a transaction fails after the report was written.
Reports alone never prove that an import committed; inspect the durable catalog
run before recovery.

A committed replay may recover despite a newer ledger revision only when the
same run, original observation, clean saved report and reviewed decision agree.
It preserves IDs, first-added dates and source history. Missing, changed or linked
reports block recovery; do not manufacture a new run to bypass missing evidence.
Historical migration receipts cannot authorize a new Friday load.

The guarded APIs require shared SQLite. JSON cannot roll back an already renamed
catalog after a failed ownership check; it remains available through the legacy
manual importer. Receipt identities are integrity checks, not signatures: retain
the expected ID in trusted operator/journal state rather than trusting an ID read
from the artifact being checked.

## Operator commands

Set `ZIVV_LEDGER_HOME` to the permanent existing operator store and first verify
`npm run ledger:status`. These commands do not freeze an edition, publish, advance
the weekly cutoff or activate a scheduler.

```sh
npm run weekly:review-import -- --file <private-raw-text> \
  --output-dir <private-reviews-directory> --edition-id <YYYY-MM-DD> \
  --delivery-id <source-delivery-id> --observed-at <original-ISO-observation>
npm run weekly:load-reviewed -- --directory <review-directory> \
  --review-id <trusted-review-artifact-id>
```

The review command requires valid UTF-8, runs the deterministic full-row preflight,
checks the issue header against the nominated edition, and rejects a changed
preflight ledger/rules context. It retains exact raw bytes (including any BOM),
prepared text, preflight accounting, reconciliation report and import receipt in
private storage outside Git. `complete.json`, written last, identifies all five
files by hash/size. Retry never overwrites different evidence. For invalid source
diagnostics, use the [standalone preflight](steve-preflight.md), which retains the
raw source and invalid-row report.

Load requires the separately retained review artifact ID, verifies completion and
all files, and takes the `prodigic/zivv/production` destination lease before loading.
The future full runner must retain that scope through freeze, export, promotion
and acknowledgement; the command's lease currently covers only loading. Stale
evidence fails before accepted subsets can commit.

## Rehearsal evidence

On 2026-10-14 the real CLI ran against a disposable synthetic shared SQLite store:
three source rows became one accepted show, one exact duplicate and one programming
exclusion. Review left the catalog unchanged; load accepted one show; replay kept
the same ledger revision and original first-added time; changed prepared bytes
were refused. No production ledger, cutoff or publication was changed.

Sol high fixtures cover clean review/load/replay, stale source/rules/catalog/report,
missing and tampered receipts, whole-batch ambiguity, normalization loss, historical
replay refusal, and ownership loss before/after writes. SQLite rollback is tested
against the real isolated adapter, not a mocked transaction.

## Remaining integration

The full eleven-stage runner still needs trusted receipt persistence, interrupted
side-effect reconciliation and context generations for later corrections. Bind
raw delivery identity and original observation to the journal; settle every pending
pre-cutoff batch before freezing. Preserve frozen membership through corrections
and carry late additions into the next edition. Connect this guarded load to the
[reviewed candidate build](release-candidate.md), exact-byte publication/live
verification, acknowledgement and full encrypted recovery. Source acquisition,
runtime/credentials, monitoring and two observed Fridays remain activation gates.

The maintained manual import, weekly preparation, ETL and publication path remains
available at this checkpoint.

## Importer-version integration

Through the November 6 2026 edition the whole-show cancellation and
postponement parser used `steveslist-v6`; that version is now historical.
The receipt parser retains strict v4, v5 and v6 receipt support without
changing existing serialized identities: the importer name and run-ID prefix
must agree.

The maintained noon window parser uses `steveslist-v7`. `noon` is read as
12 p.m. in single times, door/show pairs (`11am/noon`, `noon/2pm`) and ranges
(`noon til 2pm`, `noon-6pm`); a range end never replaces the start time that
precedes it. Receipts under v4, v5 and v6 replay their exact committed runs
unchanged; v4, v5 and v6 review receipts can recover only their already
committed or published run. Weekly recovery lineage artifacts recorded under
an older importer fail `UNSUPPORTED_IMPORT_LINEAGE` and require a fresh
capture after the version lands, so do not cut over during an active Friday
intake merge window.

A historical v4 or v5 review can recover only its exact already
committed/published run, with the same corrected input, aliases, configuration,
observation and saved report evidence. It cannot authorize a fresh historical
version load under v6 parser semantics. Missing historical runs require new
review rather than silent reimport. Maintained manual commands use the current
v6 parser semantics; historical v4 and v5 receipt identities remain unchanged.

The ordered-merge ingestion gate exposed the original version mismatch.
Regression coverage includes current cancellation and postponement paths,
mixed-version rejection, refusal of uncommitted historical receipts and
unchanged v4/v5 committed replay history.
Reviewed normalization heuristics

---

An operator may retain an explicit decision for a verified unusual artist name
or a complete bill with more than eight performers in the already versioned
`data/line-corrections.json`. A decision is an inert record: `pattern` must be
`(?!)` and `replacement` must be empty. Its `normalizationReview` has exactly
`inputSha256`, `rowSha256`, `message`, `reason`, and `evidenceUrl`.

The input digest covers `normalizeLatestContent(preparedContent)`. The row digest
covers the diagnostic's exact `rawText`, including its explicit year; the message
must match exactly. Evidence requires HTTPS and a nonempty review reason. Changed
input, row or warning cannot reuse a decision. Malformed or duplicate decisions
refuse; they never edit text, create canonical names or change event semantics.
Configuration hashing binds these records to the review/load receipt, including
policy drift refusal. These are integrity bindings, not a new permission grant:
operators must actually review and approve the evidence before retaining decisions.

Only the four named artist-format heuristics and the explicit large-bill heuristic
are reviewable this way. Parse failures, duplicate performers/bills, lost rows,
normalization errors and reconciliation conflicts remain blockers. An approved
heuristic does not prove the whole candidate is ready for loading or publication.

## Exact field resolutions

Guarded imports may use an explicit `fieldReview` record in the existing versioned
line-correction inventory. The record must be inert (`pattern: "(?!)"`, empty
replacement), and binds exact input, baseline-ledger and original-report SHA-256
values. Its complete decisions list binds every original conflict by canonical
SHA-256 to `accept-incoming` or `retain-existing`, a nonempty review reason and
HTTPS evidence. These integrity checks do not grant operator permission or replace
actual source review. An absent, stale, duplicate, rewriting or incomplete policy
cannot admit a conflict-bearing batch.

Review and load use the same SQLite transaction and existing configuration/receipt
checks. Original conflicts and provenance remain intact. The saved report records
the exact policy and effective updated event IDs separately from the original
proposal counts. Retaining a field restores its actual baseline value, including
absence, without removing its incoming source observation or conflict history.
Fully retained events keep their baseline content timestamp. IDs and first-seen
fields cannot be selected for mutation. Related status/tags/notes, prices,
dates/times, and headliner/artist decisions cannot take inconsistent actions; the
resolved ledger is validated before a receipt or report write.

The weekly runner accepts only resolution-bound reports with exact retained
conflict counts. A committed replay still requires the trusted receipt, original
saved report, unchanged policy/configuration and durable run agreement. The native
selected-load recovery and web-source adapters retain their stricter old refusals;
this change does not activate those paths or a scheduler.

## Explicit identity reviews

A field decision cannot authorize a new identity. Guarded imports separately
refuse a proposed new event that overlaps a baseline date, venue and headliner.
An exact primary/source review may bind an `identityReview` in the same inert
configuration inventory to the full prepared input, canonical baseline revision,
complete stable candidate projection and existing event ID. Only generated
ID/slug and creation/update timestamps are excluded from that projection.

The reviewed adapter checks the full binding and produces a private-bound matching
map. The reconciler consumes authenticated entries rather than caller-controlled
Map methods. Arbitrary, stale or changed maps refuse. Dates and venues must agree. Headliners must agree unless the exact reviewed
tuple explicitly sets strict boolean `allowHeadlinerChange: true` for a proven
spelling, composite or misbilling correction; resulting field changes still
need separate decisions. Explicit provider/session identities cannot be overwritten. No fake
provider event ID or URL is created. Default automatic matching is unchanged.

The policy digest participates in the import run identity, leaving policy-absent
historical identities unchanged. Reports retain the identity proof, and the same
configuration/receipt/run checks protect replay. Any resulting field differences
still require their own complete field review. This is a reviewed source adapter
contract, not permission to merge all same-day bills or infer cancellations.
