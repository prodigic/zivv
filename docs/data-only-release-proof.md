# Exact data-release proof checkpoint (#345/#39)

The December24 web-source load, freeze and export took seconds. The exact merged
main Pages run52676742115 spent2h59m16s in core-1,1h21m40s in core-2,
1m52s building, and10s deploying. Core-1's public log reports3,875,117ms
for selected-load-next-gap-native and2,455,808ms for selected-pending-intent-native.
Those two files consume about105.5minutes of reported suite time. They locate
the critical path; they do not establish the internal cause of each fixture.

The existing plan-only gap-file move predicts a lower critical path from these
durations (about145minutes rather than179minutes), but no executed hosted
rebalance gain is proven. Its current native60s case collector refused on a cold
checkout. A direct collection after compilation succeeded; that does not prove
the bounded planner is ready or justify raising its deadline. Keep it plan-only.

## First increment: audit eligibility, never skip a gate

    node scripts/audit-data-release.mjs --root . --base EXACT_SHA --head EXACT_SHA --tested EXACT_SHA

This dependency-free command inventories complete Git trees, including blob IDs
and modes. It recognizes only the closed generated JSON set, exact weekly/web
edition files and encrypted ledger snapshot. Unknown paths, code, dependencies,
configuration and workflow changes require full tests. Links/executable data,
invalid paths/identities and ambiguous inventories refuse. Additions/deletions
are represented explicitly; every other tracked input is hashed completely.

On the exact released3b89511 tree versus757723a, it identifies16data paths
including the web edition and encrypted snapshot. The non-data input digests
match; merged6d8c95e has the identical tree994b6688b3e522419737e2e60d3258c74c8e31bd.
A Git tree match alone does not authenticate a successful workflow. Output always
sets fullTestsRequired=true and mayReuseTests=false. Workflow Validation now
emits this audit without changing any test, partition, build or deployment gate.

Before result reuse can be enabled, a separate reviewed consumer must authenticate
the exact tested tree/run/workflow policy (never latest green), enforce complete
deterministic dataset/artifact validation and retain full fallback on code or
unknown inputs. The encrypted snapshot is opaque to public CI; this audit does
not claim to decrypt or validate private recovery evidence. This PR makes no
claim of a measured CI speedup. Local CLI classification is measured separately.

## Recovery and export work remains separate

Read-only capsule diagnosis found multiple historical operator directories not
covered by the maintained recovery allowlist. Their contents have no complete
typed restoration contract yet. Do not include a date-pattern wildcard, ignore
unknown roots, move/delete evidence or relax classification to obtain a capsule.
The verified limited backup remains valid; full capsule repair stays#36.

Fixed-clock export benchmarks remain required on the exact73-addition and
Dec11-to-Dec18 transitions. Measure full/incremental elapsed time and compare
complete outputs, including global indexes, provenance, cancellations, moves,
no-op/replay and time rollover. Unchanged chunk byte counts are not timings.
No production import, source read, publication, credentials, permission or
scheduler change is part of this checkpoint.
