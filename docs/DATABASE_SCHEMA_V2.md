# ArenaFlow schema v2

The [four-sport database design](DAY_3_FOUR_SPORTS.md#database-design) defines current paths and planned backend extensions.

Use a fresh dataset. No legacy conversion job is planned. Development records remain untouched. Use Firebase Auth UIDs as profile IDs and server timestamps for stored dates. Treat fees as integer paise. Keep client-visible documents free of private fields that other readers cannot see.

## Implemented contracts

| Path | Fields and policy |
| --- | --- |
| users/{uid} | displayName (1 to 80 characters including some non-whitespace), role (participant or organizer), operator-managed approvedSports, accountStatus, schemaVersion 2, createdAt, updatedAt. Owner gets one document. Only participant and active are accepted at creation. Active owners can change displayName and updatedAt. No client deletion or listing. |
| organizerProfiles/{uid} | Public projection with displayName, organizationName, city, approvedSports, active, approvedAt and updatedAt. Trusted publisher writes. Read only active entries, limit lists to 30. Keep contact details out of this collection. |

Firebase Authentication owns email, verification and sessions. Only verified active accounts can submit organizer requests or change sports data. An authenticated user missing a profile can create a participant record transactionally. Recovery defaults to Participant when the original name is unavailable. Legacy and inactive profiles cannot open the dashboard. Account deletion must revoke authentication before removing the profile to prevent re-creation.

## Additional contracts

Teams, roster editing, drafts, public reads, publication, draw generation, bracket publication, scheduling, scorer assignment/volunteers, match start and abandonment review are active locally. Free registration and squad locking run on the local command server. All four live scoring engines run locally. Review pauses play and preserves the original start. See [permissions](AUTHORIZATION.md).

| Path | Core fields | Authority |
| --- | --- | --- |
| organizerApplications/{uid} | applicationId, organizationName, organizationType, city, requestedSports, experience, reason, termsVersion, termsAcceptedAt, status, submittedAt, reviewedAt, rejectionReason | Operator handles approval. Keep private review notes separate. |
| sports/{sport}/teams/{teamId} | ownerUid, name, sport, playerCount, rosterVersion, status, createdAt, updatedAt, schemaVersion | Owner manages roster. Count changes atomically. |
| sports/{sport}/teams/{teamId}/players/{playerId} | displayName, sport, role, jerseyNumber, status, revision, createdAt, updatedAt, archivedAt, schemaVersion | Permanent generated ID. Maximum 30 active players. |
| sports/{sport}/teams/{teamId}/jerseyNumbers/{number} | playerId, updatedAt | Private unique reservation for active jersey 1–99. |
| publicEvents/{sport}_{tournamentId} | Public event details, configuration, deadline, counts, sourceRevision, bracketPublished, bracketVersion, publishedFixtureCount, competitionStatus, championName and runnerUpName | Atomic projection. No organizer UID, private roster, registration IDs or cancellation reason. |
| sports/{sport}/tournaments/{id} | organizerUid, name, sport, format, venue, visibility, status, competitionStatus, bracketPublished, bracketVersion, matchCount, publishedFixtureCount, championName, runnerUpName, capacity, confirmedCount, reservedCount, startsAt, timeZone, registrationDeadline, revision, drawStatus, feePaise, currency, config, rulesVersion, timestamps, schemaVersion | Approved owner requests transitions. Backend controls publication, counters, bracket state and results. |
| sports/{sport}/tournaments/{event}/draws/{version} | Immutable seed order, frozen entry pointers, rulesVersion and fixtureIds | Backend only. |
| sports/{sport}/tournaments/{event}/fixtureSummaries/{match} | Organizer preview including unresolved slots, schedule metadata, scorer presence/UID, team IDs, active `reviewReason`, `reviewCount`, `reviewedAt`, and persistent `reviewHistory` (previous pause reason → resolution entries kept after resolution) | Approved event organizer only. |
| sports/{sport}/tournaments/{event}/private/schedule | Up to 15 normalized schedule intervals and revision | Backend only. Serializes schedule conflict checks. |
| sports/{sport}/tournaments/{event}/scorerCandidates/{uid} | Opt-in volunteer uid and displayName | Verified active user creates/deletes own entry once bracketPublished is true; event organizer reads list (limit 30). |
| sports/{sport}/publicFixtures/{match} | Strictly allowlisted public graph slots, team names/seeds, schedule, timeZone, status, version, sport-specific score, scoreSummary, outcome, winnerSide, winnerName and resultRevision | Public read only when parent listing has visibility public, bracketPublished true and matching bracketVersion. No UIDs, registrationIds, teamIds or rosters. |
| sports/{sport}/registrations/{id} | tournamentId, teamId, ownerUid, teamName, status, rosterVersion, sourceRosterVersion, revision, selectedCount, locked, rulesVersion, timestamps | Backend UUID per entry. Owner history only. |
| sports/{sport}/registrations/{id}/versions/{version} | players, selection, sourceRosterVersion, rosterVersion | Immutable snapshot per submission. Owner get only. |
| sports/{sport}/tournaments/{event}/entries/{id} | teamName, selectedCount, status, locked, timestamps | Approved event organizer only. |
| sports/{sport}/tournaments/{event}/owners/{uid} and teams/{teamId} | registrationId | Backend-only unique pointers released on withdrawal. |
| sports/{sport}/tournaments/{event}/private/registrationState and drawInput | registrationIds and membership revision or pinned rosterVersions | At most 16 active registrations. Backend only. |
| sports/{sport}/matches/{id} | Canonical private fixture: graph slots, resolved sides, organizerUid, scorerUid, schedule, score, scoreSummary, outcome, winnerSide/winnerName, loserSide/loserName, resultRevision, rulesVersion, status, hasStarted, startedAt, reviewCount, eventSeq, round, position, next link, bracketVersion, version, timestamps | Backend writes and reads only (all client reads/writes denied even if marked `visibility: "public"`). Finalization, correction preview/commit, and advancement run atomically. |
| sports/{sport}/matches/{id}/assignments/{uid} | Scorer grant: uid, sport, tournamentId, matchId, organizerUid, active, revision, schemaVersion | Backend writes only. Verified assignee or approved event organizer get only. |
| sports/{sport}/matches/{id}/results/{revision} | Immutable validated outcome, supersedes, reason, actorUid, winnerSide, winnerTeamId, score, simulated flag (verified against bound `confirmation` token from `/correctionPreview` on `/correct`) | Backend only. |
| sports/{sport}/matches/{id}/commentary/{eventId} | Private commentary record for a live action | Command writes only. Public text appears on the timeline. |
| sports/{sport}/matches/{id}/events/{seq} | Immutable action or void record with actor and request metadata | Backend only. Corrections append records and replay the ordered history. |
| sports/{sport}/publicFixtures/{id}/timeline/{seq} | Sequence, label, period, side, void status and public commentary | Read through a visible parent fixture. No audit reasons or actor IDs. |
| sports/{sport}/publicFixtures/{id}/stats/{entryId} | Team side and name, display name, jersey number, sport-specific totals, sport, tournamentId and bracketVersion | Read through a visible parent fixture. |
| sports/{sport}/operators/{uid}/operations/{key} | Actor, sport, command, target type and ID, tournament context, fingerprint, result and schema version | Backend only. Recheck current access on recovery. |
| reports, deletionRequests, auditLogs | resource ID, actor, status, time and minimal operational metadata | Private operator workflows with redaction and retention. |
| payments, paymentOperations, webhookEvents | order link, operation key, event ID, amount, currency, lifecycle, timestamps | Paid release only. Backend confirms capture and handles retry and reconciliation. |

## Invariants and query plan

- Tournament progression goes from draft through publication, registration, closure, bracket generation, play, completion and archival. Define cancellation and correction permissions before implementing transitions.
- Require an eligible team, open window and available capacity in the same registration transaction. Confirmed plus reserved must never exceed capacity. Cancellation and retries change counts once.
- Generate knockout nodes from the locked entrant list. Use tournament, bracket version, round and position for deterministic match IDs. Advance each winner once. Test byes and tie-breakers.
- Add composite indexes with the corresponding queries and rules. Expect published discovery by sport and startDate, owner teams by createdAt, registrations by ownerUid, tournamentId and createdAt, and matches by tournamentId, round and position. Validate indexes in staging.
