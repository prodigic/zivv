# Explicit reviewed Steve web additions

This optional source-specific path is separate from Gmail capture and the normal
Friday email worker. It does not provide missing RAW/FULL evidence or confer
email provenance. Its registry is data/web-source-admissions/YYYY-MM-DD.json.
The reviewed entry pins the primary URL, actual source date, proposed release
date, exact raw/batch hashes, canonical generation/revision, published cutoff and
every approved new event ID. The December24 entry is the owner's approved73
addition scope. No raw newsletter/source body is committed to Git.

After the code is merged and its exact normal gates pass, a reviewed clean main
checkout may run the explicit maintained command under the existing principal:

    node scripts/admit-steve-web-source.js --root <reviewed-checkout> --admission 2026-12-24 --source <retained-raw-text> --batch <retained-v4-batch> --manifest-sha256 <reviewed-registry-file-digest>

The CLI reads stable bounded regular files, validates pinned bytes and acquires
the existing production journal fence. Admission checks quarantine/wake ownership,
the exact generation and full ledger digest, unchanged weekly bytes, and the
complete canonical catalog again while owning its SQLite transaction. Any review,
conflict, update, link to an existing event, changed prior event/artist/venue or
unexpected new ID refuses the entire transaction. All mail gates stay unchanged.

Raw source, batch and decision are retained under the canonical operator's
web-source-admissions/<decision-hash> directory before catalog commit. Ledger run
and source identity are distinct web identities. Source observation time remains
separate from actual committedAt. Exact replay validates the reconciler's own
batch hash, repairs retained evidence/receipt and refreshes the encrypted snapshot
without importing again. Unknown or changed evidence refuses. A post-commit
failure is not rollback; inspect the committed run and retry the same decision.

This command does not freeze, advance any canonical email cutoff, create a fake
Gmail receipt, publish, acknowledge weekly publication, activate a scheduler or
send messages. After admission, an approved source-labeled site candidate must
still be frozen/built against authoritative data, validated and reviewed through
normal exact-head CI/Pages/live proof. A web-only acknowledgement must preserve
the email cutoff. The public-bootstrap review fixture is never promoted.

Recovery remains explicit: the catalog snapshot refresh is verified separately
from full operator capsule coverage. The new retained web evidence needs recovery
inventory support before claiming a full capsule; retain its source files and
receipt with any limited backup and report #36 gaps honestly. No credential,
permission, recovery installation or mandatory gate is changed here.

Local tests use only isolated synthetic stores. They prove actual CLI admission,
replay, ownership/baseline/cutoff refusal, tamper/impersonation rejection and
post-commit receipt/snapshot repair. They do not prove an actual production import,
deployed release or a complete recovery restore. Keep this optional path unrun on
production until the new exact head is reviewed, green and authorized.

## Freeze, export and exact site acknowledgement

The same reviewed branch now supplies the separate web view and maintained CLI:

    node scripts/web-site-release.js freeze --root <reviewed-checkout> --admission 2026-12-24 --manifest-sha256 <reviewed-registry-file-digest>

Freeze requires the existing admission source/batch/decision and committed run,
the production journal fence and ingestion transaction, unchanged canonical weekly
bytes, and exact membership. An immutable private intent precedes the single
data/ingestion/web-edition.json effect. It never changes weekly-editions.json.
Replays verify every source/date/hash field and repair the same effect/receipt.
The encrypted snapshot refreshes before and after the guarded operation.

ETL captures the new optional configuration, verifies the active frozen ledger/run
identity, and emits webSourceEdition plus the exact web weekly membership. The
site and both Raw/Copy Markdown exports use the same explicit dated web label.
The next canonical email edition at or after the release date supersedes this
view, without having consumed or advanced its email cutoff. Candidate validation
also checks this captured source identity. No reviewed fixture is promoted.

After the normal reviewed data PR and exact main Test/Pages success, retain the
complete actual Pages artifact and previously verified last-good site privately.
Prepare a secret-free binding JSON with sourceCommit, runId, runAttempt,
testRunId, testRunAttempt, artifactId, manifestSha256 and candidateId.
candidateId is SHA256(canonical JSON of {frozenSha256, manifestSha256});
frozenSha256 hashes the exact web-edition.json bytes. Then:

    node scripts/web-site-release.js ack --root <reviewed-checkout> --binding <private-binding-json> --site <private-complete-Pages-site> --prior <private-verified-last-good-site> --browser-executable <installed-Chromium>

ACK uses the installed supported gh client only to download the pinned artifact;
it never extracts or prints credentials. GitHub must supply the matching run,
commit, github-pages artifact identity and ZIP digest. Bounded in-memory ZIP/tar
reading rejects links, traversal, duplicates and incomplete/extra inventory.
The supplied site must exactly match that whole artifact. Both exact main runs,
all six partitions and deployment/build jobs must succeed, main must still match,
and the committed manifest must match. No latest-green selection is accepted.

The complete live inventory is checked before and after fresh/cached desktop and
mobile browser verification. Every checked route must show the web source label.
Private rollback/current artifact bytes and the immutable publication intent are
retained first. Verification retains its original plan/time; later retries run
fresh checks independently and preserve the original proof and ACK receipt.
Final ACK holds the ingestion transaction and checks context again. No command
in this route calls weekly mark-published or writes the email cutoff. Unknown,
failed, superseded or differing evidence stops before acknowledgement. It does
not itself deploy or roll back; a failed live check requires the normal reviewed
last-good restoration path, with no blind replacement deployment.

Recovery inventory now includes web-source-admissions and the reviewed registry
alongside the frozen configuration. A catalog snapshot alone is still not a full
operator capsule. Run the maintained capsule capture/staging verification after
release and report any existing #36 gap; do not claim full recovery from these
synthetic tests. Full-size live artifact acquisition, real deployment, live ACK
and a complete production restore remain unverified until deliberately performed
through this merged path. No scheduler, email or Reddit action is added.
