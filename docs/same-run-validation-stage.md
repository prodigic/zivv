# Same-run Test and Pages validation (#39)

The source configuration has one automatic workflow, `deploy.yml`, for main and
develop pushes and all PR targets. `test.yml` retains only its explicit manual
snapshot input and the full review jobs. No permission, branch-protection,
controlled-publisher flag or scheduler change is part of this migration.

## Implemented DAG

The canonical `deploy.yml` contains one complete validation cohort:
enforced unit coverage plus Storybook, E2E, performance, lint/format/typecheck,
workflow audit and all ten ingestion groups. Their existing commands and steps
are preserved, with an explicit checkout ref bound to the actual github.sha
(including a PR's synthetic merge). One guarded artifact build runs in parallel
with those tests. It retains the current Pages production Vite command, ETL
compilation, preview check, configure-pages and upload-pages-artifact behavior.
The repeated Pages lint/type/unit/Storybook and second ingestion cohort are gone
inside the automatic workflow. E2E/performance local builds remain unchanged.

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
artifact proof and legacy Pages configuration; missing, failed, skipped or
cancelled required results refuse.
Only explicitly selected controlled mode permits the legacy artifact proof and
Pages configuration to be skipped, while all code tests and build validation remain mandatory. Publisher
classification is copied from the existing fail-closed gate. Controlled mode
never configures/uploads/deploys a legacy Pages artifact. Deployment requires
successful same-run Summary and proof, exact source/run/attempt and a legacy main
push. Automatic E2E always runs the full suite. The separate manual snapshot workflow
has no Pages deployment and cannot authorize a main publication.
The validation/artifact build keeps the former Test build’s read-only role.
Pages configuration alone retains the former legacy build’s Pages-write role,
runs only in legacy mode and has no checkout/npm/application steps. Deployment
retains its existing legacy-only role. Every effective controlled-mode job is
read-only; both skipped legacy roles are required by Summary to stay skipped. No user, repository or branch-protection permission is changed.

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

## Source policy, consumers and recovery

The exact producing source commit selects the validation contract through
`.github/ingestion-partitions.json`. Its absence preserves historical six-group
releases; schema1 preserves historical ten-group dual-run releases and their
original job prefixes/artifact name. Schema2 is a closed object with topology
`same-run` and the exact ten partitions. Unknown keys, topology or partitions
refuse. No operator CLI flag selects another contract.

For schema2 web ACK, `runId` and `testRunId` identify the **same** actual
workflow run; both attempt fields identify that same current attempt. Operators
must not invent a second run or use the latest unrelated green run. The
consumer requires the exact successful main-push deploy.yml run, its complete
attempt-scoped twenty-one-job inventory and successful critical steps, including
Summary and artifact proof. GitHub commit/tree and artifact metadata bind the
durable producer record to the reviewed producing source.

The build uploads `pages-proof-RUN-ATTEMPT`, containing the source commit/tree,
run/attempt/event/ref, Pages artifact ID/name and complete inner-TAR hash. Its
provider ID, name, run/source, size and ZIP digest are verified; arbitrary JSON
cannot authorize publication. The complete artifact listing must contain one
producer receipt and one Pages archive under the exact attempt-derived names.
The current run is checked again after acquisition. Deployment explicitly uses
`github-pages-RUN-ATTEMPT` rather than the action's default name; the official
deploy-pages action lists this workflow run and refuses zero or multiple matches.

The maintained web ACK still checks all public files, exact source manifest,
fresh/cached desktop/mobile routes, rollback bytes, source/ledger identity,
cutoff and publication time. It checks authority both before and after live
verification, requires them to agree, and binds the same-run authority into the
existing retained verification record. A changed retained authority refuses
replay. Historical verification/receipt serialization remains unchanged. The
new record does not consume or advance the separate canonical email cutoff.

The read-only `node scripts/plan-core-shards.mjs --plan` entry point now selects
the closed canonical workflow and audits both unchanged core assignments. It
excludes the three dedicated native/recovery files, conserves every collected
case including platform cases and duplicate labels, and binds source/workflow/
policy/test-file hashes. It grants no execution or test-reuse authority. Its
historical gap-file rebalance API and negative regressions remain available;
the current CLI makes no new balancing proposal. The exact ten-group shell and
all native/recovery collection are independently checked by ci-workflow tests.
Automated Release's manual-test paths-ignore remains a trigger filter, not a
success/reuse gate; ETL and packaging validations remain unchanged.

## Merge and hosted verification gates

The migration retains Test Summary and all existing Test job names. Duplicate
Pages ingestion/build contexts are replaced by that same cohort, its Build Test
and Pages Artifact Proof. Main was rechecked read-only on December31 at
ca997787: protected=false and no applicable branch rules. No repository setting
was changed; recheck current rules/required contexts and fresh base before merge.

Before ordinary merge require exact PR-source Linux success for the one
canonical workflow: all ten groups and coverage/E2E/performance/lint/workflow
checks, complete Summary and exact archive proof. The PR deploy job must remain
skipped. Review actual provider run/attempt, producing checkout SHA/tree,
artifact ID/name/digest and producer record. Source tests cover mismatched,
missing, skipped, failed and cancelled evidence, publisher inconsistency and
manual/PR deployment refusal. A failure-only retry that retains older-attempt
artifacts fails closed; regenerate a complete proof in a fresh full attempt.

After merge, observe only the intended exact main run and attempt. A successful
workflow is not live proof: existing full artifact/data/live/ACK and private
recovery procedures still apply where publication acknowledgement is required.
Do not reimport or advance a source cutoff for this code-only change. Hosted
runner-minutes and wall-clock gains must be measured; the earlier31-minute model
is not a promise. This is separate from PR-to-main or cross-workflow result reuse;
neither is authorized by this implementation.

Official interfaces inspected: [upload-pages-artifact](https://github.com/actions/upload-pages-artifact/blob/v3/action.yml),
[download-artifact](https://github.com/actions/download-artifact/blob/d3f86a106a0bac45b974a628896c90dbdf5c8093/action.yml),
[deploy-pages](https://github.com/actions/deploy-pages/blob/v4/action.yml),
[current-run artifact selection](https://github.com/actions/deploy-pages/blob/v4/src/internal/api-client.js).
