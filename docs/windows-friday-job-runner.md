# Windows Friday Job Object runner

The Windows recovery supervisor starts a worker inside a private Job Object. The
runner uses the authenticated Node executable, an explicit working directory,
and the exact worker arguments supplied by the supervising process. Only
standard input, output, and error handles reach the worker. A caller can send a
private recovery frame on stdin.

A supported setup uses Windows 10 or 11 with process creation job-list support.
The runner assigns the job at process creation, verifies membership before
resuming the worker, and waits for the whole job to empty. An unconfirmed stop
requires operator inspection before a retry. [Microsoft process creation and
handle inheritance](https://learn.microsoft.com/en-us/windows/win32/procthread/creating-processes),
[Process thread attributes](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute)

The runner retains a handle to its Windows-reported launching process. If that process
dies, the runner terminates the owned job and checks that it has reaped the
worker. If the runner itself dies, Windows kills the job when its last job
handle closes. The caller must still reconcile effects after a lost
response. [Microsoft Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)

Use a trusted local build of the reviewed source. The Windows native fixture
compiles it with the built-in 64-bit .NET Framework compiler and verifies its
process behavior using only synthetic workers.

```text
WindowsJobRunner.exe <launcher-pid> <deadline-ms> <local-node-exe> <local-working-dir> [worker-arguments...]
```

The launching process supplies its PID directly. When it needs the runner to
report unexpected launcher death, start the runner detached with hidden
windows and piped standard streams. This leaves the runner alive to observe
the launcher exit. [libuv Windows child process behavior](https://github.com/libuv/libuv/blob/v1.51.0/src/win/process.c#L988-L1035)

| Exit code | Meaning                                                                                 |
| --------- | --------------------------------------------------------------------------------------- |
| 0         | Worker succeeded and the job is empty.                                                  |
| 220       | Worker failed and the job is empty.                                                     |
| 221       | Deadline elapsed and the owned job is empty.                                            |
| 222       | Launcher exited and the owned job was stopped and reaped.                               |
| 223       | Setup was refused before the worker could run.                                          |
| 224       | The runner could not confirm the outcome. Inspect the retained attempt before retrying. |

The selected-load evidence installer and retained first and second executors use this job runner on Windows. Its host
build verifies the reviewed source hash, compiles with the fixed system compiler
in a new private temporary directory, and launches the authenticated retained
Node worker through the runner. The host verifies the installed evidence before
returning success. Missing build support refuses before a retained process starts.
The other retained launchers and scheduler-context
rehearsal remain separate integration work.

## One explicitly supervised mailbox poll

After building the reviewed checkout with `npm run build:etl`, provide a private
UTF-8 JSON file with the two absolute directories, confirmed mailbox account,
Friday edition and canonical UTC scan start. Keep the configuration outside the
repository. The frame holds no access token, refresh token or message body.

```json
{
  "credentialDirectory": "C:\\private\\zivv-gmail",
  "operatorDirectory": "C:\\private\\zivv-operator",
  "expectedAccountId": "<confirmed-mailbox>",
  "expectedEditionId": "2026-11-20",
  "scanStartsAt": "2026-11-19T08:00:00.000Z"
}
```

```powershell
Get-Content -LiteralPath "$privatePollConfig" -Raw -Encoding utf8 |
  node scripts/steve-gmail.js poll-friday-supervised --worker-budget-ms $workerBudgetMs
```

Choose and review the worker budget for this host before each rollout. The
command requires an explicit integer from 1 to 600000 milliseconds. That budget
covers the full worker process and its descendants, including credential
refresh, the fresh search, local handoff and in-process retries. The search
also has its own read budget. Monday midnight Pacific remains the deadline for
starting another capture. The supervisor emits a bounded result without
mailbox identity, paths, secrets, or receipt bodies.

A confirmed stop proves that the job was reaped. A stopped or unconfirmed
result can still leave a durable batch, or a refresh-token rotation that needs
inspection. Check the private handoff and credential state before relying on
a subsequent invocation. If the provider revoked the old token before the
replacement was committed, follow the existing private credential renewal
procedure. The parent does not rerun the job automatically.

The regular `poll`, `poll-friday`, and manual import commands remain available.
This entry point registers no scheduled task.

The retained Gmail restart rehearsal runs the production poll and credential
handoff libraries inside fresh Windows workers supervised by the Job Object.
A synthetic Friday wake restores the exact pending signed capture before
credential access. A second worker at Monday midnight returns the review
boundary without running capture. Both preserve the signed batch. The
rehearsal uses a controlled clock and a forbidden network adapter. A real
Windows restart and a scheduled run remain separate acceptance steps.

## Plan a recurring mailbox wake

After building the reviewed checkout, inspect the edition and UTC boundaries
for the current wake without credentials or a mailbox request.

```powershell
node scripts/steve-gmail.js plan-friday-wake --early-scan-days 1
```

The operator supplies zero to four Pacific calendar days before Friday.
The example opens the search at Thursday midnight. The selected edition
stays current through Sunday. At Monday midnight the plan moves to the
next edition and its own opening instant. Earlier editions still require
the existing retained-evidence and review paths for unresolved work.
The plan reports the existing Friday publication and missing-source
boundaries. A periodic caller must still use the supervised poll, retain
evidence and follow the existing load and publication controls. The command
neither registers a task nor invokes a worker.

## Run one explicit wake through load

Use a reviewed checkout that already has its production build dependencies
and private SQLite layout. Keep the JSON configuration outside the worktree.
Include the absolute credentialDirectory and operatorDirectory, the
confirmed expectedAccountId and the reviewed integer earlyScanDays. To
queue missing-source notices, add the optional settings described in
[the Gmail handoff runbook](steve-gmail-durable-handoff.md).

```powershell
Get-Content -LiteralPath "$privateWakeConfig" -Raw -Encoding utf8 |
  node scripts/steve-gmail.js run-friday-wake --root "$reviewedCheckout" --worker-budget-ms $workerBudgetMs
```

The wake selects the current Pacific edition. Before its opening time it
returns without touching the store or starting a process. In the window it
confirms that the configured checkout uses the same physical operator
directory before starting the supervised mailbox worker. When the worker
returns a confirmed capture or mailbox scan for that edition, the command
uses its retained receipts and stops at load. The result shows the mailbox
status and aggregate load outcome. When a confirmed scan finds no source,
the wake retains the validated absence evidence and the instant covered by
that scan. The notice planner can use it to determine whether the missing
source deadline was reached. A missing or invalid scan report fails
before load. Refused or uncertain worker results are handled by the
existing evidence and retry paths. A receipt that
requires attention stays visible as a nonzero result.

Each wake creates one empty `friday-mailbox-wake-active` directory in the
canonical private operator store. A second wake sees
`FRIDAY_MAILBOX_WAKE_OCCUPIED` before it starts a mailbox worker. The first
wake owns the marker through mailbox polling and retained-source load. A
confirmed return clears the marker. A confirmed native worker failure can also
clear it after a configured acquisition-attention notice is durably queued and
read back; see [acquisition failures](friday-acquisition-failures.md). Other
exceptions or uncertain results leave it in place for reconciliation, including
across restarts.

If the marker persists, confirm that the launcher and its Windows job have
terminated. Reconcile the private credential state, retained capture and load
journal for the affected edition. Once those checks establish that the previous
wake is finished, remove the verified empty marker using the reviewed operator
store path. Preserve it and stop if any of that evidence is uncertain. This
guard applies to `run-friday-wake`. Standalone operator commands still depend
on the existing writer controls and manual coordination. A retained marker is
an unclassified operator artifact during recovery inventory capture.

Set `ZIVV_STEVE_ARCHIVE_DIR` in the Windows operator environment to the
existing private archive directory, for example `D:\archive\steveslist`.
The wake archives the same retained receipt selection used by load and
reports a separate archive status. Exact path and source identifiers are
recorded in the private audit beside the operator store. The wake's normal
report contains only the archive status and any safe reason. An empty
retained selection leaves the archive and audit untouched. Both the scheduled
wake and offline `load-retained` command exit with code 1 when the archive
needs attention. The JSON still reports the load outcome and counts. For
example, `status: "loaded"` paired with `archive.status: "needs-attention"`
means the load is committed and the archive requires review. Resolve the
reported archive condition and replay the same retained receipt to finish
the archive. The load reuses its existing journal and ledger effects.

The budget limits the mailbox worker and its descendants. Normal load uses
the existing private writer controls. Use the offline load command when the
source has already been retained and the provider is unavailable. Freeze,
publication, notification delivery, task registration and operating-system restart
acceptance remain separate steps.

## Find the retained run for release preparation

Use the reviewed checkout after compiling the ETL. Supply a private JSON
document with the same `operatorDirectory`, `expectedAccountId` and
`expectedEditionId` fields used for offline retained load.

```powershell
Get-Content -Raw -LiteralPath "$privateRetainedLoadConfig" |
  node scripts/steve-gmail.js inspect-loaded-friday --root "$reviewedCheckout"
```

The command reads the exact source receipts and journal snapshot together.
It returns `continuation-found` with the existing `runId` once all retained
deliveries have succeeded load entries and their acquisition and load
artifacts. When the edition has a confirmed correction chain, it selects
the run at the end of that chain. A missing source, incomplete load,
unresolved correction or ambiguous run requires attention and exits 1.
Keep the output private.

Pass the returned run ID to the existing [journaled release stages](journaled-candidate-stages.md).
The controller reacquires the writer lease and revalidates the sources,
load artifacts and current state before proceeding. Use the [edition
freeze instructions](journaled-edition-freeze.md) to choose the reviewed
initial cutoff or reuse an existing frozen edition. Resolve archive
attention separately using the wake result and private archive audit.

## File-backed input for Windows Task Scheduler

Use the reviewed Node executable and compiled checkout. Task Scheduler can
invoke the same command directly with an absolute config path. Store that
JSON in private local storage outside Git and protect it under the task
principal. Keep OAuth credentials in the separate Windows credential store.

Plan the current wake with the same JSON before reviewing the task action.

```powershell
& $nodeExe "$reviewedCheckout/scripts/steve-gmail.js" plan-friday-wake --config-file "$privateWakeConfig"
```

Use the reviewed checkout as the task action's working directory. The
explicit action is equivalent to this PowerShell invocation.

```powershell
& $nodeExe "$reviewedCheckout/scripts/steve-gmail.js" run-friday-wake --root "$reviewedCheckout" --worker-budget-ms $workerBudgetMs --config-file "$privateWakeConfig"
```

The file must be an ordinary single-link local file. The command reads a
bounded snapshot and refuses it if it changes during the read. The
plan-only invocation emits the edition and timing without opening the
operator store or starting Gmail. Review the task principal, missed-wake
behavior, retained claim handling and restart rehearsal before activation.

## Prepare a disabled Windows task definition

Build the reviewed checkout, then run the file-backed wake plan. To prepare
an inactive Task Scheduler definition, pass a private JSON document with
these fields.

- `nodeExecutable` is the local reviewed `node.exe`.
- `checkoutRoot` and `privateConfigFile` are the same absolute paths used in
  the file-backed plan.
- `runAsSid` identifies the reviewed Windows operator account.
- `startUtc` is the first wake in UTC using ISO format with milliseconds.
- `repeatIntervalMinutes`, `workerBudgetMs`, and `taskExecutionLimitMinutes`
  are the reviewed cadence and limits. Leave time for load and archive
  after the bounded mail worker finishes.

```powershell
Get-Content -Raw -Encoding utf8 -LiteralPath "$privateTaskPlan" |
  & $nodeExe "$reviewedCheckout/scripts/plan-windows-friday-task.js"
```

The command prints a disabled Task Scheduler XML definition. The wake
itself chooses the Friday edition in Pacific time. Windows can start an
overdue wake when the host becomes available and ignores a new instance
while the task is running. The private wake marker also covers
independently launched wakes.
[Task Scheduler settings](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/new-scheduledtasksettingsset)

The proposed principal uses a limited password logon for execution after
logout. The reviewed account must own the private files and DPAPI grants.
Validate that principal in a controlled restart rehearsal and separately
authorize registration and activation.
[Windows task logon types](https://learn.microsoft.com/en-us/windows/win32/api/taskschd/ne-taskschd-task_logon_type)
