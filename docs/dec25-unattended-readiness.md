# December 25 unattended Friday readiness

Tracking: [#38](https://github.com/prodigic/zivv/issues/38). Inspection date:
December 19, 2026 Pacific. Inspected main: `6b378267db211d602426eeabcce6cd8fb9f26194`.
This is an implementation and acceptance inventory, not an activation receipt.

## Implemented increment

The maintained weekly CLI could exit 0 without running when its argument named
a Windows junction path and Node resolved the module to the physical checkout.
The December 18 operator run encountered this failure. The CLI now compares
physical paths to recognize its entry point. Importing it still does not execute
the command. Source selection, freeze, publication and credential policies are
unchanged.

The Pages workflow also gives each PR its own build queue, so PR checks do not
wait on or replace pending production builds. Main keeps the exact
`legacy-pages-build` queue, `cancel-in-progress: false` is unchanged, and only the
existing guarded main deployment job can enter the `pages` production queue.
Every ingestion/publication check still runs. This removes queue coupling; it
does not shorten the long native recovery fixture.

The real CLI regression creates a temporary linked checkout and a new private
SQLite fixture. It prepares one December 25 edition, retries the same freeze,
acknowledges that fixture, and checks membership, cutoff and catalog revision
against its encrypted snapshot. Invalid linked commands must exit 1 with useful
diagnostics. This is a weekly CLI rehearsal, not the full scheduled pipeline.

```powershell
node node_modules/typescript/bin/tsc --project tsconfig.build.json
node node_modules/vitest/vitest.mjs run --config vitest.ingestion.config.ts --configLoader runner src/test/ingestion/weekly-edition-cli.test.ts
```

The existing manual commands remain supported:

```text
node scripts/weekly-edition.js prepare --id EDITION --cutoff REVIEWED_ISO --root CHECKOUT
node scripts/weekly-edition.js mark-published --id VERIFIED_EDITION --root CHECKOUT
```

The second command records weekly state; it does not verify deployment. The
operator or controller must first verify the exact deployed candidate.

## Existing implementation and missing acceptance

| Area              | Maintained implementation                                                                                                                                    | Remaining acceptance                                                                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows ownership | `windows-job-runner.cs` and `steve-gmail-friday-supervised.ts` bound the worker and descendants with a Job Object.                                           | Rehearse the configured principal, logout/reboot, missed wake and confirmed child reaping on the intended host.                                                                                                                  |
| Scheduler         | `plan-windows-friday-task.js` emits disabled XML for the file-backed `steve-gmail.js run-friday-wake` action.                                                | No Zivv/Steve/Friday Windows scheduled task was found during inspection. No task was registered or enabled.                                                                                                                      |
| Gmail             | Authenticated acquisition/handoff and the separate Windows credential store preserve original evidence.                                                      | Confirm native OAuth configuration and mailbox under the task principal. A Codex connector grant is not a local refresh credential.                                                                                              |
| Timing and alerts | Pacific wake planning, verified absence evidence and durable operator notice/outbox modules exist.                                                           | Rehearse Friday 18:00 missing-source handling and catch-up/corrections through Sunday. External delivery requires its separate approved grant and required draft approval.                                                       |
| Idempotent load   | Retained intake, weekly journal, leases, reviewed load and frozen-edition artifacts preserve run identity and effects.                                       | Rehearse the installed entry point with repeated triggers and restarts, including after freeze, against isolated fixtures.                                                                                                       |
| Release handoff   | `steve-gmail.js inspect-loaded-friday` finds the successful load; `run-weekly-import.js` exposes journaled release continuation.                             | The scheduled mailbox wake currently ends after load/archive. It does not continue publication or Reddit delivery.                                                                                                               |
| Newsletters       | Existing routes render Local Acts and Recently Added with attribution and regional footers.                                                                  | Rehearse exact renderer Raw/Copy bodies through the installed delivery path without a full-week section.                                                                                                                         |
| Reddit            | The operator path uses the verified account and independent regional receipts. Unmerged PR #336 proposes browser draft preparation.                          | Confirm supported unattended authentication. Prove first-post restart and uncertain-submit reconciliation in the existing test scope; do not repost Dec18 or rehearse in production communities.                                 |
| Pages and ACK     | Exact-candidate publisher, live inventory/cache/browser checks, rollback and verified acknowledgement modules exist. Legacy main publication remains active. | Connect post-CI continuation without Codex usage, preserving candidate/deployment identity. Prove slow/failed deployment retains the last good release. Publishing flags stay disabled until mode-transition prerequisites pass. |
| Backup            | Shared-ledger snapshots and private operator recovery capture/verify exist.                                                                                  | Rehearse coherent restore and report full-capsule limitations honestly. Any external completion email remains subject to draft approval.                                                                                         |
| Monitoring        | Durable notices and independent-start watchdog/registry modules exist.                                                                                       | Confirm approved notification configuration and independent coverage. Separate readiness/Dec25 watchdog scheduling belongs to the root thread; do not duplicate it here.                                                         |

See [Friday delivery plan](friday-delivery-plan.md),
[Windows runner](windows-friday-job-runner.md),
[stage contracts](weekly-stage-contracts.md),
[mode transition](publisher-mode-transition.md) and
[operator recovery](operator-recovery.md).

## Local verification evidence

On the inspected Windows host, 25 weekly/CLI/freeze checks passed, including the
new linked-entry regression. Another 22 existing native/configuration checks
passed: file-backed wake CLI, disabled task XML accepted in memory by the
scheduler, supervised historical poll, and Job Object descendant cleanup after
launcher death and runner death. The historical poll fixture never opened a
credential or operator directory. No task was registered or enabled. An
additional 80 existing workflow contract checks passed, covering publisher-mode
refusals, the unchanged deployment lock and complete CI partition membership.

The additional suites were `friday-wake-config-file.test.ts`,
`windows-friday-task-plan.test.ts`, `steve-gmail-friday-supervised-native.test.ts`
and `windows-job-runner.test.ts`, using the same ingestion Vitest configuration.

These are isolated component and CLI results. They do not establish an
authenticated Gmail-to-Reddit-to-Pages run, OS reboot recovery, first-post
reconciliation or full-pipeline activation acceptance.

## Measured CI bottleneck

Follow-up: [#345](https://github.com/prodigic/zivv/issues/345).

Completed exact-head Pages [run 50420066840, job 155567913553](https://github.com/prodigic/zivv/actions/runs/50420066840/job/155567913553),
source `cbc91f26f6fa58737c96429aef4af2cab637450f`:

- Ordinary tests: 28 files passed, 13.37 seconds.
- Ingestion: 232 files passed, 8 skipped, 17,858.56 seconds wall time.
- `recovery-gmail-selected-load-next-operator-native.test.ts`: 16,148,057 ms.
- `recovery-gmail-selected-load-next-gap-native.test.ts`: 4,934,534 ms.
- `recovery-gmail-selected-pending-intent-native.test.ts`: 2,841,383 ms.

These are observed Vitest durations, not additive wall times. The long operator
recovery fixture is on the critical path. This locates the delay; it does not
identify the cause inside that fixture. Profile setup and replay phases before
changing execution. Preserve the assertions and release gates. Pages, ETL and
automated release each invoke the full ingestion suite; the separate Test Suite
also runs its maintained partitions.

## Activation boundary

This increment does not activate a schedule or publishing flag, change a production Windows
principal/ACL or credential scope, or replace authentication. Dec18's ledger,
frozen candidate and existing Reddit posts remain intact.

Before staging December 25 activation, verify:

1. The always-available host, stable Node runtime, task principal and existing
   private native Gmail/notification configuration. Prove the account can use
   its DPAPI-protected shared store after logout and reboot.
2. Supported authorized Reddit authentication and the existing test scope.
   Do not extract connector/browser credentials or request broader grants.
3. Versioned release continuation that reacquires the edition lease and resumes
   exact state after CI through Pages verification, cutoff ACK and backup,
   without a live Codex conversation.
4. Retained full-pipeline drills for duplicate trigger, missing source, freeze
   restart, first-post restart, uncertain submit, slow/failed deployment,
   last-good preservation and deduplicated alert.
5. A reviewed disabled task definition and successful restart/missed-start
   rehearsal, no competing writer, and approved notification behavior.

The target edition is December 25, 2026 Pacific. No enabled schedule is recorded.
Two observed scheduled Fridays remain part of overall #38 acceptance after the
pre-activation rehearsals pass.

## Native continuation checkpoint

The optional [file-backed continuation](friday-release-continuation.md) now
reuses an authenticated successful load and frozen run through exact candidate
validation and renderer exports. An isolated real Windows CLI rehearsal built
the app, compared both Raw/Copy/clipboard bodies, repeated without a second
import/build, rejected a changed draft and resumed after exact restoration.
Both disabled wake and continuation XML plans were accepted in memory; neither
was registered.

Controlled installations delegate pending CI/native verification and ACK to the
existing journaled publisher, followed by verified full or explicitly limited
backup. Isolated authenticated-load rehearsals cover pending verification, exact
cutoff ACK/limited backup, repeated resume and superseded/failed main runs.
Legacy mode is a pinned read-only observer and cannot ACK even a green run. Its
exact artifact/live verification bridge remains required; flags stay disabled.

Read-only inspection as tiny\geekfreak found no scheduled action for the maintained
mailbox wake and no approved configuration pointer in the canonical operator
directory. This is not a claim that no grant exists elsewhere. The minimum
owner input is the local path of an already approved private native config; if
none exists, provisioning is an owner prerequisite through the documented
private stdin flow. Do not request credentials in chat or change ACLs.

Supported Reddit authority remains unconfirmed after a human-verification
restriction. No Reddit browser work, test posting, email or schedule activation
is included in this checkpoint. Overall #38 acceptance remains incomplete.
