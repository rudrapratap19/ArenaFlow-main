# Day 4 and the free tournament lifecycle

Stages 4A–4D are implemented locally. See [backend verification](../backend/README.md) and [daily checks](DAILY_LOG.md). Hosted provider selection and 4E–4F remain open. No hosted deployment, billing change or data migration has been performed.

## Starting point before 4A

The active Flutter code is in lib/sports. SportsRepository creates private drafts and adds players. EventPage reads the canonical event, fixtures and owned teams. Settings.accepts checks sport and count. The picker has no registration effect. The demo seeder writes listings directly. Existing jersey IDs double as player IDs. Preserve the 53 Flutter and 88 emulator scenarios, adapting fixtures when contracts change. Use fictional data and a clean local reset.

## 4A — Day 4 deliverable, 6–9 hours

1. Define the knockout contract (1 hour). Use a pure TypeScript domain module in backend/src/domain with no Firebase or Worker imports. Maintain one authoritative generator. Flutter consumes the serialized output through typed models. Include sport, tournament ID, bracket version, seed order, rules version and generation method. Validate unique registration IDs and team IDs, confirmed status, locked roster version, tournament membership and a single sport. Reject fewer than two or more than sixteen entrants and counts above capacity.
2. Generate the draw (2–3 hours). For preview use explicit seed order. For unranked competitions propose a single backend shuffle committed with the draw. Do not permit rerolls. Round up to the next power of two, distribute seeds by recursive mirrored pairing and give empty slots to the highest seeds. Record each first-round bye as a direct slot assignment. Create no playable bye match. Later empty slots reference their source match. Never auto-advance an unresolved slot.
3. Define fixture output (1–2 hours). Derive a deterministic ID from tournament, bracket version, round and position within the sport root. Include two typed slots, next match ID and destination slot, status, version and schedule. Use waiting until both teams are known, ready when known, scheduled when a time is assigned. The final has no successor. Keep score absent until initialized by the correct sport module. Keep contact and roster data out of public fixtures.
4. Verify (2–3 hours). Exhaustively test every size from 2 to 16 for all four sports. Assert N minus one playable matches, one final, no repeated first appearances, exactly one destination per non-final winner, no cycles and identical output for identical inputs. Reject empty, singleton, duplicate, foreign, oversized and unconfirmed inputs. Simulate either side winning and prove exactly one champion. Store golden JSON examples for Flutter and backend tests.

| Teams | Draw slots | Byes | Playable matches | Rounds |
| --- | --- | --- | --- | --- |
| 2 | 2 | 0 | 1 | 1 |
| 3 | 4 | 1 | 2 | 2 |
| 5 | 8 | 3 | 4 | 3 |
| 8 | 8 | 0 | 7 | 3 |
| 16 | 16 | 0 | 15 | 4 |

For five seeds, the opening game is 4 versus 5. Seed 1 awaits that winner and seeds 2 and 3 meet in the other semifinal. No scores or player statistics are recorded for byes.

**Exit** — A repeatable test command, reviewed fixture examples and passing invariants. No client can persist a draw. This milestone can ship to the development branch independently of hosting.

## 4B — Trusted API feasibility, 5–8 hours

- Prototype a TypeScript Worker with a local Firebase adapter. Separate identity verification, authorization, commands and data access. Verify Firebase identity through a supported library, derive UID from the token, and check verification, account status, current sport permissions and ownership on each protected command. Keep emulator credentials and verification shortcuts out of production builds.
- Prove a Firestore REST transaction with a conditional update, conflict retry and stored operation receipt. Test expired credentials, revoked access, contention, disconnect after commit and replay. Use bounded retries. Return an explicit retryable error after exhaustion.
- Measure cold and warm latency, CPU, requests, Firestore operations and payload size for the largest roster and draw. Record runtime compatibility and secret management. Local results cannot establish hosted feasibility. Document any staging access needed before selecting the provider. Keep provider-independent work moving if hosting is undecided.

