import { getScoringEngine } from "../domain/scoring/index.ts";
import { padSeq, type ScoringEvent } from "../domain/scoring/shared.ts";
import { orderEventsForReplay } from "../commands/scoring.ts";
import type { Sport } from "../domain/draw.ts";

export type DocSnapshot = {
  id: string;
  data: Record<string, unknown>;
};

export type InspectorReader = {
  getDoc(path: string): Promise<Record<string, unknown> | undefined>;
  listCollection(path: string): Promise<DocSnapshot[]>;
};

export type InspectionResult = {
  status: "clean" | "issues" | "inconclusive";
  errors: string[];
  inconclusiveMatches: string[];
};

export function inspectRosterData(input: {
  playerCount: unknown;
  players: DocSnapshot[];
  jerseySlots: DocSnapshot[];
}): string[] {
  const errors: string[] = [];
  if (input.playerCount !== input.players.length) errors.push("count mismatch");
  const expected = new Map<string, string>();
  for (const player of input.players) {
    const number = String(player.data.jerseyNumber);
    if (expected.has(number)) errors.push("duplicate jersey " + number);
    expected.set(number, player.id);
  }
  for (const slot of input.jerseySlots) {
    if (expected.get(slot.id) !== slot.data.playerId) {
      errors.push("invalid reservation " + slot.id);
    } else {
      expected.delete(slot.id);
    }
  }
  for (const number of expected.keys()) {
    errors.push("missing reservation " + number);
  }
  return errors;
}

/**
 * Pure, read-only, Admin-SDK-free competition integrity inspector.
 * Detects live-match version changes during inspection and reports them as "inconclusive"
 * instead of false positives.
 */
