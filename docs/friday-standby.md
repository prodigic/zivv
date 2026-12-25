# Friday catalog/site standby on tiny

This is the maintained operator fallback for the Dot when native Gmail config is
absent. It requires an agent with a supported, already authorized raw/full acquisition path and
edition authority; it does not depend on Davey launching the import. A bare Node
process cannot acquire mail through that connector. This is not an enabled
schedule or proof of unattended delivery. Reddit remains suspended and email
requires its applicable separate approval.

## Before the first write

- Use a clean reviewed main checkout and Node 24.19+ under `tiny\geekfreak`.
  Compile the maintained CLI with `npm run build:etl`.
- Resolve `ZIVV_LEDGER_HOME` to the existing canonical private store; do not
  initialize a replacement store when status fails. Run `npm run ledger:status`.
  Reconcile the prior verified cutoff, edition handoff, correction receipts and
  active writer/lease. Resume an existing run rather than creating another.
- Retain the preceding verified complete public tree and inventory/manifest
  digests, exact published weekly bytes and encrypted snapshot privately. Verify
  the existing key locally without printing it. Last-good must remain available
  if candidate build or deployment fails. Full recovery gap #36 is separate.
- Verify the connected Gmail profile is `zivvbayarea@gmail.com`. Select the
  scheduled Friday in Pacific time and the matching source from
  `skoepke@stevelist.com`, including applicable corrections. Use the same message
  ID for raw and full responses. Transfer the evidence programmatically to a
  private snapshot as specified in [email intake](steve-email-intake.md).
  Never synthesize authenticated evidence or pass message bodies through chat,
  command arguments, Git or logs.

## One maintained capture/load command

Only after complete admissible raw/full acquisition and that preflight, the Dot can invoke the following without a new human
launch. The environment must already point to the verified private store.
Replace only paths and the explicit Friday date; do not substitute stale mail.

```powershell
node scripts/capture-steve-email.js --file <private-authenticated-snapshot.json> --operator-dir <verified-canonical-store> --expected-edition 2026-12-25 --root <reviewed-main-checkout> --through load
```

This uses the existing account-bound capture, row reconciliation and journaled
load. Preserve the returned source receipt, first-observed timestamp, run ID and
stage statuses privately. Uncertain rows, a correction needing approval or a
source mismatch require the maintained review path; the command is not a review
bypass. The Dot can perform already authorized review work and continue the same
run. A nonzero result can include an independently failed archive after load;
inspect retained receipts before retrying and never infer rollback from exit
status alone.

With an already admitted plain-text source, the separately tested no-config
route is `scripts/run-weekly-import.js --root ... --file ... --edition-id ...
--delivery-id ... --observed-at ... --through load`. Use its original admitted
identity/time on retry. Prefer the authenticated capture route for new Gmail.

## Resume to exact drafts and verified site

1. Reconcile the loaded receipt and uncertain/corrected rows. Freeze the same run
   through `run-weekly-import.js --root <root> --run-id <run-id> --through freeze
--freeze-cutoff <reviewed-ISO-cutoff>`. Reuse an existing frozen cutoff; never
   choose a fresh cutoff merely because the process restarted. A new cutoff must
   be strictly later than first admission and no later than the current time.
2. Use the maintained candidate stages with all four reviewed build arguments:
   `--source-commit`, `--purpose release`, `--base /zivv/`, `--npm-cli`. Verify the
   sealed revision, edition, membership and accounting before publication. Save
   both exact UI Raw/Copy exports immediately after verified local preview, with
   their hashes, renderer timestamp, run and candidate IDs. Preserve Local Acts,
   Recently Added, SF groupings, Steve credit and separate region footers.
   Do not invent draft bodies or use unmerged continuation code.
3. Use the existing reviewed data PR/main Pages procedure. Require the exact
   candidate's current-head checks, complete artifact and live inventory, fresh
   and cached browser/newsletter verification. Latest-green or a newer pending
   main cannot substitute. On failure retain last-good and the original intent;
   do not advance the cutoff or create a replacement import.
4. Only after exact publication proof, perform the maintained verified weekly
   ACK of that candidate/cutoff and verify readback. Capture and verify backup;
   label catalog-weekly fallback separately from a full operator capsule. Keep
   archive, drafts, site, ACK, backup and suspended delivery outcomes separate.

The maintained [`continue-loaded-friday`](friday-release-continuation.md) entry
is on main and requires an approved edition-bound config. Native configuration
is absent at the latest presence check; this document neither creates credentials
nor enables a task.
Existing approved paths may be inspected under the intended principal. New
OAuth consent, private provisioning or permission changes remain owner actions.

## Per-edition redacted handoff

Record edition/owner, source message/receipt/hash, correction decision, run ID,
load/freeze state and original cutoff, revision/candidate, two export digests and
private paths, PR/exact head/check IDs, intended deployment/artifact/live proof,
ACK readback, last-good pointer and backup scope. Reconcile each before retry.
Do not include keys, tokens, raw mail or private review content in public issues.

