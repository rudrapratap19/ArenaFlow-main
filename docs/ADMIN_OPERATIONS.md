# Local organizer review

This demo-only Node utility has no production credentials. It refuses to run unless both loopback Firebase emulator endpoints match. Keep the emulators running in the first terminal as described in [Firebase setup](../FIREBASE_SETUP.md). Use a second PowerShell terminal from the project root.

```powershell
npm.cmd ci --prefix tools/admin --ignore-scripts
$env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'
$env:FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
node tools/admin/review.mjs pending
```

Review the fictional applicant and copy the UID and application ID from the same pending record. Run only the intended operation with those values substituted.

```powershell
node tools/admin/review.mjs approve UID APPLICATION_ID
node tools/admin/review.mjs reject UID APPLICATION_ID "Please provide your venue"
node tools/admin/review.mjs revoke UID APPLICATION_ID
node tools/admin/review.mjs suspend UID
```

Append sport IDs to approve a subset or revoke selected sports. Omit them to approve all requested sports or revoke all remaining approvals. Approving a subset closes the application. Use a fresh emulator account to exercise a different approval set.

```powershell
node tools/admin/review.mjs approve UID APPLICATION_ID football basketball
node tools/admin/review.mjs revoke UID APPLICATION_ID basketball
node tools/admin/seed-sports.mjs
```

The seed command replaces four fictional local cups, their public listings and sample finals. Use the emulator environment variables above.

Approval and rejection require a pending request and verified, enabled account. Duplicate decisions do not write a second audit record. Each decision checks application identity inside the transaction. Suspension applies to the whole profile and does not delete the Auth account. Revocation applies only to organizer privileges. The local operator label in the audit log is for testing only.

For repeatable tests, stop the interactive emulators and run the following in the repository root with Node 24, Firebase CLI 15 and JDK 21.

```sh
firebase emulators:exec --project demo-arenaflow --only auth,firestore "node --test firebase-tests/firestore.mjs firebase-tests/access.mjs"
```
