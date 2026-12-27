![ArenaFlow — From sign-up to the final score. Football, home and cricket screens](assets/readme/hero.png)

# ArenaFlow

**[90-second app demo](https://github.com/rudrapratap19/ArenaFlow-main/releases/download/v2.0.0-preview.1/ArenaFlow-Recruiter-90s.mp4)** · **[3-minute walkthrough](https://github.com/rudrapratap19/ArenaFlow-main/releases/download/v2.0.0-preview.1/ArenaFlow-Walkthrough-3min.mp4)** · [Video chapters](Demo/Chapters.md) · [60-second trailer](https://github.com/rudrapratap19/ArenaFlow-main/releases/download/v2.0.0-preview.1/ArenaFlow_60s_FINAL_Ad.mp4)

**[Download Android APK](https://github.com/rudrapratap19/ArenaFlow-main/releases/download/v2.0.0-preview.1/ArenaFlow-staging.apk)** · [Release notes and checksum](https://github.com/rudrapratap19/ArenaFlow-main/releases/tag/v2.0.0-preview.1)

> **Staging preview** · The universal APK uses a debug signing key. Use test data only. App Check may restrict protected actions on sideloaded installs. The demo and walkthrough show Android emulator recordings with sample data.

**Tournament management and live scoring for Android** · [Screen gallery](docs/SCREENSHOTS.md) · [Engineering notes](docs/ENGINEERING_CHALLENGES.md) · [Run locally](docs/GETTING_STARTED.md)

An organizer can open registration, accept squads, generate a knockout bracket and assign scorers. Players follow the published draw and results in the same Flutter app. Four TypeScript scoring engines handle the rules that change from one sport to the next.

**Release status** · [Staging verification](docs/STAGING_VERIFICATION.md) is in progress. The screenshots use sample data.

## One tournament, from both sides

| Organizer dashboard | Choose a squad | Published bracket | Match result |
| :---: | :---: | :---: | :---: |
| [<img width="192" alt="Organizer dashboard" src="screenshots/ArenaFlow_UI/03-Organizer/03-Hub.png">](screenshots/ArenaFlow_UI/03-Organizer/03-Hub.png) | [<img width="192" alt="Choose a squad" src="screenshots/ArenaFlow_UI/04-Football/09-Squad.png">](screenshots/ArenaFlow_UI/04-Football/09-Squad.png) | [<img width="192" alt="Published bracket" src="screenshots/ArenaFlow_UI/04-Football/11-Bracket.png">](screenshots/ArenaFlow_UI/04-Football/11-Bracket.png) | [<img width="192" alt="Match result" src="screenshots/ArenaFlow_UI/04-Football/13-Match.png">](screenshots/ArenaFlow_UI/04-Football/13-Match.png) |

A three-team football cup needs just two matches. One team receives a bye into the final. Once the semifinal ends, the winner fills the other slot. The [shared competition fixtures](backend/test/traces.json) let the backend and Flutter tests check the same progression.

## Four sports, four scoring engines

| Football | Cricket | Basketball | Volleyball |
| :---: | :---: | :---: | :---: |
| [<img width="192" alt="Football" src="screenshots/ArenaFlow_UI/04-Football/10-Live-scoring.png">](screenshots/ArenaFlow_UI/04-Football/10-Live-scoring.png) | [<img width="192" alt="Cricket" src="screenshots/ArenaFlow_UI/05-Cricket/10-Live-scoring.png">](screenshots/ArenaFlow_UI/05-Cricket/10-Live-scoring.png) | [<img width="192" alt="Basketball" src="screenshots/ArenaFlow_UI/06-Basketball/10-Live-scoring.png">](screenshots/ArenaFlow_UI/06-Basketball/10-Live-scoring.png) | [<img width="192" alt="Volleyball" src="screenshots/ArenaFlow_UI/07-Volleyball/10-Live-scoring.png">](screenshots/ArenaFlow_UI/07-Volleyball/10-Live-scoring.png) |

| Engine | What the scorer tracks | Rule worth exploring |
| --- | --- | --- |
| [Football](backend/src/domain/scoring/football.ts) | Goals, cards and substitutions | [Penalty shootouts](backend/test/football-scoring.test.ts) |
| [Cricket](backend/src/domain/scoring/cricket.ts) | Deliveries, extras and wickets | [Free hits and repeated Super Overs](backend/test/cricket-scoring.test.ts) |
| [Basketball](backend/src/domain/scoring/basketball.ts) | Shots, fouls and timeouts | [Foul limits and overtime](backend/test/basketball-scoring.test.ts) |
| [Volleyball](backend/src/domain/scoring/volleyball.ts) | Rallies, rotation and sets | [Deuce and deciding sets](backend/test/volleyball-scoring.test.ts) |

## What happens when a scorer records a goal twice?

The scorer can select the duplicate, enter a reason and preview the corrected result before confirming. The backend replays the action history so later events can be checked against the revised match state.

| Review history | Edit an action | Mark for removal | Preview the result |
| :---: | :---: | :---: | :---: |
| [<img width="192" alt="Review history" src="screenshots/ArenaFlow_UI/04-Football/17-History.png">](screenshots/ArenaFlow_UI/04-Football/17-History.png) | [<img width="192" alt="Edit an action" src="screenshots/ArenaFlow_UI/04-Football/18-Amend.png">](screenshots/ArenaFlow_UI/04-Football/18-Amend.png) | [<img width="192" alt="Mark for removal" src="screenshots/ArenaFlow_UI/04-Football/19-Remove.png">](screenshots/ArenaFlow_UI/04-Football/19-Remove.png) | [<img width="192" alt="Preview the result" src="screenshots/ArenaFlow_UI/04-Football/20-Correction-preview.png">](screenshots/ArenaFlow_UI/04-Football/20-Correction-preview.png) |

[Flutter review screen](lib/sports/scoring/play_history.dart) · [Replay logic](backend/src/domain/scoring/projection.ts) · [Correction tests](test/stage_5h_test.dart)

<details>
<summary>Explore dark mode and the full gallery</summary>

| Home | Explore | Cricket | Volleyball |
| :---: | :---: | :---: | :---: |
| [<img width="192" alt="Home" src="screenshots/ArenaFlow_UI/08-Dark/02-Home.png">](screenshots/ArenaFlow_UI/08-Dark/02-Home.png) | [<img width="192" alt="Explore" src="screenshots/ArenaFlow_UI/08-Dark/03-Explore.png">](screenshots/ArenaFlow_UI/08-Dark/03-Explore.png) | [<img width="192" alt="Cricket" src="screenshots/ArenaFlow_UI/08-Dark/07-Cricket-scoring.png">](screenshots/ArenaFlow_UI/08-Dark/07-Cricket-scoring.png) | [<img width="192" alt="Volleyball" src="screenshots/ArenaFlow_UI/08-Dark/09-Volleyball-scoring.png">](screenshots/ArenaFlow_UI/08-Dark/09-Volleyball-scoring.png) |

[Browse all 141 screen previews](docs/SCREENSHOTS.md)

</details>

## How the app works

```mermaid
flowchart LR
    App["Flutter · Dart"] --> Auth["Firebase Auth"]
    App --> Repo["Sports repository"]
    Repo -->|Protected commands| API["Cloudflare Workers · TypeScript"]
    API --> Check["Identity and permissions"]
    Check --> Rules["Tournament and sport rules"]
    Rules -->|Transactions| DB[("Cloud Firestore")]
    DB -->|Snapshot listeners| Repo
```

- **Mobile** · BLoC manages [authentication](lib/presentation/blocs/auth/auth_bloc.dart). The [sports repository](lib/sports/repository.dart) scopes team, match and registration data by sport.
- **Backend** · The [command router](backend/src/core/router.ts) checks access and records operation receipts. Retrying a draw after a timeout can return the original result without generating another bracket.
- **Access control** · [Firestore rules](firestore.rules) govern direct client access. The backend separately checks who can score a match, including when an assignment changes.

[Engineering decisions](docs/ENGINEERING_CHALLENGES.md) · [Data model](docs/DATABASE_SCHEMA_V2.md) · [Hosted API](docs/STAGE_6C_HOSTED_API.md)

## Verify the project

Local results for [revision 4eb85ab](https://github.com/rudrapratap19/ArenaFlow-main/commit/4eb85ab) with Flutter 3.44.6, Dart 3.12.2 and Node 24.18.0

| Check | Result |
| --- | --- |
| Flutter tests | 171 passed |
| TypeScript backend tests | 218 passed |
| Flutter analyzer | No issues |
| TypeScript type check | Passed |

The [CI workflow](.github/workflows/checks.yml) runs these checks without a hosted account. Emulator integration tests and authenticated staging checks are separate.

```sh
flutter pub get
flutter analyze --no-pub
flutter test --no-pub
npm ci --prefix backend
npm run check --prefix backend
npm test --prefix backend
```

[Android emulator setup](docs/GETTING_STARTED.md) · [Integration tests](backend/README.md#local-verification) · [Release checks](docs/STAGING_VERIFICATION.md)

## Developer

Built by [Rudra Pratap](https://github.com/rudrapratap19) · Flutter, TypeScript and Firebase

For a short code review, start with the [draw generator](backend/src/domain/draw.ts), then follow its output into the [Dart bracket reader](lib/sports/bracket.dart) and [competition tests](test/competition_test.dart).
