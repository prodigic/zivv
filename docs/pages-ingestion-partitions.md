# Pages ingestion partitions

The legacy Pages build waits for all six ingestion partitions in the same
workflow and checkout. Four serial groups cover the complete operator-native
case inventory; two serial core shards cover every remaining ingestion file.
The existing Test Suite partition commands, setup and inventory are reused
exactly. The case collector retains platform-specific cases and fails closed
on a changed/ambiguous inventory or GitHub head. No test assertion, natural
expiry wait, signed deadline or fixture isolation is shortened.

The Pages build requires the publisher-mode selector and every ingestion job
to succeed before any build/configure/upload step. Failure, cancellation and
skipping do not admit the build. Controlled publication still skips legacy
effects, and production deployment still requires the admitted main push.
No latest-green result from another workflow is consumed.

Evidence motivating this change: Pages run51822757588 stopped at the hosted
six-hour ceiling during ingestion checks. Earlier same-head observations had
an unpartitioned operator-native file taking15348832ms, versus a longest
native-group job of3972000ms. Core jobs were14839740ms and5436010ms. These
are observed different-job timings, not a controlled end-to-end benchmark.
The existing plan-only gap-file rebalance is not activated by this change.

Acceptance requires the exact new head's normal Test Suite and Pages checks,
including the actual Linux file/case inventory. Local Windows policy/inventory
checks alone do not prove hosted completion, eliminate the historical native
failures, or authorize production runner activation. The original failed runs
remain evidence. Do not retry a cancelled six-hour run blindly or increase an
authority/test deadline to obtain success.
