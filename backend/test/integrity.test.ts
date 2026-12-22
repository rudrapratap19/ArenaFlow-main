import { test } from "node:test";
import assert from "node:assert/strict";
import { sports } from "../src/domain/draw.ts";
import {
  matchAccess,
  requireAction,
  hasStarted,
  requirePublished,
} from "../src/authorization/matchAccess.ts";
import {
  authorizeReceipt,
  receiptScope,
} from "../src/authorization/operationAccess.ts";
import { getScoringEngine } from "../src/domain/scoring/index.ts";

for (const sport of sports) {
  const id = "cup_v1_r1_m1";
  const event = {
    sport,
    schemaVersion: 2,
    organizerUid: "host",
    bracketVersion: 1,
    drawStatus: "committed",
    status: "closed",
    bracketPublished: true,
  };
  const match = {
    ...event,
    id,
    tournamentId: "cup",
    version: 4,
    status: "ready",
    scorerUid: "ref",
  };
  const profile = {
    schemaVersion: 2,
    accountStatus: "active",
    role: "participant",
  };
  const grant = {
    schemaVersion: 2,
    uid: "ref",
    matchId: id,
    sport,
    tournamentId: "cup",
    organizerUid: "host",
    active: true,
    revision: 1,
  };
  const listing = { ...event, visibility: "public", tournamentId: "cup" };
  const fixture = { ...match, visibility: "public" };
  const rights = matchAccess("ref", sport, id, profile, event, match, grant);
  test(sport + " only current scorer can play", () => {
    for (const action of [
      "lineup",
      "start",
      "events",
      "void",
      "amend",
      "commentary",
      "finalize",
    ]) {
      requireAction(action, rights);
      assert.throws(
        () => requireAction(action, { isOrganizer: true, isScorer: false }),
        /scorer_required/,
      );
    }
    for (const action of ["correct", "schedule", "resolveReview", "scorer"])
      assert.throws(() => requireAction(action, rights), /forbidden/);
  });
  for (const [name, change] of Object.entries({
    revocation: { active: false },
    identity: { uid: "other" },
    scope: { tournamentId: "other" },
    fixture: { matchId: "other" },
    sport: { sport: "unknown" },
    organizer: { organizerUid: "other" },
    revision: { revision: 0 },
  })) {
    test(sport + " reject stale grant " + name, () => {
      assert.equal(
        matchAccess("ref", sport, id, profile, event, match, {
          ...grant,
          ...change,
        }).isScorer,
        false,
      );
    });
  }
  test(sport + " inconsistent fixture or event blocks play", async () => {
    await requirePublished(async () => [listing, fixture], event, match);
    for (const change of [
      { version: 3 },
      { id: "other" },
      { sport: "unknown" },
      { eventSeq: 2 },
      { bracketVersion: 2 },
      { visibility: "private" },
      { status: "review" },
    ]) {
      await assert.rejects(
        requirePublished(
          async () => [listing, { ...fixture, ...change }],
          event,
          match,
        ),
      );
    }
    await assert.rejects(
      requirePublished(async () => [listing, undefined], event, match),
      /fixture_not_published/,
    );
    await assert.rejects(
      requirePublished(
        async () => [{ ...listing, bracketPublished: false }, fixture],
        event,
        match,
      ),
      /bracket_not_published/,
    );
  });
  test(sport + " lost access blocks receipt replay", async () => {
    const receipt = {
      ...receiptScope("ref", sport, "match", id, "cup"),
      command: "POST matches/" + id + "/events/1/amend",
    };
    await authorizeReceipt(
      async () => [event, match, grant],
      profile,
      "ref",
      sport,
      receipt,
    );
    await assert.rejects(
      authorizeReceipt(
        async () => [event, { ...match, scorerUid: "next" }, grant],
        profile,
        "ref",
        sport,
        receipt,
      ),
      /scorer_required/,
    );
    await assert.rejects(
      authorizeReceipt(
        async () => [event, match, grant],
        { ...profile, accountStatus: "suspended" },
        "ref",
        sport,
        receipt,
      ),
      /forbidden/,
    );
  });
  test(
    sport + " organizer recovery rechecks event ownership and approval",
    async () => {
      const org = { ...profile, role: "organizer", approvedSports: [sport] };
      const receipt = {
        ...receiptScope("host", sport, "tournament", "cup", "cup"),
        command: "draw",
      };
      await authorizeReceipt(async () => [event], org, "host", sport, receipt);
      await assert.rejects(
        authorizeReceipt(
          async () => [event],
          { ...org, approvedSports: [] },
          "host",
          sport,
          receipt,
        ),
        /forbidden/,
      );
      await assert.rejects(
        authorizeReceipt(
          async () => [{ ...event, organizerUid: "new" }],
          org,
          "host",
          sport,
          receipt,
        ),
        /forbidden/,
      );
    },
  );
  test(sport + " original owner may recover a withdrawal", async () => {
    const receipt = {
      ...receiptScope("ref", sport, "registration", "r", "cup"),
      command: "POST tournaments/cup/registrations/r/withdraw",
    };
    const entry = {
      schemaVersion: 2,
      registrationId: "r",
      sport,
      tournamentId: "cup",
      status: "withdrawn",
      ownerUid: "ref",
    };
    await authorizeReceipt(async () => [entry], profile, "ref", sport, receipt);
    await assert.rejects(
      authorizeReceipt(
        async () => [{ ...entry, ownerUid: "other" }],
        profile,
        "ref",
        sport,
        receipt,
      ),
    );
  });
}
test("historical start evidence survives inconsistent status", () => {
  assert.equal(hasStarted({ status: "ready", eventSeq: 0 }), false);
  for (const change of [
    { status: "review" },
    { startedAt: new Date() },
    { hasStarted: true },
    { eventSeq: 1 },
    { status: "finalized" },
  ]) {
    assert.equal(hasStarted({ status: "ready", ...change }), true);
  }
});
test("football lineup cannot replace the only goalkeeper with a forward", () => {
  const players = Array.from({ length: 6 }, (_, i) => ({
    playerId: "p" + i,
    jerseyNumber: i + 1,
    role: i ? "Forward" : "Goalkeeper",
    displayName: "Player " + i,
  }));
  const target = {
    teamName: "Club",
    players,
    starters: players.slice(0, 5).map((p) => p.playerId),
    bench: ["p5"],
  };
  const input = {
    config: { side: 5 },
    target,
    side: "home" as const,
    starters: target.starters,
    bench: target.bench,
  };
  const engine = getScoringEngine("football");
  engine.validateLineup(input);
  assert.throws(
    () =>
      engine.validateLineup({
        ...input,
        starters: ["p5", ...target.starters.slice(1)],
        bench: ["p0"],
      }),
    /goalkeeper/,
  );
});
