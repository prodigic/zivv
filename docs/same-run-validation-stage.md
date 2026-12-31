# Same-run validation consolidation: inactive implementation stage (#39)

Status: implemented as a call-only candidate with no caller. Active test.yml,
deploy.yml, publisher policy and publication consumers are unchanged. No test
execution, required context or production effect is skipped by this stage. It
cannot currently reduce live CI time; activation has the prerequisites below.

## Implemented DAG

The candidate `ci-pages-single-run.yml` contains one complete validation cohort:
enforced unit coverage plus Storybook, E2E, performance, lint/format/typecheck,
workflow audit and all ten ingestion groups. Their existing commands and steps
are preserved, with an explicit checkout ref bound to the actual github.sha
(including a PR's synthetic merge). One guarded artifact build runs in parallel
with those tests. It retains the current Pages production Vite command, ETL
compilation, preview check, configure-pages and upload-pages-artifact behavior.
The repeated Pages lint/type/unit/Storybook and second ingestion cohort are gone
inside this candidate. E2E/performance local builds remain unchanged.

After upload, a bounded streaming digest seals the exact artifact.tar against
actual source commit/tree, workflow run/attempt, event/ref and artifact ID. The
name is derived from run ID and attempt, preventing retry attempts from selecting
an earlier attempt's archive. The pinned official download-artifact action reads
only that ID from the current run, with no cross-run token, repository or run
input. The proof job rejects wrong source/tree/event/ref/run/attempt/name/ID/hash,
extra/missing files, links and changed bytes. It performs no data-schema or TAR
semantic attestation: existing full dataset/artifact/live validation remains
required by publication consumers.

Test Summary always runs. It requires every validation result, the build and the
artifact proof; missing, failed, skipped or cancelled required results refuse.
Only explicitly selected controlled mode permits the legacy artifact proof to be
skipped, while all code tests and build validation remain mandatory. Publisher
classification is copied from the existing fail-closed gate. Controlled mode
never configures/uploads/deploys a legacy Pages artifact. Deployment requires
successful same-run Summary and proof, exact source/run/attempt and a legacy main
push. A snapshot-only input is rejected for automatic events and cannot deploy.
The existing build/deployment job permissions are retained; test jobs stay read
only. No user, repository or branch-protection permission is changed.

Main build concurrency retains the legacy main key. PRs retain separate keys;
develop and manual validation use separate non-production keys. Deployment keeps
the existing pages concurrency group and does not cancel in-progress work.

## Evidence and expected gains

Exact #359 PR runs: Test52892106765 =2h22m17s and Pages52892106760 =2h53m17s.
Summing the ten duplicate Pages ingestion job durations gives33,066 seconds,
**551.1 gross elapsed runner-job minutes** removed per equivalent validation
pair. This is not rounded billing or measured net savings. New proof/setup work
and artifact transfer offset a small unmeasured amount; other duplicated builds
and PR-to-main, ETL and Automated Release repetitions remain separate work.

Those two workflows were parallel. Do not claim2h53m of wall-clock savings. With
the observed Test schedule retained, a single validation cohort models roughly
2h22m plus final guard/deploy overhead, about31m below the old combined wait.
With no queueing, the observed longest job bodies give a roughly97–111 minute
critical path, not a forecast. The #359 core-1 jobs waited45m32s/60m01s to start;
removing a competing cohort should ease resource pressure, but other workflows,
runner availability and run-to-run variation remain. Hosted proof is required.
Moving the approximately2-minute artifact build before the long tests removes
that serial tail; it does not itself explain the larger queue-related model.

Local collection, without executing tests or browsers, confirms12 unit files in
both the combined and enforced-coverage configurations plus16 identical
Storybook files. The source-level test checks all retained validation steps and
the exact ten-group matrix. Node fixtures exercise artifact and result failures,
the actual deploy expression and actual snapshot guard shell. Windows tests use
a normal directory junction to verify reparse refusal without any privilege
change; Linux exercises a file symlink. No production source, ledger, cutoff or
credentials are involved.

## Activation prerequisites: code migration, not a new permission request

1. Finish #360's exact current checks and normal merge; reconcile this stage to
   that reviewed main. No competing full CI or PR was opened while it ran.
2. Add a closed source-versioned single-run policy and consumer tests. Current
   web ACK explicitly requires one deploy.yml run and another test.yml run, plus
   separate ingestion prefixes and a github-pages artifact. Do not fake a second
   run ID or silently relax those checks. The new policy must require the same
   run/attempt for both binding fields, all single-run checks including Summary
   and artifact proof, and the exact attempt-derived artifact name/ID/digest.
   Historical absent/six-group and schema1/ten-group dual-run replays must remain
   unchanged. Keep all negative source/event/attempt/job/artifact/live tests.
3. Keep the legacy observation workflow path deploy.yml and migrate the explicit
   web/legacy/controlled release contracts as needed. Controlled candidate
   publishing remains separate; no flag, permission or scheduler activation is
   part of this work. Exact artifact/data inventory and fresh/cached desktop/
   mobile verification, ACK and private recovery boundaries remain mandatory.
4. Promote the reviewed candidate DAG into deploy.yml, preserving automatic
   main/develop/all-PR validation and main-push-only deployment. Remove duplicate
   automatic test.yml triggers only in that coherent migration; preserve its
   explicit manual snapshot workflow. Keep existing required check names or
   perform a proven owner-approved migration. Main was observed unprotected with
   no applicable rules; recheck read-only before activation. No settings changed.
5. Obtain fresh exact hosted PR proof: complete Linux case/coverage conservation,
   publisher flag failures, wrong SHA/event/run/attempt, missing/failed/skipped/
   cancelled checks and Summary, artifact mismatch, controlled-mode isolation and
   no early deploy. Observe actual artifact ID/name/digest and actual checkout
   tree. Merge only through normal gates, then verify the exact main run and live
   artifact with existing maintained consumers. No forced rebuild/deployment.

This stage deliberately leaves those activation changes unmade. The current
historical consumers would reject a single-run or attempt-named artifact, so
activating the candidate alone would strand acknowledgement. A first hosted
failure-only retry retaining an older artifact also fails closed; regenerate the
complete same-run proof in a fresh full attempt. This is separate from any future
authenticated cross-workflow or PR-to-main result reuse; none is granted here.

Official interfaces inspected: [upload-pages-artifact](https://github.com/actions/upload-pages-artifact/blob/v3/action.yml),
[download-artifact](https://github.com/actions/download-artifact/blob/d3f86a106a0bac45b974a628896c90dbdf5c8093/action.yml),
[deploy-pages](https://github.com/actions/deploy-pages/blob/v4/action.yml).
