# Stage 5G — Tournament and scoring integrity

**Verified locally on 22 December 2026.** All 474 tests passed. See [verification and remaining release work](DAILY_LOG.md).

Scope includes the four Release A sports on local emulators. Preserve existing registration, progression and audit history. Rerun the original 404 tests and add regression coverage. Do not deploy or touch hosted data.

## Work order and acceptance criteria

1. **Match access.** Share the current verified actor, sport approval, event ownership, match linkage and assignment checks across private scoring reads, starts, event changes, reviews, finalization and recovery. Replace the previous grant atomically. An old active grant cannot read private scoring state or write. Observe assignment changes in Flutter, drop sensitive data on permission loss and ignore late asynchronous completions.
2. **Permanent start history.** Record the original start time once. Review freezes play. An organizer must supply a reason to resume in progress. Preserve score, lineups, events, clocks and start time. Block scheduling or an upstream correction whenever a dependent match has started, even if its status is inconsistent. Test review, resume, stale versions and simultaneous mutations.
3. **Publication.** Require a committed, published bracket, visible listing and synchronized public fixture in the same transaction before play. Pre-publication scheduling and assignment remain available. Require the same consistency on scoring mutations. Prevent publishing previously played private fixtures with incomplete history.
4. **Corrections.** Replay validated actions, append immutable private events, publish sanitized replacement and void entries, update statistics and advance only the correct side. Reject empty, duplicate, already voided or missing targets. Validate continuity of event history. Check corrections in the actual scoring path as well as the simulation harness.
5. **Commentary.** Allow eligible live actions only. Reject voided events, control records and closed matches. Keep the same event sequence while advancing the canonical, organizer and public versions. Do not store comments in recovery responses.
6. **Receipts.** Persist actor, sport, command, target, event, fingerprint and minimal result. Reauthorize by current rights on lookup and direct replay. Preserve owner recovery after withdrawal. Distinguish unknown from denied and transient failures. Clear invalid retries and prevent responses crossing account changes.
7. **Smaller issues and verification.** Check pinned roster identities, enforce the football starting keeper when lineups change, protect public fixture readers, validate request shape and fixture IDs, fix stale UI wording and pending-action handling. Exercise disabled controls, logout, duplicate actions, resumption, changed permissions and timestamps. Run domain, emulator, rules, Flutter, analyzer, Android and build checks. Record observed results and remaining limitations in DAILY_LOG.md.

## Decisions

- A review is an interruption. Resume the same match, without a reset, forfeiture or winner override.
- Commentary closes with play. Corrections use separate audited commands.
- The backend is authoritative. A cached grant alone cannot authorize a command. No tokens, rosters or raw scoring actions are saved to ordinary device preferences.
- Preserve the event-specific scorer volunteer list, registration history and separate sport roots. No payment, hosting or store configuration changes.

## Additional fixes and checks from implementation

- Observe assignment changes on Android. Allow the verified former scorer to receive their own inactive grant while rejecting a stale active grant, a different user and any unauthorized scoring request. Check pause, resume and revocation from a separate organizer session.
- Reject missing draw pins before any fixtures are written. Restore the test account after suspension so the next test exercises roster validation.
- Refresh open stats and timeline views when the fixture version changes. Hide commentary on voided plays and remove private reasons from void labels. Use readable cricket action names and distinguish runs added to a penalty.
- Exercise all four scorer pages with synthetic teams. Retain [Android screenshots](../screenshots/day5g/) and record test totals in [the daily log](DAILY_LOG.md). The screenshots predate the final cricket label cleanup.
