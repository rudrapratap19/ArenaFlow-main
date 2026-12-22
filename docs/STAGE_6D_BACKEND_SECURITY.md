# Stage 6D — Hosted API security

Local implementation only. The Worker has no live route, and this stage grants no cloud access. Existing staging Firestore deny-all rules remain in place. Local emulators still use their own identity provider.

## Protected request flow

1. GET /health is liveness only. The native /v1/sports API requires HTTPS. Browser Origin headers, encoded bodies, unsupported methods, oversized requests and unexpected history parameters are rejected. Send JSON for nonempty command bodies. Draw requires no body. Input limits are 8192 UTF-8 bytes, 24 nested containers and 1024 URL characters.
2. Require a project-matched runtime identity and the Cloudflare EDGE_LIMIT binding. The native client sends Authorization Bearer and X-Firebase-AppCheck headers. Never put tokens into query parameters or logs.
3. Verify App Check signature, JWT type, issuer, project number, audience, expiration, issue time and exact Android app ID. Verify Firebase ID token separately. App Check identifies an attested app instance. It does not replace authorization or provide single-use replay prevention. Preserve existing command idempotency keys.
4. Rate-limit verified actors before checking account state. Each authorized request uses an Identity Toolkit accounts:lookup. Reject absent, disabled, mismatched or unverified accounts. Compare auth_time with validSince to reject revoked sessions. Google service failures block the request. A 401 reauthenticate response requires a fresh sign-in. For 429 honor Retry-After and preserve operation keys.
5. Keep Firestore profile, ownership, role, sport, roster and scorer checks inside the shared transaction. The privileged REST adapter uses IAM permissions. Direct Flutter Firestore access has separate rules and App Check rollout requirements.

## Initial rate limits

| Binding | Key | Requests per 60 seconds |
|---|---|---:|
| EDGE_LIMIT | Cloudflare connecting IP, shared fallback when absent | 600 |
| ACTOR_LIMIT | Verified user ID across sports | 120 |
| REPLAY_LIMIT | User ID for draw, publishBracket, void, amend, correctionPreview, correct and finalize | 12 |

These are proposed staging defaults. Cloudflare rate limits are local to each location and approximate. They are not a global quota or billing cap. Reserve distinct namespace IDs per environment and check for collisions with unrelated Workers on the same account. Test shared stadium networks, rapid scoring and history refresh before launch. Measure the extra account lookup and JWKS fetches in the hosted budget.

## Access and rotation

[Runtime role template](../backend/config/runtime-role.json) covers transaction start and rollback, document reads by name, commit mutations and Firebase account lookup. No list permission, scheduler privileges or Auth mutation privileges are included. This template is unprovisioned. A project-level document grant can reach private documents across sports. Keep administration and scheduling on separate identities and restrict deployment access.

Use one dedicated service identity per project. Keep service account JSON exclusively in the matching encrypted Worker secret. The OAuth cache stores a credential fingerprint and expiring access token. No secret should appear in Wrangler vars, client assets, logs, fixtures or chat. Prefer a short-lived credential provider if replacing this adapter. To rotate, provision a replacement, update only the matching environment, verify authorized and denied canaries, disable the old key, observe errors and remove the retired key. On suspected compromise disable the affected key and runtime access promptly and review audit logs.

## Staging activation gates

- Firebase CLI returned no registered Android app in arenaflow-staging. The current Android application ID is com.example.arenaflow. Choose the staging package during client integration, register it and configure App Check with the intended signing certificate. Only use debug credentials in isolated staging.
- Replace the empty staging FIREBASE_ANDROID_APP_ID with the exact registered Firebase App ID and update the environment pin test together. Keep the production ID synchronized if a new production app is registered. The Worker rejects missing or wrong-project bindings. Do not enable traffic before the native client sends both headers.
- Review and apply the runtime role to staging only during hosted integration. Verify no effective production access. Validate real Google key retrieval, access-token exchange, accounts:lookup, denied cross-project requests, revoked sessions, stale scorer privileges and all four sports. No keys or permissions were created by Stage 6D.
- Run the Stage 6C local commands and the Stage 6A emulator commands before rollout. Hosted tests simulate both token issuers, account lookup and rate limiters. Bundle tests run the built JavaScript in Node. These checks do not measure native Worker limits or real Play Integrity.

## Local verification

TypeScript clean. Both Wrangler dry runs and bundle checks passed. All 343 local tests passed across 195 unit tests, 54 emulator API tests and 94 rules tests. The T20 benchmark committed an amendment with 284 events.

## References

[Firebase App Check token verification](https://firebase.google.com/docs/app-check/custom-resource-backend), [session revocation](https://firebase.google.com/docs/auth/admin/manage-sessions), [account lookup](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/projects.accounts/lookup), [Firestore IAM permissions](https://firebase.google.com/docs/firestore/security/iam) and [Cloudflare rate limit bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).
