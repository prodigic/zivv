# Friday notification outbox

The private SQLite outbox records missing-source, missed-start and stage-attention notices from the [Friday evidence planner](friday-monitor-evidence.md). The operator can queue notices and separately select one for delivery. The outbox can optionally record verified release evidence for one publication notice per edition, but publication and Reddit posting do not depend on Gmail notice delivery.

```text
Fresh evidence -> pending intent
Pending intent -> commit delivery-unknown claim -> permit one attempt
Separately verified, matching acknowledgement -> sent receipt
```

- The caller provides and closes the database. Initialize a new dedicated database once, during explicit provisioning. Reopening checks the exact schema and existing records without running initialization. Keep it in approved private storage, outside the production operator directory whose authenticated inventory does not yet include this database.
- Each operation uses SQLite's immediate write lock. Writes require on-disk journaling and FULL synchronous mode. The provider receives an attempt only after a caller obtains the committed claim; a second caller sees the existing claim and cannot obtain another one.
- After a crash or an unknown response, preserve the exact database and reconcile the claim with the delivery provider. A claim remains unknown even if the process died before calling the provider. Verifying an acknowledgement separately is required before recording the receipt digest. Never recreate a missing database to clear a claim or send again.
- Notice records contain only the bounded notice fields, the local attempt ID, and an optional digest of the verified acknowledgement. The later delivery adapter is responsible for provider idempotency, private identity and credentials, validated receipt evidence, and deciding whether an old pending notice is still actionable.

The isolated tests use private temporary databases and simulated acknowledgements. Independently hosted monitoring, persistent off-host recovery, verified release notices and the external delivery rehearsal are tracked in #37.

The delivery adapter prepares credentials and the message before claiming. A
preparation failure leaves the intent pending. After a claim commits, it may
invoke its provider once. If that call fails or loses its response, later
invocations only look up a receipt for the same outbox key and attempt ID.
They never issue a second send for an unresolved claim. A confirmed receipt
must bind the exact key, attempt ID, and digest before the outbox records it.

The isolated rehearsal simulates an
accepted delivery with a lost reply, reopens the database, and reconciles the
existing delivery exactly once.

### Gmail provider rehearsal

