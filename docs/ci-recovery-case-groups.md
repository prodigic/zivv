# Isolated groups for slow recovery cases

The complete ingestion suite remains required in both Test Suite and Pages.
Two recovery files previously ran serially inside core-1. In the successful
main Pages run 52676742115, core-1 took 2h59m16s. Its log reports
3,875,117ms for `recovery-gmail-selected-load-next-gap-native.test.ts`
(nine cases) and 2,455,808ms for
`recovery-gmail-selected-pending-intent-native.test.ts` (five cases).
Those file durations total about 105 minutes; this is a measured historical
baseline, not the expected duration of a new group.

The workflows now require ten independent ingestion jobs: the existing four
native operator groups, four recovery groups, and the remaining two core
shards. Only the two named recovery files move out of the core shards. Their
case bodies, assertions, fixture isolation, retry/lease deadlines and timeouts
are unchanged. Each new job receives its own checkout and runs one group with
one Vitest worker. No fixture is shared between cases or jobs.

The maintained entry points are:

```sh
node scripts/run-slow-recovery-case-group.mjs --plan 4
node scripts/run-slow-recovery-case-group.mjs --group 1/4
```

The runner performs the normal TypeScript pretest build before collecting
cases, including in a clean checkout. It accepts only the two exact files in
the ingestion project, sorts file/name pairs deterministically, and assigns
cases round robin. The present 14-case inventory yields groups of 4/4/3/3.
Anchored, escaped name patterns must select each collected case exactly once.
Duplicate names, missing files, foreign projects/files and invalid groups
refuse execution. Newly collected cases are included; the workflow regression
also pins the currently reviewed nine/five counts, so a changed inventory
requires an explicit test update.

GitHub execution binds to the actual checked-out `GITHUB_SHA`, including a
pull request's synthetic merge commit, and requires clean tracked inputs.
The runner records file digests and the complete inventory digest and
rechecks source identity after compilation/collection. This grants no
cross-run test reuse or data-only skip authority.

`ci-workflow.test.ts` executes both shell dispatch and the configured Vitest
file sequencer. The two core shards must be disjoint and cover every other
maintained file exactly once. The original native group conservation and
Windows-only case checks remain. The new groups must select the complete real
two-file collection without overlap. Workflow Validation runs the new bounded
Node planner/refusal tests. Pages still waits for every matrix job; web
publication verification reads the closed group policy from the exact release
commit and requires all ten successful groups in both main workflows. Missing
or failed recovery jobs refuse ACK. An authenticated 404 for this policy at
a historical source retains its original six-group contract; failed or malformed
policy responses never fall back. The workflow regression binds the committed
policy to both actual matrices. This preserves replay of pre-split releases.

Local Windows validation proved the actual plan and complete workflow
inventory without running the long native cases on tiny. Hosted Linux jobs
must establish all-case execution and actual wall time before merge. No
hosted speedup is claimed from equal-count grouping or from the historical
file averages. More jobs can increase runner queue time and total setup work;
the measured end-to-end critical path, rather than the sum of durations,
determines the benefit.

This change does not alter source acquisition, live data, canonical cutoffs,
backup classification, authentication, Reddit, email, or scheduler activation.
It tracks #345; authenticated test-result reuse remains separate work in #39.
