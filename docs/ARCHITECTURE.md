# ArenaFlow architecture

The active dashboard lives under lib/sports. SportPanel is keyed by sport and Pages owns bounded query subscriptions and page cursors. The previous team, tournament and match BLoCs and screens remain in source for reference. They are disconnected from the app and their legacy collections are denied.

Flutter views dispatch BLoC events. AuthRepository coordinates Firebase Auth and Firestore through the injected FirebaseService. The service binds both clients to the same Firebase app. The public organizer query is separate from private account reads.

Sign-in, signup, reset, recovery and logout are serialized. Form submissions during an in-flight request are ignored. A missing profile is created in a retryable transaction that reads before writing. An unavailable profile opens recovery with retry and logout. Invalid or legacy roles never fall back to organizer access.

The authenticated identity and approved sports key the navigator. Changing identities discards the previous navigation stack and feature state. Named route guards handle signed-out users and organizer-only creation routes. Firestore rules enforce data permissions independently.

## Next boundaries

1. Day 2 added email verification, live role and suspension checks, and local organizer review. See [authentication](AUTHENTICATION.md). Hosted enforcement and production operations remain pending.
2. Validate a trusted TypeScript backend with token verification, ownership checks and Firestore transactions. Defer provider selection until measured feasibility. Keep registration capacity and official bracket generation authoritative there.
3. Replace the legacy match sources with the v2 contract. Scope streams to active screens, cancel subscriptions on filter change and paginate history.
4. Separate Android application IDs, signing and Firebase projects before external distribution. Keep payments outside Release A.
