# Authentication and verification

Firebase Authentication owns credentials and email verification. Participant signup creates the v2 private profile in a Firestore transaction and requests an email link. A delivery error keeps the user on the verification page with a retry option. Login or restoring an unverified account does not send another email automatically.

Check verification, or resume the app after opening the link, to reload the Firebase user and refresh their ID token. Protected sessions listen for server-confirmed profile changes. A change to role, status, schema or name triggers a fresh account check. The keyed navigation and BLoC tree removes the previous user's screens. An inaccessible or incompatible profile offers retry and sign-out.

A missing profile is created as a participant. The original name is retained for retries in the current signup process. After an interrupted process restart the fallback is Participant. Suspended, disabled and deletion-pending profiles cannot enter a dashboard. Invalid provider sessions are signed out on refresh.

The password recovery page validates the address and gives the same confirmation for missing accounts. Use the verification or reset email in the Auth emulator log only with fictional identities. Both send controls have a 60-second in-memory cooldown. Provider rate limiting is still required.

## Android App Check

The Android integration is opt-in with `--dart-define=ENABLE_APP_CHECK=true`. Local Firebase emulator runs skip activation. Hosted Android debug builds use the debug provider when explicitly enabled. Other Android builds select Play Integrity. Never commit debug tokens. The flag alone cannot enable enforcement in Firebase.

Before enforcement, register the final package and signing certificates in a separate Firebase project, configure Play Integrity, test the Play-distributed build and monitor legitimate requests. No hosted enforcement or debug tokens were configured during Day 2.
