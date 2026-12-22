# ArenaFlow backend

Read [Stage 6D security requirements](../docs/STAGE_6D_BACKEND_SECURITY.md) before connecting a client. Protected hosted requests require App Check, a current Firebase session and rate limit bindings.

See [Stage 6C](../docs/STAGE_6C_HOSTED_API.md) for the hosted API contract and build checks. The following local harness uses emulator bindings.

The TypeScript generator is authoritative for the initial single-elimination draw. The Dart reader in lib/sports/bracket.dart checks both the initial draw (`Bracket`) and live/published projections (`LiveBracket` / `LiveFixture`). See [4E–4F plan](../docs/DAY_4E_4F_IMPLEMENTATION_PLAN.md).

See [Stage 6B environment setup](../docs/STAGE_6B_ENVIRONMENTS.md) for project selection and disabled Worker dry runs. Hosted provisioning is pending.

## Local verification

From the repository root with Node 24, Java and the Firebase CLI available, run these commands in PowerShell. Use the demo project only. Test commands expect fresh emulators on ports 9099 and 8080.

```powershell
npm.cmd ci --prefix backend
npm.cmd ci --prefix tools/admin --ignore-scripts
npm.cmd run check --prefix backend
npm.cmd test --prefix backend
flutter test --no-pub
flutter analyze --no-pub
$env:LOCAL_NODE_TEST='1'
firebase emulators:exec --project demo-arenaflow --only "auth,firestore" "npm.cmd run test:local --prefix backend"
firebase emulators:exec --project demo-arenaflow --only "auth,firestore" "node --test firebase-tests/firestore.mjs firebase-tests/access.mjs firebase-tests/competition.mjs firebase-tests/scoring.mjs"
```

LOCAL_NODE_TEST=1 dispatches the same handler in Node. To exercise Miniflare with both bindings, use a supported native runtime and unset that flag. The Windows workerd binary crashed at startup on the development machine. For a separate offline native smoke test run the following on Linux with the dependencies installed for Linux.

```sh
npm run build:runtime --prefix backend
backend/node_modules/.bin/workerd test .dart_tool/day4/runtime.capnp
```

The smoke test exercises all draw sizes and rejects a missing profile using test bindings. Regenerate committed examples only for reviewed contract changes with `npm run goldens --prefix backend`. Inspect the JSON diff and run both language suites.

## Command contract

The local harness sends POST /sports/{sport}/tournaments/{id}/draw with a Firebase bearer token, an Idempotency-Key and no request body. The caller cannot submit entrants, select the seed order or override the winner. Identifiers in this experiment use 1–80 ASCII letters, digits, underscores or hyphens. The operation key is scoped by sport and authenticated actor. A retry with the same event and key returns the committed result after current authorization checks. A new key cannot regenerate a committed draw. Reuse the original key after a timeout or 503.

The emulator-only identity binding checks the Auth emulator through the Admin SDK. The Firestore binding is confined to the local demo database and four REST transaction methods. Hosted code lives separately in src/hosted. No hosted credentials are configured. Do not deploy these bindings.

## Private input and atomic output

The example event must be closed, free and single elimination with drawStatus ungenerated and a confirmed count between 2 and capacity. Its private/drawInput document stores an array of frozen registration IDs. Every registration must belong to the event and sport, have confirmed status, be locked and reference a positive roster version. The experiment trusts earlier roster verification and uses fictional registrations. It does not read player documents. The registration workflow must establish these invariants before enabling a real draw.

The transaction reads the operator profile, event, operation receipt, frozen input and registration documents. It creates the first private manifest, N minus one private matches, one audit entry and one operation receipt and updates the event. Fixtures contain team IDs and winner links only. No roster or registration identifiers are published. A write conflict permits up to three attempts. The draw uses a server shuffle, while deterministic examples take explicit seed order. Only the committed order is official.

## Hosting decision

Continue provider-independent work. Before adopting a hosted Worker, verify production token and credential handling, rate limits, end-to-end runtime compatibility, CPU, retry budgets and latency with an approved staging project. The local Node measurements include host overhead. They cannot establish a Worker CPU budget. The full registration transaction with player snapshots is a separate workload.

## Stage 4C local management

Start clean Auth and Firestore emulators for demo-arenaflow. Use the repo root in three PowerShell terminals. Install the packages above first.

1. Run `firebase emulators:start --only auth,firestore --project demo-arenaflow`.
2. Set the two emulator environment variables below and run the loopback API.
3. On an Android virtual device run `flutter run --dart-define=USE_EMULATORS=true`. Use a verified demo account. Team ownership allows roster changes. Tournament commands also require an explicit approvedSports entry. See [organizer review](../docs/ADMIN_OPERATIONS.md).

```powershell
$env:FIRESTORE_EMULATOR_HOST='127.0.0.1:8080'
$env:FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:9099'
npm.cmd run serve:local --prefix backend
```

Use `node backend/src/local/server.mjs --check` in another terminal with the same emulator variables for a read-only roster consistency check. Legacy numeric player IDs and teams missing rosterVersion require fresh demo fixtures. There is no hosted migration.

