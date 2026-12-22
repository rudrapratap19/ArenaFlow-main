# Stage 6C — Hosted API implementation

Local implementation and packaging verified. No cloud deployment, IAM grant, secret creation or Flutter transport change. Keep the staging rules locked.

See [Stage 6D](STAGE_6D_BACKEND_SECURITY.md) for updated App Check, account validation, IAM and rate limiting requirements.

## Contract

* Use the explicit staging or production entry in backend/src/hosted. Wrangler dry runs supply the hosted build flag and remove simulated scoring. Keep workers.dev and previews off. There is no default deploy entry.
* GET /health checks process liveness and project binding only. It does not contact Google. Prefix the [Stage 6A route table](STAGE_6A_BACKEND_AUDIT.md) with /v1. For example, GET /v1/sports/football/operations/{key}. Emulator callers retain their original unversioned routes.
* Send a Firebase ID token in Authorization Bearer. For mutations reuse the same Idempotency-Key after a lost response. JSON bodies are limited to 8192 UTF-8 bytes. Draw requires an empty body. Responses carry X-Request-Id and Cache-Control no-store. Errors use a JSON error code.
* The hosted adapter verifies Firebase signatures and project claims via jose, checks email verification, and uses a service account assertion with the datastore scope. It pins Google endpoints, limits request duration per fetch and caches short-lived access tokens. No service-account key is included. The existing staging account has no database role or key.
* Shared command code emits logical document names. The transaction boundary qualifies reads, updates, creates and deletes with the selected project. Batch reads accept unordered found/missing rows, reject incomplete responses and preserve caller order. Conflict retries remain bounded at three attempts. Emulator bindings stay local.

## Verification

Run from the repository root with Node 24 and locked dependencies installed.

```powershell
npm.cmd run check --prefix backend
npm.cmd test --prefix backend
npm.cmd run check:bundles --prefix backend
```

Use the emulator commands in [Stage 6A](STAGE_6A_BACKEND_AUDIT.md) for the integration suites. TypeScript clean. 192 unit tests, 54 emulator API tests and 94 rules tests passed. Both Wrangler builds passed Node smoke checks. Hosted tests use generated test keys and simulated Google responses. The live signing-key endpoint was not independently checked. The emulator run used Node dispatch. No hosted or native Workers performance claims follow from these tests.

## Release gates

Stage 6D must address account disablement and token revocation, App Check, admission limits, strict input validation and abuse controls. Review runtime credential provisioning, key rotation and minimum IAM permissions before connecting staging. Verify a real staging login, Google key retrieval, OAuth exchange, Firestore transactions, negative cross-project access, retry behaviour and all four sport lifecycles in isolation. Keep production separate. Scheduled work, operational recovery and load testing remain later stages.
