# Acquisition failure attention (#37)

The optional wake now preserves a confirmed failed native worker exit through
the polling wrapper. Only the native supervisor's exited/code220/no-signal
result can mint that in-process proof. An error string, copied object, unexpected
exit, stopped worker, transport failure or uncertain termination cannot do so.
Proof registration occurs only in the verified native-result branch, bound to
the exact input-frame object and consumed once by its wake. Rebuilding a caught
error or rethrowing a genuine failure from an earlier same-edition poll cannot
authorize a different wake. This in-process proof is not persisted crash authority.
Provider reason codes are reduced to an allowlist; arbitrary details become
FRIDAY_GMAIL_WORKER_FAILED.

When the existing wake config includes missingSourceNotice, its separately
initialized outbox also receives acquisition-attention notices. This queues
only; no email is sent. The SQLite record is committed and read back before the
same wake releases its inode-checked ownership marker. A later wake may then
retry through the existing acquisition/retained-batch rules. The original
invocation still exits nonzero with a bounded reason, never claiming source
absence, import success or rollback. Repeated failures deduplicate by edition
and sanitized reason; a new actionable category has a different key. Existing
sent/delivery-unknown notice state is preserved and does not authorize resending.

With no configured outbox, failed notice persistence/readback, unknown worker
termination or an interrupted parent, ownership remains occupied. This change
does not auto-recover a crashed launcher: reconcile its job, credentials,
retained acquisition and load journal before removing a verified empty marker
as documented in windows-friday-job-runner.md. A crash before notice recording
still requires the independent watchdog/operator; a crash after recording and
before marker removal preserves the notice and refuses automatic retry. No new
ownership lease, process-liveness inference or stale-marker expiry is invented.

Synthetic tests cover the exact baseline occupied-marker regression, confirmed
exit, persisted dedupe across reopened databases, notice failure, forged errors,
unknown/stopped/setup/transport outcomes, and the retained crash-after-notice
state. Those fixtures mock the native worker result; they do not prove a real
Windows process-kill/reboot, authenticated full-size email handoff, or an enabled
schedule. Existing native Job Object tests remain required. No credentials,
permissions, source-provenance gates, deadlines, publication or delivery grants
are changed; production activation remains gated by #38.

A local actual-entry-point rehearsal also ran `scripts/steve-gmail.js
run-friday-wake` twice through the real Windows supervisor. Deliberately absent
synthetic credentials caused bounded failures before any mailbox access; both
invocations exited 1, retained exactly one notice and released their own marker
only after notice readback. The empty fixture ledger stayed unchanged. This
proves the local failure path, not authenticated acquisition or crash recovery.
