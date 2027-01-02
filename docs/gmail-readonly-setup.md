# Native Gmail read-only setup

The initial Desktop consent command fills the gap before the existing refresh and
Windows DPAPI provisioner. It does not acquire mail, import, publish, send mail or
install a schedule. No connector credentials or raw message response are copied.

## Owner prerequisite

Use an existing approved Google Desktop OAuth client JSON outside Git, downloaded
locally by its owner. No matching native/config/client file was found in the bounded
January1 presence check; this is not an exhaustive claim about the computer.
If none exists, the owner must select an existing Google project, enable Gmail API,
configure consent/test access as required and create/download a Desktop OAuth
client. Stop at billing or permission prompts; no paid resource is authorized.
Do not paste client secrets, refresh tokens or authorization codes in chat.

Google documents Desktop client creation, loopback redirects and PKCE at
https://developers.google.com/identity/protocols/oauth2/native-app . The requested
scope is only https://www.googleapis.com/auth/gmail.readonly ; it does not grant
send, modify or delete access. User Google sign-in and consent are unavoidable.

## Review and plan before consent

From reviewed code, compile with npm run build:etl. Inspect without opening the
client file, starting a listener, contacting Google or creating credentials:

    node scripts/setup-gmail-readonly.js --plan --client-file PRIVATE_DESKTOP_JSON --credential-dir PRIVATE_SEPARATE_CREDENTIAL_DIR --account zivvbayarea@gmail.com

Only after explicit owner approval of this exact read-only credential setup:

    node scripts/setup-gmail-readonly.js --authorize --client-file PRIVATE_DESKTOP_JSON --credential-dir PRIVATE_SEPARATE_CREDENTIAL_DIR --account zivvbayarea@gmail.com

The local command prints a Google authorization link. The user opens it in their
system browser and completes sign-in/consent. Callback is IPv4 loopback only,
state checked, PKCE S256, bounded to10minutes. No code or token is printed. Token
exchange uses fixed Google endpoints with redirects refused and64KiB limits.
Mailbox identity and exact returned scope are checked before the existing DPAPI
provisioner stores the refresh credential. Missing refresh token, additional scopes,
wrong account, denial or storage failure refuses. Cancellation does not revoke an
already granted Google permission; inspect/revoke through the owner's Google
account if required. No secret copying or replacement credential is authorized by
this document.

## Exact-original acquisition after consent

Only after owner-approved native credentials exist and the isolated operator
baseline is prepared/reconciled under the maintained review workflow:

    node scripts/steve-gmail.js capture-original --credential-dir PRIVATE_CREDENTIAL_DIR --operator-dir APPROVED_ISOLATED_OPERATOR --account zivvbayarea@gmail.com --edition 2027-01-01 --message-id ORIGINAL_GMAIL_MESSAGE_ID

This native process requests profile, only this ID's FULL and RAW, then profile
again. It performs no list/window search and does not print message bodies or
credentials. Existing projection and capture validators enforce identity, MIME
sizes, provider authentication, edition/correction and receipt rules. Capture
writes private evidence/journal state, but does not load the catalog, archive,
freeze, publish or schedule. This is not a read-only command and has not been run
on real credentials. Do not point it at production without separate explicit
scope and fresh ownership/baseline reconciliation. For January1 the authorized
next target is one isolated review candidate, not production.

Synthetic tests prove protocol/reader guards only. Actual Google grant, DPAPI
provisioning and full original-message admission remain unverified until the
owner prerequisites and applicable reviews are complete. No fixture grants
production admission or unattended readiness.

## Ongoing operation

The Google scope grants mailbox-wide read-only access; selecting one original ID
limits this acquisition command, not the OAuth grant itself. The owner must review
that scope on Google's consent screen. A successful grant alone is not permanent
unattended readiness. External apps in Testing can receive refresh tokens expiring
after seven days for Gmail scopes; verify the actual app audience/status and Google
requirements before promising recurring Friday operation. See
https://developers.google.com/identity/protocols/oauth2/ . Do not change publishing
status or bypass consent/verification as part of an agent's local setup.