The Gmail adapter takes explicitly configured sender and recipient addresses,
a separate access-token supplier, and a fetch implementation. The outbox
prepares the authenticated sender before acquiring its durable claim. The
adapter encodes the bounded notice as MIME and uses the claim to derive a stable
RFC Message-ID and notice marker. [Gmail sending](https://developers.google.com/workspace/gmail/api/guides/sending)

After Gmail accepts the request, the adapter checks the Sent label, sender,
recipient, subject, Message-ID, and marker. For an uncertain send, it searches
Sent by the exact Message-ID and verifies one matching result. Missing,
ambiguous, or inconsistent evidence leaves the claim held.
[Gmail message search](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list)

Provision a separate notification grant with exactly the Gmail send and
Gmail read-only scopes. The worker needs mailbox identity and an exact Sent
search to resolve uncertain delivery. Gmail's metadata scope cannot run that
search. The notice OAuth factory checks the scopes returned with each fresh
access token before accepting it or persisting a rotation.
[Gmail send](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send)
and [Gmail message search](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list)

Windows credential storage uses a dedicated directory and database for the
notification grant. The encrypted value includes its purpose. Using a
database from one role as the other is refused even if the file is renamed.
The approved Windows principal must own the private directory.

The tests use synthetic HTTP and disposable databases. Production credential
setup, address review and delivery rehearsal remain prerequisites.

## Deliver or reconcile a selected notice on Windows

Prepare a private JSON document with the initialized `outboxDirectory`, the
separate `credentialDirectory`, exact `noticeKey` from the private outbox,
verified Gmail `expectedAccountId`, and approved `recipient`. Review whether
a pending notice still applies before selecting it for delivery. Run under
the Windows principal that provisioned the notification credential.

```powershell
Get-Content -Raw -LiteralPath "$privateDispatchInput" |
  node scripts/friday-notices.js dispatch-notice
```

`FRIDAY_NOTICE_PREPARATION_FAILED` leaves a pending notice available for
review. `FRIDAY_NOTICE_DELIVERY_UNKNOWN` leaves a committed claim. Submit
the same notice key and configuration to reconcile the existing claim in
Sent. The receipt is recorded only when the provider confirms the exact
message. The command reports the edition, notice kind and delivery status.
Review the runtime, credentials and recipient before an external rehearsal.

## Provision the notification credential on Windows

Use the reviewed Windows task principal and a dedicated private directory
outside Git, the operator store and the Steve’s List acquisition credential
directory. Obtain the approved notification grant separately. Stream the
private JSON to this command through stdin.

```powershell
Get-Content -Raw -LiteralPath "$privateNoticeGrantInput" |
  node scripts/friday-notices.js provision-notice-credentials
```

The JSON contains `credentialDirectory`, `clientId`, `refreshToken` and
the optional `clientSecret`. The command writes the dedicated DPAPI
database and reports only provisioning status. Identical retries are safe.
A different credential in an already provisioned store requires review.

Verify the approved grant and mailbox identity during a controlled delivery
rehearsal before enabling the task.

## Find unresolved notices for an edition

Supply the private `outboxDirectory`, exact Friday `editionId`, and an empty
`afterKey` to review the first page.

```powershell
Get-Content -Raw -LiteralPath "$privateNoticeReviewInput" |
  node scripts/friday-notices.js list-unresolved
```

Each page lists up to 100 pending or delivery-unknown notices in key order.
Use a non-null `nextAfterKey` as the next `afterKey`. Start a new review from
an empty cursor to see notices that may have arrived during paging. The
review output contains the exact notice key, kind, status and stage when
applicable. Keep the output private. This command opens an existing outbox
read-only and acquires no claim. Use the exact key of a reviewed notice for
the existing delivery or reconciliation command.

## Optional publication notices

Initialize the dedicated outbox first and use `enablePublicationNotices()` to
explicitly upgrade its schema. The upgrade adds the publication notice table
in one transaction and preserves existing alert claims and receipts. Reopen the
same database with a version that understands the upgraded schema.

Record the release using its persisted acknowledgement and the current production
control. To claim a pending notice, supply a fresh evidence reader for the same
release. Changes to its candidate, manifest, published weekly state or current
release leave the intent pending for review. An edition key stays bound to the
first recorded proof. A later correction with different release evidence raises a
conflict. Reconcile a previously committed attempt against its saved proof and
attempt ID.

The database lock serializes local attempts. A delivery integration still needs
to coordinate with production promotion before sending and verify the provider's
receipt. The rehearsal uses a temporary database and synthetic release evidence.
Coverage-gap rendering, independent hosting and durable off-host recovery remain
part of #37.

### Coverage and delivery

Use `enablePublicationCoverage()` to opt into the coverage-aware schema. It
validates existing publication rows before the upgrade and preserves valid
alert and publication rows, including unknown and sent claims. A new coverage-bearing intent stores the exact verified counts.
An older publication row for the same edition retains its original proof.

The dispatcher rechecks the exact current release and its coverage while
claiming. It checks them again before calling the selected provider. If
authority fails after the claim, the claim stays unknown and the provider
is not called. A later attempt reconciles the exact prior claim through
the provider and does not send again. Gmail reconciliation binds the immutable
release proof and message content to the exact attempt. It checks the Sent
identity and decodes the bounded plain-text body in the same response. The
[full message format](https://developers.google.com/workspace/gmail/api/reference/rest/v1/Format)
requires access beyond metadata alone.

The integrated rehearsal uses synthetic Gmail responses. Production still
needs reviewed provider credentials, private storage and independent
monitoring. Coordinate the sender with the production promotion fence
before enabling unattended delivery.

Acquisition-attention notices use the existing monitor table and deduplicate by
edition and sanitized reason. The supervised wake queues them through its
existing configured outbox; see [failure and retry boundaries](friday-acquisition-failures.md).
This does not grant notice delivery or automatic crashed-owner recovery.
