# CI producer evidence prototype (#39)

This is a read-only diagnostic, disconnected from every workflow, release gate
and publisher. It never authorizes test reuse. Every success and CLI failure
retains `mayReuseTests: false` and `fullTestsRequired: true`. Its JSON is not an
attestation and must never be accepted as authority because a caller can forge a
file or a boolean field.

## What the prototype binds

The caller supplies one exact repository-scoped tuple: workflow kind, run ID,
run attempt, selected executing job ID, advertised PR head, intended tested base,
observed checkout commit and candidate commit. There is no latest-green lookup.

The observer uses the existing authenticated `gh api --hostname github.com`
transport with fixed repository `prodigic/zivv`; no token is read, exported or
requested and no permissions are changed. Responses and logs have bounded size
and time. Debug headers are disabled only in the child process. The pure record
checker used by synthetic tests always reports `recordOriginVerified: false`.
Only the observer reports that its records came through the GitHub transport.
Neither path reports a verified checkout attestation.

The observer reads the latest exact run, its explicit attempt and complete
attempt-scoped job list, and rechecks the latest exact run after collection. It requires the pinned repository/head repository,
workflow ID/path, PR event, advertised head, successful completed status and exact
attempt. A later attempt invalidates old evidence even if the old attempt passed.
Closed historical workflow policies pin the actual reviewed workflow Git blob
and every expected job name. A missing, duplicated, failed, cancelled or skipped
execution job refuses. The PR Pages `deploy` skip is explicitly permitted;
required ingestion skips are not. Unknown policies require new review.

A single checkout-log observation must match the requested checkout commit. The
GitHub Git commit API must confirm its exact base/head parents. Its complete Git
tree must match the candidate's complete tree, and the recursive inventory must
be complete. Submodules and symlinks refuse this prototype. The complete tracked
non-data input digest includes workflow/test/dependency-lock/configuration blobs
and modes through the existing audit. Changed data trees also refuse: this first
prototype only diagnoses exact whole-tree equivalence, not data-only reuse.

Two different commit SHAs can have an identical tree, such as a PR's synthetic
merge and the eventual main merge. That is reported as tree equivalence, not as
identical execution context. The same advertised head against a changed intended
base refuses through the exact checkout-parent binding. Wrong tree, workflow,
attempt or job evidence always refuses.

## Where the trust boundary stops

GitHub serving an authentic job log does not make a worker's printed checkout
SHA an attestation. Test code can print text. The prototype observes one job's
log, validates all required job statuses, and explicitly reports the incomplete
checkout coverage for other executing jobs. It cannot assert that every job
executed the claimed immutable bytes. Do not consume `recordOriginVerified` as
proof that tests actually executed those bytes.

A production design still needs a trusted producer protocol whose workflow and
provider identity can be independently verified, with checkout/input evidence
bound to every required executing job and its run attempt/result. It must prevent
untrusted PR outputs from inventing provenance, retain required checks, and use
only supported, separately authorized authentication. No such authority or
permission is installed here.

The repository Git tree binds committed inputs, including lockfiles. It does not
by itself bind installed dependencies, resolved floating action versions, Node/
npm versions, runner image/architecture, tool caches, clock inputs or other
external runtime inputs. Those inputs need an explicit reviewed contract. Current
main/base freshness must also be rechecked at consumption; a historical matching
record grants no present merge or deployment authority.

Even a future complete producer proof cannot replace deterministic candidate
validation: full data inventory/schema, unique stable IDs, reference integrity,
counts, month membership, provenance/cutoff/first-added invariants, frozen
newsletter membership and global outputs. Exact artifact/source binding,
complete archive/live inventory and fresh/cached desktop/mobile checks remain
required. Private ledger/backup verification remains in its existing operator
boundary; the encrypted snapshot stays opaque to this public diagnostic.

## Entry points and validation

```sh
node --test src/test/ci/producer-evidence.test.mjs
node scripts/inspect-ci-producer.mjs --run RUN_ID --attempt ATTEMPT --job JOB_ID \
  --kind test --head EXACT_PR_SHA --base EXACT_BASE_SHA \
  --checkout EXACT_CHECKOUT_SHA --candidate EXACT_CANDIDATE_SHA
```

The dependency-free Node prototype relies on the already installed/authenticated
GitHub CLI for remote reads. It does not accept a caller-supplied transport or an
evidence-file import as authenticated input. Synthetic records test structure
and refusal only and do not fabricate real CI attestations.

The known historical observations are #357's synthetic checkout `8d9bc188` and
main `6d8c95e` (tree `994b6688b3e522419737e2e60d3258c74c8e31bd`), and #358's
synthetic checkout `4c375ec` and main `3e74cb4` (tree
`6dbbfa5005d07b550e9012ca1805dcdef12a3543`). Live observer results are retained
only as small private D: diagnostic checkpoints. Actual adapter results, remaining
limitations and test counts belong in #39 before any later integration review.

No workflow consumes this prototype. No extra full CI, production import,
publishing, source/ledger/cutoff, credential, Reddit/email, scheduler, device
setting or diagnostic logger change is part of this work.
