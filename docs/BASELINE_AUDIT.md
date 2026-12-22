# Day 1 baseline | 21 December 2026

Base c2712b72f913809d724968dff3733570901213d5 on main, local branch release/arenaflow-v2. The lockfile and seven generated desktop files were already modified. Both planning documents were untracked. The pre-edit patch and copies of the plans are in .dart_tool/day1. This is temporary build storage, so preserve the working files before cleaning. To inspect the original code without overwriting changes, use a separate checkout of the base commit and apply the saved patch there.

## Toolchain

Flutter stable 3.44.6, Dart 3.12.2, Android SDK build tools 36.0.0, Studio JDK 21.0.10, Gradle 8.12, AGP 8.9.1, Kotlin 2.1.0, Node 24.18.0 and npm 11.16.0. Android licenses remain outstanding. Flutter warns about future AGP and Kotlin support. Windows desktop tooling is incomplete and outside the Android target.

The merged release manifest includes INTERNET and ACCESS_NETWORK_STATE. It targets SDK 36 with minimum SDK 24. The example application ID and debug release signing are still present. Local build success does not establish Play eligibility.

## Dependency decisions

- Keep flutter_bloc 8.1.6, equatable 2.0.8 and intl 0.19.0. Retain the existing Flutter test SDK. The new tests use a small fake repository.
- Keep firebase_core 3.15.2, firebase_auth 5.7.0 and cloud_firestore 5.6.12 together pending a compatibility upgrade in staging.
- Keep shared_preferences 2.5.4 for legacy cleanup and non-sensitive preferences. Do not persist credentials.
- Review cupertino_icons and launcher tooling during asset work. Defer network, monitoring and payment packages until their feature phases. The Firebase CLI used for local testing is independent of the Flutter dependency graph.

## Source review

The baseline contained 59 Dart files. The review focused on authentication, navigation, model serialization, repository access, global streams, dashboard privacy and release configuration. Static searches across the tree do not constitute runtime verification of every screen.

| Area | Finding and next action |
| --- | --- |
| Team repository | Full roster reread for count updates. Use transactional membership changes and stable player IDs. |
| Tournament repository | Randomized brackets drop future slots. Replace with deterministic bracket generation and test 2, 3, 5, 8 and 16 entrants. Hide incomplete double elimination. |
| Match repository | Split match collections, repeated reads, array rewrites and diagnostic prints. Consolidate, use narrow patches and redact logs. |
| Match details | Await confirmed writes before reporting success. Preserve commentary and stats. |
| Tournament and match BLoCs | Review loading transitions, overlapping streams and cancellation. New session boundary removes prior feature state. |
| Android | Cross-drive Kotlin incremental cache exceptions occurred with C drive packages and D drive workspace. Compilation recovered. Review cache placement before CI. |

Initial analysis reported 20 warnings and 193 informational findings. No test directory existed. The first debug build overlapped edits and failed on an intermediate validator syntax error. It cannot serve as a clean pre-change build measurement. See [daily log](DAILY_LOG.md) for verified results.
