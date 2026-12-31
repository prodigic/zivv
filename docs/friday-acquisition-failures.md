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

## Interrupted-parent and reboot boundary (#37 / #38)

This is a recovery design checkpoint, not an implemented automatic repair path.
The current empty marker contains no persisted owner, boot identity, attempt nonce
or supervisor completion record. A durable acquisition-attention notice describes
an actionable failure category; its edition/reason key deliberately deduplicates
multiple attempts and therefore cannot identify which attempt owned a marker.
The in-memory single-use proof disappears with its parent. Serializing an error,
exit code, PID, timestamp or notice cannot recreate that authority.

The native runner currently binds a live parent through its Windows-reported
parent relationship, retained handle and creation times, then observes its exact
Job Object accounting. Those handles are not recoverable evidence in a restarted
wake. Killing the job on handle closure limits surviving workers; it does not
reconcile a capture, credential update or load that completed before the response
was lost. See scripts/windows-job-runner.cs and windows-friday-job-runner.md.

A future automatic reconciliation path needs all of these independently checked
conditions before it can release an occupied marker:

| Required evidence                                                                                                                         | Why a weaker observation is insufficient                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exclusive recovery ownership and the exact original marker identity                                                                       | Another wake or replacement marker must not be removed.                                                                                                                          |
| Durable attempt identity bound to the operator store, edition and worker input                                                            | A deduplicated notice or an older same-edition attempt is ambiguous.                                                                                                             |
| Trusted native termination evidence bound to the original process/job incarnation, or a verified boot transition bound to that same owner | PID absence, PID reuse, filesystem age and a caller-supplied boot string do not prove this owner is finished. A boot change alone does not identify which marker is present now. |
| Reconciliation of credential state, retained source and exact load journal/receipts                                                       | Worker termination cannot prove that no side effects occurred. Existing load/receipt rules remain authoritative.                                                                 |
| Durable deduplicated result and a guarded final release of the same marker                                                                | Crashes after a notice or reconciliation must not turn an unknown state into retry authority. A changed marker stays occupied.                                                   |

Missing, inaccessible, mismatched or interrupted evidence must remain occupied
with an actionable status. No age-based expiry, PID-only probe, inferred rollback,
new credentials or automatic source reimport is part of this packet. The current
supported route remains the documented operator reconciliation; this analysis
adds no marker-removal command or production recovery grant.

The added fixtures prove two narrower properties through runFridayMailboxWake:
an old marker remains occupied both before and after durable notice recording,
and replacing the marker during confirmed failure handling preserves the new
marker even after the notice commits. They do not simulate a physical reboot.

The next reproducible native exercise should use an isolated synthetic operator
store and private child supervisor: interrupt only the fixture launcher before
notice commit and after notice commit/before release, wait for its exact owned
Job Object to empty, restart the wake and verify occupied status, retained notice
count and unchanged fixture ledger. Existing native parent-exit tests establish
the job containment behavior separately; they do not establish this combined
wake/journal boundary. A real device reboot and production marker access are
outside that exercise. Until durable attempt/owner evidence is designed and
reviewed, no automated recovery can claim to distinguish a rebooted owner safely.

### Deterministic native interruption prerequisite

The existing Windows native test harness retains handles to its self-created
parent/supervisor/workers and proves their termination, but it runs a generic
worker rather than a notice-writing mailbox wake. The wake's production failure
path has no test-only pause or controller handshake between notice commit,
readback and marker release; those operations are synchronous. Observing SQLite
from another process and then killing a PID cannot establish the exact boundary.
This packet therefore does not attempt that interruption or claim a combined
native crash proof. No production instrumentation is added.

Two further fixtures inject exceptions through a test-only spy immediately
before recordAcquisitionAttention runs and immediately after its real SQLite
transaction returns committed, before the caller's independent readback. The
recording function's database still closes through its existing finally block.
Restarted wakes refuse the retained marker without another poll or load, the
fixture ledger is unchanged, and the reopened outbox contains respectively zero
or one notice. Re-recording the already committed notice preserves the count of
one. These are ordinary exception/fault-injection tests, not abrupt process
termination, power-loss durability, native job-empty or reboot evidence.

A future combined native test needs a fixture-only deterministic handshake at
both transaction boundaries, bound to the exact self-created launcher's retained
process handle and isolated operator root. The controller must establish its
observer handles before any termination, await the exact supervisor/job result,
and preserve uncertain fixture state on failure. Such a harness requires its own
review; production marker policy must not be relaxed to make the test pass.