Missing source before 6pm Pacific is quiet; at/after 6pm report once per edition
and keep the existing through-Sunday catch-up policy. Use the existing owner
handoff/watchdog, not a second schedule. Notifications retain their own approval
and dedupe requirements. A source or access blocker must be explicit, never
reported as a completed Friday run.

Evidence: six Windows CLI tests cover repeated catalog/legacy triggers, missing
source and manual no-config load/replay. Separate isolated authenticated-load
rehearsals cover freeze/restart, exact draft capture, pending/failed/superseded
publication and ACK/backup. These fixtures do not prove live credentials, new
Friday mail, or composed production activation acceptance.

## Reviewed-main Windows rehearsal (December 23)

The actual documented capture/load CLI was invoked twice with synthetic account-
bound raw/full evidence against reviewed main
`504527689910d9a50a5a444dc653a2471d663bdc`, in a newly isolated private store.
Receipt, original admission time and run ID were stable; one import and one
weekly journal run remained. Freeze and restart reused the same frozen bytes,
kept the publication cutoff null and preserved a separately retained last-good
encrypted snapshot. A fixture-only clock models the source Friday; no production
clock/configuration was changed.

The first freeze probe correctly refused a cutoff equal to first admission.
After choosing a later fixture cutoff, the unchanged guard passed. A genuinely
new source at Monday midnight Pacific refused with
`SOURCE_WINDOW_REQUIRES_REVIEW` and left catalog/weekly bytes unchanged. A new
message ID with already-admitted identical bytes instead reused the original
admission; this is intended deduplication. Ten existing monitor decision tests
passed for the 6pm Pacific deadline, evidence freshness and later catch-up. No
notice was sent.

These checks do not verify live Gmail acquisition, an installed native wake,
actual alert delivery or a fresh main-only browser/export pipeline. The two
previous synthetic Raw/Copy exports were rechecked against their retained
candidate receipt hashes and byte counts; that is retained-receipt verification,
not a newly rendered main preview. Full composed acceptance remains open.

## Mail visible but inadmissible: stop before capture/load

A visible newsletter or flattened `FULL_CONTENT` is not the acquisition contract.
If RAW is unavailable, structured FULL has no MIME payload/declared body sizes,
identities disagree or content validation fails, record an acquisition blocker
and do not call capture/load. Do not reconstruct RAW or independent FULL from
flattened display text. Do not turn an original-message EML into both forms: an
EML alone does not establish independently acquired FULL evidence. Report the
blocker in the existing edition handoff, preserving dedupe and last-good state.
No receipt, freeze, publication or source-complete claim may be fabricated.

December 23 capability check: under verified `zivvbayarea@gmail.com`, the supported
Gmail plugin `read_email` action with the explicitly selected historical message ID and separate
`format=raw` / `format=full` returned the historical December 18 message. RAW
contained original base64url bytes; FULL contained a multipart MIME tree with
plain-text and HTML bodies and declared byte counts. This is distinct from a
`get_message` display action that reports RAW unavailable and flattened FULL.
Discover the actual supported tools and validate returned shapes; a tool name or
success status alone does not satisfy the contract. No browser or token access
was needed for these reads.

The retained December 18 envelope was independently read and passed the pure
`prepareSteveEmailCapture` boundary: RAW/source hashes and receipt identity matched
the original admitted receipt. That verifies historical retained evidence only.
A later expressly approved read-only comparison matched the historical message
identity, RAW/FULL content digests, declared part sizes and retained receipt
fields. This verifies that historical response pair against its original receipt;
it does not prove a fresh Friday source handoff into the operator's intake file.
The full-size terminal-input handoff was refused, and no supported tool-native
response-to-local-file bridge has been demonstrated. No capture, import, new
receipt or cutoff advancement was performed by that comparison. Synthetic
same-host transport does not close the remaining authentic handoff gap.

Synthetic checks of the actual capture entrypoint reject missing RAW, flattened
FULL and absent declared body size before creating an operator store. They prove
the downstream refusal boundary, not live acquisition or transport availability.
The earlier synthetic success rehearsal likewise does not prove fresh Gmail
acquisition. Browser display/original download alone is not an alternative to the
missing independent evidence.

Minimum owner action depends on the blocker. The supported `read_email` path
above currently needs no new OAuth grant, and the historical comparison approval
has already been resolved. Do not ask for that same approval again. The remaining
prerequisite is a supported, reviewed transfer from the authenticated response
objects into the private intake file, or an existing approved native config with
principal-bound credential references. Existing non-secret presence/status
checks may identify those paths under the intended account. If the connector is
unavailable, the owner must restore supported account-bound RAW/FULL access.

New consent/provisioning, copying credentials or Windows access changes are not
agent actions in this task. Do not request secrets in chat, extract browser or
connector tokens, or split a denied source transfer through chat/terminal as a
workaround. Until a complete current admissible handoff succeeds, the no-config
standby must fail closed.
