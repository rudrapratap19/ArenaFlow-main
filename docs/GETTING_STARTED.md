# Run ArenaFlow locally

[Overview](../README.md) · [Backend verification](../backend/README.md#local-verification)

For a code review, the [fast checks](../README.md#verify-the-project) work without signing in. To exercise registration and scoring on an Android virtual device, use the local Firebase emulators and command server together.

## Prepare the workspace

Use Flutter 3.44.6, Node 24, an Android SDK with an emulator, Java compatible with your Firebase CLI, and the Firebase CLI. Run commands from the repository root.

```sh
flutter doctor
flutter pub get
npm ci --prefix backend
npm ci --prefix tools/admin --ignore-scripts
```

## Start three terminals

**1. Firebase Auth and Firestore** — keep the demo project ID. The local server expects Auth on port 9099 and Firestore on 8080.

```sh
firebase emulators:start --only auth,firestore --project demo-arenaflow
```

**2. Command server** — in PowerShell, set both emulator hosts in the same terminal that runs the server.

```powershell
$env:FIRESTORE_EMULATOR_HOST='127.0.0.1:8080'
$env:FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:9099'
npm.cmd run serve:local --prefix backend
```

**3. Android app** — start an Android virtual device. The tracked Android configuration matches the `prod` application ID. The debug flag below selects the demo Firebase project in [app startup](../lib/main.dart). Keep both debug mode and the emulator flag set for this walkthrough. The staging flavor requires separate local configuration.

```sh
flutter run --debug --flavor prod --dart-define=USE_EMULATORS=true
```

Create a sample account. Open the verification link printed by the Auth emulator and return to the app. Create a team and add players. For organizer features, follow the [organizer review guide](ADMIN_OPERATIONS.md) using demo accounts and approve the specific sport you want to test.

## Review without a device

- Compare [football scoring](../lib/sports/scoring/football_scoring.dart) with the [football engine](../backend/src/domain/scoring/football.ts).
- Run `flutter test test/competition_test.dart` to exercise the shared tournament examples.
- Open the [gallery](SCREENSHOTS.md) for participant, organizer and scorer views.

Keep tester credentials, service account keys and App Check debug tokens outside the repository.
