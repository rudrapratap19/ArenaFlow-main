# Engineering decisions in ArenaFlow

[Overview](../README.md) · [Run locally](GETTING_STARTED.md)

## 1. What can four sports share?

A team registration needs an owner, a tournament and a squad. A cricket delivery needs a striker, a bowler and a legal-ball count. ArenaFlow shares the tournament workflow and selects a scoring engine by sport. The Flutter client mirrors this split with dedicated scorer screens and a shared shell.

Adding a sport requires work in both languages. Shared fixtures help catch disagreements about what the client can display. See the [engine registry](../backend/src/domain/scoring/index.ts), [Dart sport definitions](../lib/sports/domain.dart) and [cricket examples](../backend/test/scoring-traces/cricket.json).

## 2. What if a draw succeeds but the response is lost?

Generating the same draw twice would risk conflicting fixtures. The router scopes an operation key to the sport and actor. It checks authorization and reads the receipt in a transaction. Retrying the original request can recover its result. Reusing the key for a different event is rejected.

The client must retain the original key across retries. See the [command client](../lib/sports/commands.dart), [transaction handler](../backend/src/core/router.ts) and [draw contract](../backend/README.md#command-contract).

## 3. How does an odd-sized bracket stay consistent?

In a three-team draw, one entrant advances without playing the first round. The other two compete for the remaining final slot. TypeScript generates the draw and Dart decodes the resulting fixture slots. The shared traces cover initial, scheduled, partially played and completed brackets for 3, 5, 8 and 16 entrants.

[Generator](../backend/src/domain/draw.ts) · [Trace data](../backend/test/traces.json) · [Dart checks](../test/competition_test.dart)

## 4. Why replay a correction?

Removing an early rally can change who should serve next. Subtracting a point alone would leave rotation and service state inconsistent. The correction workflow replays actions, lets the scorer review a proposed result and can reject an invalid sequence.

```mermaid
sequenceDiagram
    participant S as Scorer
    participant A as Command API
    participant E as Sport engine
    S->>A: Request correction preview
    A->>E: Replay with proposed change
    E-->>A: Revised state or validation error
    A-->>S: Review outcome
    opt Scorer confirms a valid change
        S->>A: Submit correction
        A->>A: Check authorization and current state
    end
```

[Replay implementation](../backend/src/domain/scoring/projection.ts) · [Scoring commands](../backend/src/commands/scoring.ts) · [Volleyball tests](../backend/test/volleyball-scoring.test.ts)

## 5. What happens when a match changes hands?

A scorer may have an old screen open after an organizer changes the assignment. The API checks the current grant and match state. A previously successful command receipt also needs a fresh access check. The integrity suite covers stale grants, mismatched fixtures and lost access.

[Access tests](../backend/test/integrity.test.ts) · [Firestore rules](../firestore.rules) · [Authorization model](AUTHORIZATION.md)

## Verification boundary

The local suites exercise code paths and sample records. Hosted authentication, App Check and operational readiness require separate evidence. See the [staging checklist](STAGING_VERIFICATION.md).