export async function inspectCompetitionReadOnly(
  reader: InspectorReader,
  sport: Sport,
  tournamentId: string,
): Promise<InspectionResult> {
  const root = "sports/" + sport;
  const eventPath = root + "/tournaments/" + tournamentId;
  const listingPath = "publicEvents/" + sport + "_" + tournamentId;
  const [event, listing, manifest] = await Promise.all([
    reader.getDoc(eventPath),
    reader.getDoc(listingPath),
    reader.getDoc(eventPath + "/draws/1"),
  ]);
  const errors: string[] = [];
  const inconclusiveMatches: string[] = [];
  if (!event) {
    return { status: "issues", errors: ["missing tournament"], inconclusiveMatches };
  }
  if (event.drawStatus !== "committed") {
    return { status: "clean", errors, inconclusiveMatches };
  }
  if (!manifest) {
    return { status: "issues", errors: ["missing draw manifest"], inconclusiveMatches };
  }

  const fixtureIds = Array.isArray(manifest.fixtureIds)
    ? (manifest.fixtureIds as string[])
    : [];
  const entrants = Array.isArray(manifest.entrants)
    ? (manifest.entrants as Record<string, unknown>[])
    : [];
  const teamSet = new Set<string>();
  for (const e of entrants) {
    if (
      !e.registrationId ||
      !Number.isInteger(e.rosterVersion) ||
      (e.rosterVersion as number) < 1
    ) {
      errors.push("unpinned entrant " + String(e.teamId));
    }
    const tid = String(e.teamId);
    if (teamSet.has(tid)) errors.push("duplicate entrant " + tid);
    teamSet.add(tid);
  }
  if (entrants.length >= 2 && fixtureIds.length !== entrants.length - 1) {
    errors.push(`invalid fixture count ${fixtureIds.length} for ${entrants.length} entrants`);
  }

  const byId = new Map<string, Record<string, unknown>>();
  for (const fid of fixtureIds) {
    const matchPath = root + "/matches/" + fid;
    const summaryPath = eventPath + "/fixtureSummaries/" + fid;
    const pubPath = root + "/publicFixtures/" + fid;
    const [m, s, p] = await Promise.all([
      reader.getDoc(matchPath),
      reader.getDoc(summaryPath),
      reader.getDoc(pubPath),
    ]);
    if (!m) {
      errors.push("missing match " + fid);
      continue;
    }
    const initialVersion = m.version;
    byId.set(fid, m);
    if (!s) errors.push("missing summary " + fid);
    else if (s.version !== m.version || s.status !== m.status) {
      errors.push("stale organizer summary " + fid);
    }
    if (m.hasStarted && ["waiting", "ready"].includes(String(m.status))) {
      errors.push("started match reverted " + fid);
    }
    if (event.bracketPublished && typeof m.eventSeq === "number" && m.eventSeq > 0) {
      const [tlDocs, evDocs, stDocs] = await Promise.all([
        reader.listCollection(pubPath + "/timeline"),
        reader.listCollection(matchPath + "/events"),
        reader.listCollection(pubPath + "/stats"),
      ]);
      // Re-read match version to avoid false positives on concurrently updated live matches.
      const mAfter = await reader.getDoc(matchPath);
      if (mAfter && mAfter.version !== initialVersion) {
        inconclusiveMatches.push(fid);
        continue;
      }
      if (tlDocs.length !== m.eventSeq) {
        errors.push("timeline length mismatch " + fid);
      }
      const voidedTargets = new Set<number>();
      for (const td of tlDocs) {
        const t = td.data;
        if (t.reason !== undefined && t.reason !== null) {
          errors.push("private reason leaked in timeline " + fid + "/" + td.id);
        }
        if (t.requestKey !== undefined || t.actorUid !== undefined) {
          errors.push("private audit leaked in timeline " + fid + "/" + td.id);
        }
        if (t.kind === "void" && typeof t.targetSeq === "number") {
          voidedTargets.add(t.targetSeq);
        }
        if (t.voided === true && t.commentary !== null && t.commentary !== undefined) {
          errors.push("commentary visible on voided play " + fid + "/" + td.id);
        }
      }
      for (const td of tlDocs) {
        const t = td.data;
        if (t.kind === "action" && voidedTargets.has(t.seq as number) && t.voided !== true) {
          errors.push("timeline voided flag mismatch " + fid + "/" + td.id);
        }
      }
      const events = evDocs.map((d) => d.data as unknown as ScoringEvent);
      if (events.length !== m.eventSeq) {
        errors.push("event log length mismatch " + fid);
      } else {
        const resolved = (m.resolved ?? {}) as Record<string, Record<string, unknown> | undefined>;
        const homeSide = resolved.home;
        const awaySide = resolved.away;
        if (homeSide?.registrationId && awaySide?.registrationId) {
          const [homeReg, awayReg] = await Promise.all([
            reader.getDoc(`${root}/registrations/${String(homeSide.registrationId)}/versions/${String(homeSide.rosterVersion)}`),
            reader.getDoc(`${root}/registrations/${String(awaySide.registrationId)}/versions/${String(awaySide.rosterVersion)}`),
          ]);
          const toLineup = (
            sideKey: "home" | "away",
            side: Record<string, unknown>,
            d: Record<string, unknown>,
          ) => {
            const sel = (d.selection ?? {}) as Record<string, unknown>;
            const lineups = (m.lineups ?? {}) as Record<string, Record<string, unknown> | undefined>;
            const saved = lineups[sideKey];
            const extras =
              sport === "volleyball"
                ? { libero: sel.libero ?? null }
                : sport === "cricket"
                  ? {
                      captain: sel.captain ?? null,
                      keeper: sel.keeper ?? null,
                      bowlers: Array.isArray(sel.bowlers) ? sel.bowlers : [],
                    }
                  : undefined;
            return {
              teamName: String(side.teamName),
              players: ((d.players ?? []) as Record<string, unknown>[]).map((pl) => ({
                playerId: String(pl.playerId),
                displayName: String(pl.displayName),
                jerseyNumber: Number(pl.jerseyNumber),
                role: String(pl.role),
              })),
              starters: ((saved?.starters ?? sel.starters ?? []) as string[]).slice(),
              bench: ((saved?.bench ?? sel.bench ?? []) as string[]).slice(),
              ...(saved?.extras ? { extras: saved.extras as Record<string, unknown> } : extras ? { extras } : {}),
            };
          };
          if (homeReg && awayReg) {
            const engine = getScoringEngine(sport);
            const homeLineup = toLineup("home", homeSide, homeReg);
            const awayLineup = toLineup("away", awaySide, awayReg);
            const ordered = orderEventsForReplay(events);
            try {
              const reduced = engine.reduceEvents({
                config: event.config as Record<string, unknown>,
                homeLineup,
                awayLineup,
                events: ordered,
              });
              const proj = engine.project(reduced.state, homeLineup, awayLineup);
              if (proj.scoreSummary !== m.scoreSummary) {
                errors.push("replay score mismatch " + fid);
              }
              if (proj.periodLabel !== m.periodLabel) {
                errors.push("replay period mismatch " + fid);
              }
              const expectedStats = engine.stats({
                state: reduced.state,
                homeLineup,
                awayLineup,
                tournamentId,
                bracketVersion: m.bracketVersion as number,
              });
              if (expectedStats.length !== stDocs.length) {
                errors.push("stats count mismatch " + fid);
              }
              const actualById = new Map(stDocs.map((d) => [d.id, d.data]));
              for (const es of expectedStats) {
                const act = actualById.get(es.entryId);
                if (!act) {
                  errors.push("missing stat row " + fid + "/" + es.entryId);
                  continue;
                }
                const totals = (act.totals ?? {}) as Record<string, unknown>;
                for (const [k, v] of Object.entries(es.totals)) {
                  if (totals[k] !== v) {
                    errors.push(`stat mismatch ${fid}/${es.entryId}.${k}`);
                  }
                }
              }
            } catch {
              errors.push("replay failed " + fid);
            }
          }
        }
      }
      if (m.status === "finalized" && typeof m.resultRevision === "number" && m.resultRevision > 0) {
        const resDoc = await reader.getDoc(
          `${matchPath}/results/${String(m.resultRevision)}`,
        );
        if (!resDoc) {
          errors.push("missing result revision " + fid + "/" + String(m.resultRevision));
        } else if (
          resDoc.summary !== m.scoreSummary ||
          resDoc.winnerSide !== m.winnerSide
        ) {
          errors.push("stale result revision " + fid + "/" + String(m.resultRevision));
        }
      }
      const next = m.next as { matchId?: string; side?: string } | undefined;
      if (m.status === "finalized" && next?.matchId && next.side) {
        const dest = await reader.getDoc(root + "/matches/" + next.matchId);
        const destResolved = (dest?.resolved ?? {}) as Record<string, Record<string, unknown> | undefined>;
        const sideData = destResolved[next.side];
        if (
          sideData?.sourceMatchId === fid &&
          sideData.sourceResultRevision !== m.resultRevision
        ) {
          errors.push("stale downstream sourceResultRevision " + fid);
        }
      }
      const latestEv = await reader.getDoc(`${matchPath}/events/${padSeq(m.eventSeq)}`);
      if (!latestEv) {
        errors.push("missing latest event doc " + fid);
      }
    }
    if (event.bracketPublished && !p) {
      errors.push("missing public fixture " + fid);
    }
    if (!event.bracketPublished && p) {
      errors.push("leaked public fixture " + fid);
    }
    if (p) {
      if (p.version !== m.version) {
        errors.push("stale public projection " + fid);
      }
      if (p.homeTeamId || p.awayTeamId || p.scorerUid || p.organizerUid) {
        errors.push("private field leaked in public fixture " + fid);
      }
    }
    const next = m.next as { matchId?: string } | undefined;
    if (next?.matchId && !fixtureIds.includes(next.matchId)) {
      errors.push("broken next link " + fid);
    }
  }
  const finals = [...byId.values()].filter((m) => !m.next);
  if (finals.length !== 1) errors.push("invalid final count " + finals.length);
  if (event.competitionStatus === "completed") {
    const fin = finals[0];
    if (
      !fin ||
      fin.status !== "finalized" ||
      fin.winnerName !== event.championName
    ) {
      errors.push("invalid champion state");
    }
  }
  if (event.bracketPublished && listing) {
    if (
      listing.bracketPublished !== true ||
      listing.bracketVersion !== event.bracketVersion
    ) {
      errors.push("stale listing bracket state");
    }
    if (
      event.competitionStatus === "completed" &&
      listing.championName !== event.championName
    ) {
      errors.push("stale listing champion");
    }
  }
  const status =
    errors.length > 0
      ? "issues"
      : inconclusiveMatches.length > 0
        ? "inconclusive"
        : "clean";
  return { status, errors, inconclusiveMatches };
}
