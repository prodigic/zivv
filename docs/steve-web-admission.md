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