The server accepts requests on 127.0.0.1 port 8787. Android uses 10.0.2.2. The service never accepts a client UID or owner field. The client keeps retry keys in memory while a session is active. For a lost response, repeat the unchanged command before leaving the session. Reload server state before resubmitting after app restart.

All command paths begin with /sports/{sport}. POST teams/{team}/players creates a stable ID. PATCH teams/{team}/players/{player} edits allowed fields. POST teams/{team}/players/{player}/archive releases the jersey. POST tournaments creates a private draft. PATCH tournaments/{id} edits a draft. POST tournaments/{id}/{action} supports publish, open, close and cancel. Updates carry the last observed revision. Timestamps in request bodies use UTC epoch milliseconds. Supported zones are Asia/Kolkata, Asia/Dubai, Asia/Singapore and UTC.

## 4D free registration

Run the command server with npm run serve:local against the demo Auth and Firestore emulators. This starts the internal deadline scan every 30 seconds. Each pass considers up to 100 due tournaments and rechecks the deadline in a transaction. The collection group index is declared locally. Verify it and configure a trusted scheduler before deployment.

Use the [registration routes and lifecycle](../docs/DAY_4D_FREE_REGISTRATION.md). For submission, send team with sport and id, sourceRosterVersion, rulesVersion 1 and selection. Every selection has ordered starters and bench arrays. Cricket requires an empty bench plus captain, keeper and bowlers. Volleyball requires libero, either null or a bench ID. Use the same payload plus revision for replacement. Withdrawal requires revision and confirm set to true.

Operation lookup verifies current actor, sport and target access before returning a committed receipt. The local Android client persists an actor-scoped request digest and random retry key. Repeating the same request checks its receipt first. Public listings never expose registration IDs. Closure pins roster versions and the draw checks those pins. Zero or one team blocks the draw.

## 4E–4F competition commands

All match routes live under `/sports/{sport}/matches/{fixtureId}` and use `validFixtureId` (1–128 ASCII letters, digits, underscores or hyphens). Unrelated IDs keep the 80-character `validId` cap.

- `POST tournaments/{id}/draw` — bodyless organizer command; creates `draws/1`, private canonical `matches/{id}`, and organizer `fixtureSummaries/{id}`.
- `POST tournaments/{id}/publishBracket` — organizer command `{ revision, bracketVersion }`; atomically writes allowlisted `publicFixtures/{id}` and updates `publicEvents`.
- `PUT matches/{id}/schedule` — organizer command `{ version, bracketVersion, startsAt, endsAt, playingArea }`; enforces normalized area overlap, known team overlap, and predecessor/successor timing via `private/schedule`.
- `PUT matches/{id}/scorer` — organizer command `{ version, scorerUid, action: "assign" | "revoke" }`; updates `matches/{id}/assignments/{uid}`. Verified users can opt in/out via `tournaments/{id}/scorerCandidates/{uid}` once published.
- `POST matches/{id}/start` — assigned scorer only `{ version }`; requires a published bracket, public listing and matching fixture, `ready`, scheduled slot and finalized predecessors.
- `POST matches/{id}/review` — assigned scorer or organizer `{ version, reason }`; moves an in-progress match to `review` without advancing anyone.
- `POST matches/{id}/resolveReview` — organizer only `{ version, reason }`; resumes the same match in `inProgress` with its original start, score, lineups and play history.
- `POST matches/{id}/finalize` — uses the live sport engine locally. The separate simulation adapter is for emulator tests only.
- `GET matches/{id}/history?beforeSeq=N&limit=20` — authorized descending cursor pagination (max 30) for private play history and allowed edit/remove actions. Checks `matchVersion` and active organizer or scorer grant on every page.
- `POST matches/{id}/correctionPreview` — read-only organizer preview for `voidSeqs`, optional position-preserving `replacements` (`targetSeq`/`action` pairs), and `appendActions`. Returns original vs proposed score, winner, updated stats, affected downstream fixture/side, and a bound `confirmation` token.
- `POST matches/{id}/correct` — organizer commit requiring the bound `confirmation` token, `version`, `resultRevision`, and `reason`. Re-validates replay, downstream `sourceResultRevision`, permanent start history, and the `<= 500` Firestore transaction write guard (`409 correction_too_large` before any mutation if exceeded).

Run `node backend/src/local/server.mjs --check` with emulator variables to execute both read-only consistency checks (`inspectRoster` and `inspectCompetition`). `inspectCompetition` checks `events`/`timeline` length parity, private-field leak checks (`reason`, `requestKey`, `actorUid`), `voided` flags and cleared commentary on voided plays, full domain replay via `getScoringEngine(sport)` + `orderEventsForReplay` (`scoreSummary`, `periodLabel`, `stats` counts & per-metric totals), `results/{resultRevision}` parity, and downstream `sourceResultRevision`. Latest T20 benchmark (`backend/test/scoring-cricket-budget.mjs`): `eventSeq=284`, `pubBytes=1558` (< 4,096 B), `matchBytes=5441`, `historyPageMs=265`, early-ball `amendStatus=committed` (`amendMs=369`), `finalizeReplayMs=223`. Regenerate shared cross-language traces with `node backend/test/traces.ts` (`backend/test/traces.json`).

