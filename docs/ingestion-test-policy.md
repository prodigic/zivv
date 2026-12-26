# Ingestion and recovery test scope

Operator direction, October 22, 2026: reduce routine recovery-test overhead while
preserving the full [Friday delivery requirements](friday-delivery-plan.md).

## Three levels of evidence

1. **Routine gate:** import/preflight, reconciliation, receipt replay, shared-store
   integrity, encrypted backup, weekly membership and normal publication behavior.
   Run the checks affected by a change, including type, lint and workflow checks.
2. **Targeted recovery checks:** exercise the changed recovery boundary and its
   refusal/retry cases. Reuse retained diagnostics and exact terminal results;
   do not restart an observed job merely because an observation timed out.
3. **Full recovery rehearsal:** machine loss, deleted/intermediate hosts, crash
   matrices and composed multi-batch restoration. Run at recovery milestones and
   before unattended activation, with explicit evidence for the affected contract.

The first two levels cannot prove the third. A manual Friday release does not
require every disaster-recovery rehearsal to pass, but its actual import,
publication and live-verification requirements still apply. Unverified recovery
requirements remain open under #78, #96, #106 and #38.

## Current implementation and next changes

The existing ingestion command and GitHub workflows still run the complete suite.
This document records the intended separation; it does not silently remove tests
or change the current workflow gates. Define explicit test manifests and verify
their membership before changing those gates. Keep every test assigned and retain
an explicit full-suite entry point. Record skipped and unresolved checks.

The main test workflow and Pages build currently repeat the ingestion suite.
Sharing a result is appropriate only when the prerequisite result proves the
required checks for the exact reviewed source commit and workflow policy. Do not
replace that binding with the latest successful run, a local report, or a result
from a different commit. A failed required publication check remains a blocker
until the gate is satisfied or its policy is explicitly changed and verified.

## Cost and diagnostics

Test execution consumes machine/CI resources. Model tokens are spent on agent
analysis, code and tool interactions, not by the local test process itself.
Do not attribute token or monetary savings without corresponding telemetry.
Prefer smaller-model inventories and fixtures, with Sol high handling authority
decisions, integration and sampled audits.

Capture phase timings and native failure reasons before repeating a slow case.
Preserve failed private fixtures without placing their contents in Git. Change
timeouts only when justified by measured work; do not use larger limits to hide a
missing terminal result or an unknown blocked operation.

## Native operator case groups (#345)

Test Suite assigns the 19 selected-load native operator cases to four independent
jobs. Each job compiles the maintained ETL runtime and executes its cases serially
with the original assertions and deadlines. Every job has its own checkout and
isolated fixtures; no mutable loaded store is shared. Core suites remain split
across two file shards. Test Summary requires all six ingestion jobs. Pages, ETL
and Release retain their complete ingestion gates.

Inspect the actual collected inventory or reproduce one required group:

```powershell
node scripts/run-selected-load-native-case-group.mjs --plan 4
node scripts/run-selected-load-native-case-group.mjs --group 1/4
```

The planner collects the real Vitest cases, sorts their complete names, creates
anchored literal matchers and proves a disjoint complete union. It refuses invalid
groups, another file/project or duplicate names. In GitHub Actions, HEAD must equal
GITHUB_SHA and tracked files must be unchanged before collection. No latest green
run is consulted. Full-suite entry remains npm run test:ingestion.

Set ZIVV_PROFILE_SELECTED_LOAD=1 locally for private phase durations. Output has
fixed phase/scenario labels and milliseconds only. One real operator CLI case
measured 708461 ms: common fixture 35832 ms; install 54072 ms; first, second and
third execution 107916, 98696 and 101623 ms. The common fixture included worker
copy/empty store 671 ms, source/capture ready 10118 ms, capture retirement 17164 ms
and relocation/runtime preparation 7877 ms. These boundaries locate repeated CLI
work; they do not establish its internal cause or a hosted CI speedup. The same
case passed via the new group entry in 762287 ms under different local load.

This changes Test Suite scheduling only. Main Pages' repeated complete suite can
still dominate publication time; #345 remains open until exact-head hosted
measurements justify further changes. No publication or recovery gate is removed.

The final local group-entry rehearsal including clean-checkout compilation failed
after 891939 ms: execute-third-selected-load returned
`RECOVERY_GMAIL_SELECTED_LOAD_SCOPE_EXCEEDED` after 137749 ms. The isolated
fixture was preserved privately. That scope rejection is unresolved; earlier
passes do not supersede it. Keep the CI scheduling change draft until localized
and exact-head checks pass. No signed deadline or authority guard was relaxed.

Platform inventory correction: Vitest collects 18 executable cases on Linux and
19 on Windows. The exact-name assertion retains the Windows-only interrupted
backup continuation case on Windows and all 18 common cases on both platforms.
The planner still partitions every case actually collected on that platform.

## Plan-only core rebalance experiment (#345)

`node scripts/plan-core-shards.mjs --plan` obtains the current core file
assignments from Vitest's configured execution sequencer, not from the unsharded
`--filesOnly` output. It checks the existing workflow's exact two serial core
commands and operator-native exclusion. The proposal moves only
`recovery-gmail-selected-load-next-gap-native.test.ts` from core-1 to core-2;
all other file assignments remain fixed. It refuses a changed balancing
assumption instead of applying stale timing data blindly.

The command separately collects the actual platform's cases without running
them. It proves complete, disjoint file coverage and preserves the multiset of
case identities, including repeated labels. Files with no executable platform
cases remain assigned. File hashes are checked before/after collection; the
output binds the workflow hash and source head. GitHub execution requires the
exact GITHUB_SHA and clean tracked files. There is deliberately no execution
mode, case selector, workflow edit or change to any deadline, fixture or gate.

Run the dependency-free refusal/conservation checks with
`node --test src/test/ci/core-shard-plan.test.mjs`. Six checks passed, covering
order independence, platform cases, missing/duplicate/foreign files or cases,
path traversal, changed assumptions, execution-mode refusal and a stale CI head.
The actual Windows entrypoint collected241 core files and2298 cases: old case
counts1159/1139 became1150/1148, with identical case inventory SHA-256
`44c872133b853bc29279daf1f54a04f08264cef48f83969cc5ea8803ec7a69ea`.
The first full collector attempt refused; the identical bounded diagnostic
collector and subsequent planner passed without changing its60s timeout.

Recorded same-head job timings suggest a lower core critical path if those
assignments are executed, but no timing gain has been measured. Linux inventory
and exact hosted execution still need verification before wiring this plan into
CI. Test Suite retains its existing core shards and required summary; Pages, ETL
and Release retain their full ingestion checks. The earlier native scope-refusal
hold remains unresolved. Do not treat this plan as activation or merge readiness.
