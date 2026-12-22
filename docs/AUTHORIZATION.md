# Authorization boundaries

The [four-sport plan](DAY_3_FOUR_SPORTS.md) defines the local sport scopes. Each sport path binds its sport field to the path ID.

The mobile app has participant and organizer roles. The operator is separate and has no client-selectable role. Firestore reads the private profile and Firebase token for each protected operation. The UI guards alone do not authorize a write.

| Resource | Allowed client access |
| --- | --- |
| users/{uid} | Owner get, participant-only creation and limited name updates for active accounts. Verification is unnecessary to finish signup. |
| organizerApplications/{uid} | Verified active owner gets own record. Participants create pending requests or withdraw pending requests. Rejected or withdrawn requests can be replaced with a different application ID. |
| organizerProfiles/{uid} | Active public directory, query limit 30. Trusted publication only. |
| sports/{sport}/teams/{teamId} | Verified active owner can create a v2 team with zero players, read it and edit its name. No owner transfer, player count manipulation or deletion. |
| sports/{sport}/teams/{teamId}/players/{playerId} | Verified team owner can read. Only authenticated command handlers may add, edit or archive. Each command verifies the active owner, role, reservation and roster version before commit. |
| sports/{sport}/tournaments/{id} | Only the approved and verified owner can read the source. All draft and lifecycle writes require commands. Capacity is 2 to 16. |
| publicEvents/{id} | Public visibility required. Lists limited to 30. No client writes. |
| sports/{sport}/publicFixtures/{id} | Public get and list (limit 30) only when parent listing has visibility public, bracketPublished true and matching bracketVersion. No client writes. |
| sports/{sport}/publicFixtures/{id}/timeline/{seq}, stats/{entryId} | Read-only public get and list (limit 30) gated on the parent `publicFixtures/{id}` matching a visible, published parent listing with matching `bracketVersion`. No private `reason`, `requestKey`, or `actorUid`. No client writes. |
| sports/{sport}/tournaments/{id}/fixtureSummaries/{match} | Currently approved event organizer get and list (limit 30) only. No client writes. |
| sports/{sport}/tournaments/{id}/scorerCandidates/{uid} | Verified active owner creates own entry (`uid`, `displayName` matching profile) once `bracketPublished` is true and can delete own entry. Get allowed for owner or approved organizer; list (limit 30) for approved organizer only. |
| sports/{sport}/matches/{id}/assignments/{uid} | A verified user with an active account can read their own grant for the same sport, match and tournament. An active grant must also match the current scorer. An inactive grant tells the former scorer to leave the scoring screen. The approved event organizer can read assignments. No client writes or lists. |
| Registration history | Verified active owner only, with sport and schema constraints. Lists require a limit of at most 30. Get individual version documents through the parent owner check. |
| Tournament entries | Currently approved event organizer only. Summaries exclude private players and owner UIDs. Lists require a limit of at most 30. |
| Other paths | Denied, including canonical `sports/{sport}/matches/{id}` (even if marked `visibility: "public"`), membership locks, draw manifests, `private/schedule`, match `results`, match `events`, operation receipts, registration writes, legacy matches, payment records and audit entries. |

Bound team and tournament lists to 30 and query only eligible documents. Filter owner, schema, visibility and status as applicable. A public document must contain only public fields. The schema for draft creation is intentionally smaller than the future event model.

The new sports dashboard uses scoped paths. Hosted rules have not been inspected.

## Local match commands

The assigned scorer must hold a current active grant. An approved event organizer may read private state, schedule fixtures, manage grants, resolve a review or correct a result. Both roles can pause a live match. Only the assigned scorer can start, submit lineups or actions, edit commentary, amend or void play and finalize. Organizer status alone grants no scoring rights.

- `GET /sports/{sport}/matches/{id}/history?beforeSeq=N&limit=20` — exclusive descending cursor pagination (default 20, max 30). Rechecks verified identity, active profile, sport, tournament, publication, current organizer or scorer authority, and `matchVersion` on every page; omits tokens, request keys, and actor UIDs.
- `POST /sports/{sport}/matches/{id}/correctionPreview` — read-only organizer preview routed through the same authorization and replay validation as `POST /correct`. Returns original vs proposed score, winner, updated player totals, affected successor fixture/side, and a bound `confirmation` token required by `POST /correct`. Creates no receipt, revision, or mutation.

Receipt lookup checks current rights for the original actor, sport, operation and resource. A revoked scorer cannot use an earlier receipt to read private match data. A participant retains access to their own registration history following withdrawal.
