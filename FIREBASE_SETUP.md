# ArenaFlow Firebase development

Use the demo project for local work. The local rules cover accounts, organizer requests, directory access, v2 team ownership and private draft tournaments. See [access policy](docs/AUTHORIZATION.md). Legacy client documents remain incompatible. Deploying this intermediate file would disable those features.

## Local testing

Use Node 24, Firebase CLI 15 and JDK 21 on PATH. Run from the repository root with the locked Flutter packages installed. The Firebase CLI downloads its Firestore emulator on first use.

```sh
npm ci --prefix tools/admin --ignore-scripts
firebase emulators:exec --project demo-arenaflow --only auth,firestore "node --test firebase-tests/firestore.mjs firebase-tests/access.mjs"
flutter test --no-pub
```

To use the Android emulator, leave the following running in one terminal.

```sh
firebase emulators:start --project demo-arenaflow --only auth,firestore
```

In a second terminal, select your Android virtual device and run the debug build.

```sh
flutter run --debug --dart-define=USE_EMULATORS=true
```

The debug switch selects a named demo app and routes Auth and Firestore to host ports 9099 and 8080. Use fictional accounts. The emulators discard data on exit unless persistence is requested. Sign out before replacing a test dataset. Normal builds without this flag use the configured Firebase project. Release builds ignore the flag.

## Hosted environments

The current Android configuration belongs to the example package. Before release, choose the permanent application ID and create matching registrations in separate development and production projects. Refresh the FlutterFire options and Android app configuration together. Enable email/password authentication and verify signing fingerprints. Keep service credentials outside Flutter and version control.

Review deployed rules separately. Test each supported workflow against its final rules before any deployment. The [emulator review utility](docs/ADMIN_OPERATIONS.md) publishes only approved organization details. Never use client profile edits to grant permissions.

The Android Gradle plugin uses android/app/google-services.json. The additional untracked root copy was identical when parsed during the Day 2 audit. Keep android/app as the configuration source. The Android entry in lib/firebase_options.dart matches the development app ID and project. See [App Check configuration](docs/AUTHENTICATION.md) before enabling the opt-in flag.
