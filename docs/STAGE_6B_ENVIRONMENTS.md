# Stage 6B — Backend environments

Verified 22 December 2026. Both CLI sessions authenticated. Firebase staging created, billing disabled. Cloudflare returned 10007 for the staging Worker, confirming it does not exist on the selected account. No Worker, secrets or production changes.

| Firebase alias | Project ID | Worker | Status |
|---|---|---|---|
| local | demo-arenaflow | Node emulator harness | Auth 9099 and Firestore 8080 |
| staging | arenaflow-staging | arenaflow-api-staging | Created, default Firestore in asia-south1 (Mumbai), free tier, locked |
| production | arenaflow-2db49 | arenaflow-api-production | Existing active project, default Firestore in nam5 (US), read-only inspection |

## Local checks

Run from the repository root with Node 24 and backend dependencies installed.

```powershell
$env:WRANGLER_LOG_PATH = "$PWD\backend\.wrangler\logs"
npm.cmd run check --prefix backend
npm.cmd run check:env --prefix backend
npm.cmd test --prefix backend
npm.cmd run dry:staging --prefix backend
npm.cmd run dry:production --prefix backend
```

TypeScript passed, 188 unit tests passed including 5 new environment checks. The original 6B dry runs bundled only the disabled 503 handler. Stage 6C switched both scripts to the hosted entry points. The existing emulator and rules suites ran in 6A. These checks do not prove hosted access, credentials or API operation.

There is no default project alias, Worker entry point or route. Always pass an explicit project and environment. Never substitute a real project for the emulator ID. The production alias is a selection convenience, not a permission boundary. Restrict write access with separate cloud identities.

## Hosted evidence and remaining work

Staging uses Mumbai by explicit choice for India-first testing. Production remains in the US. Compare regions separately when interpreting latency. The staging Firestore, Rules and Identity Toolkit APIs are enabled. Published only the deny-all rules in firebase.staging-locked.json. The release contents matched backend/config/firestore.locked.rules and an anonymous document GET returned 403. No application data or indexes were deployed.

Firebase Auth verified through the staging admin configuration. Email sign-in and passwordRequired are true, anonymous sign-in is disabled. This checks configuration only. No test user was created. Rechecked billing disabled, free-tier Mumbai database and the active deny-all release.

Created arenaflow-api@arenaflow-staging.iam.gserviceaccount.com. Verified zero user-managed keys and zero direct project role bindings for this identity in staging and the production candidate. This does not test inherited access or runtime calls. Stage 6C must wire the hosted adapter and select its credential mechanism before granting least privilege, checking cross-project denial and testing sign-in end to end. No Worker secrets uploaded. Do not deploy the disabled placeholder.

## Provisioning reference

1. Sign in locally with Firebase CLI and the pinned Wrangler. Keep account details, tokens and JSON out of chat, source control and logs. Verify the intended organization and account before making changes.

```powershell
firebase login
firebase projects:list
backend/node_modules/.bin/wrangler.cmd login
backend/node_modules/.bin/wrangler.cmd whoami
```

2. Confirm ownership of the production candidate read-only. Record the Firestore region and database ID. Verify the staging project separately. If unavailable, select a unique ID and update .firebaserc, backend/wrangler.json and backend/src/config/environment.ts together. Rerun checks. Never use an unrelated existing project.
3. Provision isolated staging with email/password authentication and an initially locked (default) Firestore database. Confirm data location before creation. Record any difference from production in benchmark reports. Keep billing unchanged. Use fictional accounts and teams only.
4. Verify the Cloudflare account and Worker name availability. Keep previews, public routes and triggers disabled. Reserve production provisioning for the release gate. Use separate tightly scoped deployment credentials per environment.
5. For each approved environment use a dedicated arenaflow-api service identity scoped to its database operations. Keep admin review permissions separate. Prefer short-lived credentials when supported by the selected adapter. The current contract anticipates FIREBASE_SERVICE_ACCOUNT_JSON as an encrypted per-Worker secret. If using it, restrict key access, document rotation, and never reuse a credential across environments. Do not upload credentials to a placeholder Worker. Changing identity method requires updating the validator and tests together.
6. In 6C bind the expected stage independently of runtime variables and call requireHostedIdentity before any hosted access. It checks project, database and account metadata only. Implement actual credential authentication, fixed Google endpoints and token verification separately. Never enable the local emulator handler in a hosted bundle.
7. Before marking 6B hosted setup complete, record verified project IDs, database locations, account ownership confirmation, staging provider status and credential isolation evidence without sensitive values. Run cross-environment negative checks. Enable hosted API traffic only after the later security and staging gates.