**Exit** — Document measured results and a go or revise decision. Never move capacity, publication or advancement into Flutter to bypass a hosting issue.

## 4C — Roster identity and publication, 24–37 hours

The [detailed 4C plan](DAY_4C_ROSTERS_AND_PUBLICATION.md) supersedes the earlier 8–12 hour allowance. It brings roster and publication screens forward from 4F. Participant detail reads move to a complete public projection so the canonical tournament can remain private.

- Replace jersey-derived IDs with stable player IDs. Reserve jersey numbers in a team-level index transactionally. Support add, edit and archive, release old numbers safely and reconcile active counts. Update the Day 3 player tests. Preserve historical snapshots when a team or player changes.
- Add server-validated start time, registration deadline, venue, local time zone, capacity, format and versioned settings. Require deadline before start. Freeze competitive settings at publication. Reject fees, reserved slots and unsupported rules in Release A.
- Define draft → published → open → closed → inProgress → completed. A separate draw status tracks ungenerated and committed draws. Cancellation requires a reason and removes discovery eligibility. Preserve registration history. Block routine cancellation after play begins until an operator process exists.
- Publish and update publicEvents/{sport_tournamentId} in the same transaction as the source event. Expose only approved public fields. Recheck source visibility when opening an event. Prevent stale public fixture reads after unpublishing. Test queries and indexes with a bounded cursor.

**Exit** — A verified owner can publish only in approved sports. Partial revocation, suspension, stale edits and forged requests fail. A participant sees the matching listing without private identity or roster data.

## 4D — Free registration and roster locking, 31–48 hours

The [detailed 4D plan](DAY_4D_FREE_REGISTRATION.md) supersedes the original allowance. It includes participant and organizer registration screens, restart recovery and deadline processing. Remove overlapping UI work from 4F when re-estimating.

All paths below are relative to sports/{sportId}. Use collision-safe deterministic keys for event/team and event/owner relationships. Validate the canonical references even when different sports reuse identical IDs.

| Record | Purpose |
| --- | --- |
| registrations/{registrationId} | Event, team, owner, status, roster version, submission time and public team name snapshot |
| registrations/{registrationId}/versions/{rosterVersion} | Immutable squad snapshot with stable player IDs, jerseys, roles and assignments |
| tournaments/{id}/teams/{teamId} | One active registration per team and event |
| tournaments/{id}/private/registrationState | Active registration IDs and membership revision |
| tournaments/{id}/owners/{uid} | One active team per owner per tournament |
| operators/{uid}/operations/{operationId} | Actor, command, request fingerprint and committed response for retries |
| tournaments/{id}/private/drawInput | Frozen registration IDs. Backend-only. |
| tournaments/{id}/draws/{version} | Frozen entrants, source versions, seed order and fixture IDs |
| matches/{id} | Canonical fixture, public team display fields and sport-specific score summary |

1. Accept a selected roster and request ID. Derive identity server-side. Read the event, team, selected players, owner lock, existing registration and operation receipt before any writes.
2. Require an active verified owner, active team, matching sport, open registration window, eligible lineup, free fee and available capacity. Derive counts from authoritative records. Validate unique players and jerseys. Reject malformed or stale selections.
3. Commit a confirmed registration, private roster snapshot, owner lock, counter increment, receipt and audit together. Reuse the response on identical retries. Reject reuse of the same key with changed input.
4. Proposed policy — allow replacement of a complete eligible selection and withdrawal before closing. Version every change. Withdrawal releases the owner lock and decrements once. Close registration transactionally to freeze the latest confirmed snapshots. A concurrent registration must either commit before closure or fail. No background edits to historical snapshots.
5. If fewer than two teams remain, block draw generation. Offer explicit cancellation or a reviewed deadline extension before a draw exists. Never invent an opponent.

### Proposed eligibility and UI requirements

