# Day 3 | Four sports in Release A

**Decision** | Football, cricket, basketball and volleyball all ship in the first free release. Each must support the journey from creating a team to publishing a final result. A selector, a generic score counter or a placeholder screen does not complete a sport.

**Status** | Local foundation implemented. All four sports have typed settings and score previews, private rosters, free drafts and a shared discovery feed. Registration, official scoring and progression remain pending. No hosted changes.

## What stays shared

Use one Flutter app, one sign-in, shared design components and one Firestore database per environment. Share discovery, ownership, scheduling, capacity checks, the locked roster workflow, single-elimination brackets, audit records and account deletion. Keep the proposed 2 to 16 team limit for the first release. Release B covers paid registration for eligible events.

Put each sport's settings, player roles, eligibility checks, scoring actions, statistics, serializers and views in its own module. Select the module using the persisted sport ID. Each module returns a validated result containing the winner, outcome, display summary and result version. Bracket progression consumes that result. It must never infer the winner by comparing two generic score integers.

## Database design

Use separate Firestore paths per sport. The four permitted keys are `football`, `cricket`, `basketball` and `volleyball`. For example, a cricket team lives under `sports/cricket/teams/{teamId}`. Use that sport root for every relationship below.

| Relative path under sports/{sportId} | Purpose and constraints |
| --- | --- |
| teams/{teamId} | Owner, sport, name, lifecycle, active player count, timestamps and schema version. Sport and owner are immutable through ordinary edits. |
| teams/{teamId}/players/{playerId} | Private display name, status and sport-specific player profile. Store stable IDs. Enforce required jersey uniqueness transactionally where applicable. |
| tournaments/{tournamentId} | Organizer, immutable sport, format, dates, venue, capacity, visibility, counters, rules version and a validated sport configuration. Freeze competitive settings before registration opens. |
| registrations/{registrationId} | Derive identity from tournament and team. Check the event, team, owner, sport, eligibility and capacity in the same transaction. Enforce one team per owner per event through a separate unique owner record. |
| registrations/{registrationId}/roster/{playerId} | Snapshot eligible players and sport roles at roster lock. Preserve historical records when the original team changes. |
| matches/{matchId} | Canonical fixture, participants or TBD slots, schedule, bracket links, lifecycle, version and compact live score summary of the correct sport. |
| matches/{matchId}/events/{eventId} | Ordered scoring actions and corrections with request ID, sequence, actor, timestamp and type-specific data. A delivery, rally or shot has its own validation. |
| matches/{matchId}/stats/{entryId} | Player and team identity plus sport-specific totals. Key by team and player to avoid collisions. |
| matches/{matchId}/commentary/{entryId} | Optional text tied to event IDs. Paginate history and keep it separate from the scoreboard. |

Store cricket innings, basketball period totals and volleyball set results as match subcollections where appropriate. Preserve canonical sport fields and rules version on records needed for validation and exports. Reject mismatched paths, unrelated sport fields, unknown types, invalid transitions and incompatible versions. Do not silently default to football.

Keep users, applications, approved organizer profiles, reports, deletion requests and audits shared. For the mixed discovery feed, use a backend-maintained `publicEvents/{id}` projection keyed by sport and tournament ID. Include only approved public details and the correct summary. Remove hidden listings on unpublish. Recheck the source tournament before registration. No unrestricted collection-group access to private data.

Build indexes for the actual queries. Examples include owned teams by status and creation time, organizer drafts by status and date, published events by sport and start time, registrations by owner and date, fixtures by tournament and round, and events by sequence. Use bounded queries and cursors. Subscribe to the current score summary and fetch detailed tabs on demand. Measure cricket and basketball event traffic separately from spectator reads.

## Organizer scope

Replace the football-only application field with a validated set of requested sports. Let an operator approve a subset. Store approved sports in a protected account field and expose only authorized sports in the directory. Existing local football approvals imply football only until explicitly reviewed. A participant can own teams across all four sports regardless of their organizer permissions.

Check verified identity, account status, approved sport, resource ownership and scorer assignment before each protected mutation. Revoking basketball access must remove basketball controls and block writes immediately while preserving other approved sports. Suspend all protected access on account suspension. Add these cases to the Day 2 session and authorization regression tests.

## Sport modules

The formats below are proposed configurable presets for local competitions. The organizer selects a supported preset before publication. Record its version on the tournament and show its rules to participants. Unsupported rule variants must be identified before registration.

### Football

- **Roster and setup** | Goalkeeper, defender, midfielder and forward. Offer 5, 7, 9 and 11 a side with configurable squad limits, half lengths and knockout tie-break policy.
- **Data and behavior** | Store period, clock, regulation goals, stoppage time, shootout attempts and separate penalty totals. Track assists, own goals, cards and substitutions. An own goal credits the opposing side. A shootout never increases regulation goals.
- **Screens** | Lineup by position, pitch view with an accessible list alternative, half and clock controls, team-specific scoring buttons, card timeline, shootout view and player statistics. Show a result such as 2-2 (4-3 on penalties).

### Cricket

