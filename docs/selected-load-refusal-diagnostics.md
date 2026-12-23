# Selected-load refusal diagnostics

The closed selected-load executor still rejects with
`RECOVERY_GMAIL_SELECTED_LOAD_SCOPE_EXCEEDED`. Its active/start/deadline tests
and minimum one-second lease headroom are unchanged. Diagnostics never grant
authority, renew a signed start or permit another import.

The operator error report can additionally carry one bounded `detail` label:

- `RECOVERY_SELECTED_LOAD_INACTIVE`
- `RECOVERY_SELECTED_LOAD_NOT_STARTED`
- `RECOVERY_SELECTED_LOAD_DEADLINE_EXPIRED`
- `RECOVERY_SELECTED_LOAD_LEASE_HEADROOM`
- `RECOVERY_SELECTED_LOAD_CHECK_<line>_<column>` for another executor check

The last form records only the caller position in the fixed executor module.
Look it up in the exact retained worker identified by its authenticated runtime,
not the current checkout. Never infer a deadline failure from elapsed duration
alone. The generic error and action remain available for older retained workers
and checks outside that module that provide no detail.

Only fixed labels and bounded numeric positions are copied from worker stderr.
The host requires the detail to accompany the same scope-refusal JSON record;
unrelated records, arbitrary strings, paths and stack traces are discarded.
Worker diagnostics are never publication or recovery evidence.

Preserve the failed fixture's original physical inventory before diagnosis. A
later missing directory or altered artifact must still be refused. Do not create
staging directories, reconstruct receipts or refresh an expired start merely to
make inspection pass. Use the maintained inspection/recovery entry only where
its authenticated prerequisites hold.
