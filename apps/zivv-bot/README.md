# zivv-bot

Moderator-preview MVP for the Zivv newsletter. It is self-contained: no account
registration, external fetch, scheduled task, Reddit write capability, shared
ledger access, or dependency on the Friday publisher. The Devvit name is
provisional until Reddit approves the app and confirms availability.

## Run locally

From this directory, with Node 24.19+:

```sh
npm ci
npm test
npm run check
npm run build
```

The build and tests do not sign in, upload, register, install, or publish.

## Moderator flow (after approval and test installation)

Use **Preview Zivv newsletter** from the subreddit menu. Paste the complete
Markdown from the existing Zivv renderer's **Raw** control. The app chooses the
regional footer from the trusted installation context, not the form payload.
Unknown installs are refused. No settings are required for the default output.

| Installation | Default edition                   | Default sections            |
| ------------ | --------------------------------- | --------------------------- |
| r/SFMusic    | SF                                | Local Acts + Recently Added |
| r/bayarea    | Bay Area                          | Local Acts + Recently Added |
| r/zivvtest   | SF, with optional Bay Area toggle | Local Acts + Recently Added |

In **Install Settings** moderators may toggle either section independently.
Turning both off refuses the preview. Steve’s List credit and the matching
regional link stay in the body, and the full-week list is not accepted. Nested
SF/nearby headings and listing text are retained rather than rendered again.

## Activation boundary

Keep the account appeal and the approved-app request separate. Do not use this
package to route around a suspension. After Reddit authorizes an app and allows
Public Limited distribution, rehearse the menu, settings and both regions in
r/zivvtest. Test-only preview does not authorize public delivery.

The separately reviewed next change should consume a verified, edition-pinned
handoff from Zivv's existing draft exporter, using an approved endpoint that
does not wait for the catalog deployment. Add per-installation opt-in and pause,
a one-edition claim and post receipt, and reconciliation before retrying an
uncertain submit. Keep always-on delivery disabled until Reddit approval and an
explicit install by the moderators of each public destination.

## Local renderer-handoff verification

`npm run test:handoff` (Node24.19+) runs six dependency-free checks against the
committed synthetic SF Music and Bay Area Raw exports. Their bytes and hashes
come from a real isolated renderer capture where Raw, Copy for Reddit and native
clipboard agreed; the frontend matched reviewed main at capture. The fixture
receipt binds both exact exports to the synthetic candidate and manifest. No real
mail or operator path is included.

The public preview function must preserve the full body, select complete sections
independently, keep one Steve credit and correct regional footer, use installation
region on public communities, allow either region for the test community, and
refuse wrong-region or both-disabled input. This command does not load the Reddit
SDK, install/register an app, call a network endpoint or post anything. Full HTTP
and hosted installation verification remain separate; local dependency presence
is required to run the existing HTTP tests.