- **Roster and setup** | Batter, bowler, all-rounder and wicketkeeper, with captain and keeper assignments. Support limited-overs presets such as 5, 10 and 20 overs. Configure playing side size, bowler limits, toss, first batting team and tie-break procedure.
- **Data and behavior** | Separate innings, striker, non-striker, bowler, runs, wickets, legal balls, extras, target and delivery history. Store balls as integers. Six legal deliveries end an over under the proposed preset. Wides and no-balls add runs without consuming a legal delivery. Handle strike changes, dismissals, innings completion, successful chases and a configured Super Over. Keep tie-break totals separate.
- **Screens** | Toss and XI or smaller side selection, innings scoreboard, runs/wickets, overs, chase target, required rate, ball history, batter and bowler tables. Offer run buttons, extras, wicket types and correction actions. Show the winning margin in runs or wickets. Define an operator-reviewed outcome for abandoned games before enabling progression.

### Basketball

- **Roster and setup** | Guard, forward and center with starters and substitutes. Start with five a side, configurable quarter duration, overtime, team foul limits and timeout allowances.
- **Data and behavior** | Record period, game clock, 1-point free throws, 2-point and 3-point shots, player and team fouls, timeouts, assists, rebounds and substitutions. Store quarter and overtime totals. A tied knockout game continues to overtime.
- **Screens** | Starting five, court or list view, scoreboard with quarter and remaining time, large +1/+2/+3 controls, foul indicators, timeout controls, quarter summary and player box score. Confirm the selected team and player before attributing statistics.

### Volleyball

- **Roster and setup** | Setter, outside hitter, opposite, middle blocker and libero. Start with six on court. Configure best of three or five sets, set targets, deciding-set target and winning margin.
- **Data and behavior** | Track sets won, points within each set, serving side, rotation, timeouts and substitutions. Record aces, kills, blocks and errors. Proposed defaults are 25 points for regular sets, 15 for the decider and a two-point margin. Award the match by sets won. Stop scoring after the clinching set.
- **Screens** | Rotation and serving markers, rally buttons, current set and match score, set-by-set table, substitutions and player performance. Show a 3-1 result with each set score available.

## UI and navigation

1. Show four named sport cards on participant and organizer home screens. Allow mixed discovery or filtering by sport. An organizer sees creation actions only for approved sports.
2. Carry the sport through routes, repository calls, BLoC state, pagination cursors and cached records. Opening a fixture link loads the canonical sport even if another sport was selected previously.
3. On sport change, cancel old listeners, clear incompatible draft fields and selections, reset pagination and ignore late results from the prior sport. Confirm before discarding unsaved edits.
4. Adapt the player form, team lineup, tournament settings, eligible team picker, fixture cards, bracket labels, live controls, spectator view and results to the sport. Use appropriate terms such as innings, quarters, halves or sets. Exclude irrelevant controls and statistics.
5. Share typography and navigation. Distinguish sports with labels, icons and accent colors. Test large text, dark mode, small phones, long names and screen readers. Show pending, offline and failed writes without premature confirmation.

## Delivery sequence

| Stage | Work and completion gate | Planning allowance |
| --- | --- | --- |
| Day 3A | Audit existing consumers. Define sport IDs, four typed configuration, roster, score and result models, serializers and validation tests. Document supported presets. | 7-10 hours |
| Day 3B | Add scoped Firestore paths, repositories, indexes, application and approval changes. Seed four isolated tournaments. Expand permission and malformed-data tests. | 8-12 hours |
| Day 3C | Connect sport selection to all four forms, fixture and scoreboard previews. Repair affected screens and BLoCs. Retire legacy data references as consumers move. Run Android smoke tests and capture evidence. | 9-14 hours |
| Backend and registration | Implement authoritative eligibility, locked rosters, capacity, event deduplication, result finalization, publication and bracket advancement for every sport. | Estimate after 3B |
| Scoring and live UI | Deliver four complete scoring workflows and spectator views. Test corrections, retries, simultaneous scorers and reconnects. Budget cricket separately for innings and delivery cases. | Estimate after 3C |
| Release validation | Run a complete free tournament for each sport on Android. Measure usage, verify privacy and accessibility, then complete store and signing work. | Estimate after pilot |

Day 3 now totals **24-36 focused hours** for the foundation and UI integration, roughly four to six development days at six hours per day. This is a planning estimate. Full scoring engines, backend operations and release validation follow within Release A. The earlier football-only schedule is superseded.

## Release A acceptance matrix

| Sport | Required match test | Prohibited behavior |
| --- | --- | --- |
| Football | Draw after regulation, shootout, confirmed winner advances once | Shootout attempts counted as regulation goals |
| Cricket | Wide, no-ball, over boundary, wicket, chase, tie-break and corrected delivery | Treating overs as decimal numbers or advancing on an unresolved tie |
| Basketball | Free throws, two and three point shots, period end, overtime and corrected foul | Finalizing a tied knockout game or double-counting a retried shot |
| Volleyball | 24-24 continues, 26-24 closes the set, deciding set and service change | Winning by aggregate rally points or playing past the clinching set |

For **each sport**, complete organizer approval, team creation, roster lock, free registration, a bracket with byes, live scoring, a correction, finalization, championship display and history. Verify restored sessions, two competing scorers and idempotent retries. If a downstream match has started, block winner changes until a trusted correction workflow resolves the bracket.

Test all 12 ordered cross-sport team/event mismatches, including identical document IDs under different sport roots. Verify that the UI excludes invalid teams and the backend rejects direct requests. Test a sport switch during an active subscription, partial organizer revocation and malformed payloads. Preserve the 77 Day 2 test scenarios and add coverage for each module. Record actual test counts, device results, screenshots and usage in the daily log before release.