| Sport | Server validation | Participant and organizer screens |
| --- | --- | --- |
| Football | Selected 5, 7, 9 or 11 starters, one starting keeper, total within configured squad limit | Positions, starters, substitutes, half length and tie-break |
| Cricket | Configured playing side, captain and wicketkeeper assigned, sufficient bowling capacity under the chosen limit | Playing side, captain, keeper, overs and bowler limit. Toss stays with match setup |
| Basketball | Five distinct starters with valid roles, remaining players as substitutes | Starting five, bench, quarters, overtime, team fouls and timeouts |
| Volleyball | Six distinct starting rotation slots, valid libero assignment if used | Rotation order, libero, best-of format, targets and winning margin |

These are proposed local competition rules. Validate cricket bowling eligibility and libero restrictions against supported presets before publication. Keep the existing 30-player team limit separate from the selected tournament squad.

**Exit** — Race two owners for the last slot, race two teams of one owner, replay after network loss, withdraw twice and close during submission. Exactly one eligible final-slot request succeeds. Counters, owner locks and snapshots agree. Test all 12 ordered sport mismatches on the trusted API.

## 4E — Draw persistence and result progression, 26–39 hours

See the [detailed 4E and 4F implementation plan](DAY_4E_4F_IMPLEMENTATION_PLAN.md) for the revised scope, dependencies and acceptance matrix. It supersedes the earlier 8–12 hour estimates per stage.

- Read the closed event and frozen entrants. Commit the draw manifest, canonical fixtures, bracket version and receipt atomically. Duplicate generation returns the existing draw. Competing requests cannot overwrite it. Do not copy demo fixtures or read legacy tournamentMatches.
- Separate organizer scheduling from scorer permissions. Reject a scorer without current assignment. Finalize using the expected match version, trusted sport result, source event and destination slot in one transaction. Write the winner exactly once, increment versions, advance only into the designated slot and audit the action. For the final, store the champion and complete the tournament.
- Test with validated result fixtures until real scoring engines exist. Football penalties stay separate, cricket requires a resolved innings outcome, basketball ties require overtime and volleyball uses sets won. Reject unresolved ties, abandoned games without a decision, unknown winners and conflicting destinations. Never accept a client-supplied winner as proof.
- Block official finalization for a sport until its authoritative scoring validator exists. Freeze corrections after a downstream match starts. Route earlier corrections through a separately audited operation.

**Exit** — Simulate simultaneous semifinal completion, a retried final, conflicting claims and missing links. Eight entrants produce seven played matches and one champion. No duplicate advancement or orphaned fixtures.

## 4F — Flutter integration and pilot, 22–35 hours

- Extend lib/sports with typed event, registration, roster and bracket models, a command repository and scoped state controllers. Retain existing read streams. Cancel listeners on sport or account change. Bind retries to the original operation and clear stale selections.
- Organizer flow — edit draft, validate, preview public fields, publish, open, review counts, close, inspect frozen entrants, generate once and schedule. Display real teams, byes, unresolved slots and final status. Provide a compact accessible round list.
- Participant flow — discover, inspect requirements, select owned team and eligible roster, review, submit, view confirmation and history, amend or withdraw while allowed. Handle full, closed, duplicate, invalid roster, lost access and offline outcomes. Show success only after server confirmation.
- Test one free event per sport with separate participant and organizer accounts. Include 3, 5, 8 and 16 entrants across the pilots. Exercise restart, offline retry, two devices, changed permissions, small screens, large text and dark mode. Record screenshots, operation counts and failures in DAILY_LOG.md. Distinguish simulated results from live scoring.

**Exit** — Existing regression scenarios and new domain, rules, API, widget and Android checks pass. Document remaining hosted verification separately. No paid registration, live scoring engine, production rollout or store submission in this phase.

## Estimate and sequencing

Use the pinned registration versions from 4D when implementing 4E scheduling and progression. Keep production hosting and full scoring as separate milestones.
