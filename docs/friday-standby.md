# Friday catalog/site standby on tiny

This is the maintained operator fallback for the Dot when native Gmail config is
absent. It requires an agent with the already authorized Gmail connector and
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

After that preflight, the Dot can invoke the following without a new human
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
   choose a fresh cutoff merely because the process restarted.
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

The optional `continue-loaded-friday` entry requires its code to be merged and
an approved edition-bound config. Native configuration is absent at the latest
presence check; this document neither creates credentials nor enables a task.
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
