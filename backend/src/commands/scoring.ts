import {checkAdvancement} from "./advancement.ts";
import {
  validFixtureId,
  validId,
  type Side,
  type Slot,
  type Sport,
} from "../domain/draw.ts";
import {
  toFixtureSummary,
  toPublicFixture,
  type ResolvedSide,
} from "../domain/competition.ts";
import {
  getScoringEngine,
  hasLiveScoringEngine,
} from "../domain/scoring/index.ts";
import {
  exactKeys,
  isSide,
  nonNegInt,
  padSeq,
  requireScoring as check,
  type FrozenLineup,
  type RosterPlayer,
  type ScoringEvent,
  type TimelineEntry,
} from "../domain/scoring/shared.ts";
import { integer, text } from "../domain/presets.ts";
import {
  Failure,
  base,
  call,
  create,
  encodeFields,
  read,
  type Env,
  type RecordData,
} from "../core/store.ts";
import { canonical, update } from "./shared.ts";

import {
  hasStarted,
  isActiveUser,
  matchAccess,
  requireAction,
  requirePublished,
} from "../authorization/matchAccess.ts";
import { receiptScope } from "../authorization/operationAccess.ts";
import { replayCorrection } from "../domain/scoring/projection.ts";

export function isScoringRoute(method: string, path: string[]): boolean {
  const [collection, id, sub, seq, subAction] = path;
  if (collection !== "matches" || !validFixtureId(id)) return false;
  if (path.length === 3 && method === "GET" && sub === "scoringState") {
    return true;
  }
  if (
    path.length === 3 &&
    method === "POST" &&
    (sub === "correctionPreview" || sub === "lineup" || sub === "events" || sub === "commentary")
  ) {
    return true;
  }
  if (
    path.length === 5 &&
    method === "POST" &&
    sub === "events" &&
    /^[1-9][0-9]{0,5}$/.test(seq) &&
    (subAction === "void" || subAction === "amend")
  ) {
    return true;
  }
  return false;
}

export function isLiveFinalizeOrCorrect(
  sport: Sport,
  method: string,
  path: string[],
): boolean {
  return (
    hasLiveScoringEngine(sport) &&
    method === "POST" &&
    path.length === 3 &&
    path[0] === "matches" &&
    validFixtureId(path[1]) &&
    (path[2] === "finalize" || path[2] === "correct")
  );
}

function buildLineupFromSnapshot(
  sport: Sport,
  side: ResolvedSide,
  snapshot: RecordData | undefined,
): FrozenLineup {
  check(
    snapshot &&
      snapshot.sport === sport &&
      snapshot.schemaVersion === 2 &&
      snapshot.registrationId === side.registrationId &&
      snapshot.rosterVersion === side.rosterVersion &&
      snapshot.rulesVersion === 1 &&
      Array.isArray(snapshot.players) &&
      snapshot.selection &&
      typeof snapshot.selection === "object",
    "inconsistent",
    409,
  );
  const sel = snapshot.selection as RecordData;
  const players = (snapshot.players as RecordData[]).map((p) => ({
    playerId: String(p.playerId),
    displayName: String(p.displayName),
    jerseyNumber: Number(p.jerseyNumber),
    role: String(p.role),
  })) as RosterPlayer[];
  const extras: RecordData | undefined =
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
    teamName: side.teamName,
    players,
    starters: (sel.starters as string[]).slice(),
    bench: Array.isArray(sel.bench) ? (sel.bench as string[]).slice() : [],
    ...(extras ? { extras } : {}),
  };
}

async function loadLineups(
  load: (...paths: string[]) => Promise<(RecordData | undefined)[]>,
  sport: Sport,
  root: string,
  match: RecordData,
): Promise<{
  home: ResolvedSide;
  away: ResolvedSide;
  homeLineup: FrozenLineup;
  awayLineup: FrozenLineup;
}> {
  const resolved = (match.resolved ?? {}) as Record<
    string,
    ResolvedSide | null
  >;
  const home = resolved.home;
  const away = resolved.away;
  check(home && away, "not_ready", 409);
  check(
    validId(home.registrationId) &&
      validId(away.registrationId) &&
      home.registrationId !== away.registrationId &&
      home.teamId !== away.teamId,
    "inconsistent",
    409,
  );
  const [homeSnap, awaySnap, homeEntry, awayEntry] = await load(
    `${root}/registrations/${home.registrationId}/versions/${home.rosterVersion}`,
    `${root}/registrations/${away.registrationId}/versions/${away.rosterVersion}`,
    root + "/registrations/" + home.registrationId,
    root + "/registrations/" + away.registrationId,
  );
  for (const [side, entry] of [
    [home, homeEntry],
    [away, awayEntry],
  ] as const) {
    check(
      entry &&
        entry.locked === true &&
        entry.status === "confirmed" &&
        entry.sport === sport &&
        entry.schemaVersion === 2 &&
        entry.tournamentId === match.tournamentId &&
        entry.teamId === side.teamId &&
        entry.registrationId === side.registrationId &&
        entry.rosterVersion === side.rosterVersion,
      "inconsistent",
      409,
    );
  }
  const savedLineups = (match.lineups ?? null) as Record<
    string,
    { starters: string[]; bench: string[]; extras?: RecordData }
  > | null;
  const homeLineup = buildLineupFromSnapshot(sport, home, homeSnap);
  const awayLineup = buildLineupFromSnapshot(sport, away, awaySnap);
  if (savedLineups?.home) {
    homeLineup.starters = savedLineups.home.starters.slice();
    homeLineup.bench = savedLineups.home.bench.slice();
    if (savedLineups.home.extras) {
      homeLineup.extras = savedLineups.home.extras;
    }
  }
  if (savedLineups?.away) {
    awayLineup.starters = savedLineups.away.starters.slice();
    awayLineup.bench = savedLineups.away.bench.slice();
    if (savedLineups.away.extras) {
      awayLineup.extras = savedLineups.away.extras;
    }
  }
  return { home, away, homeLineup, awayLineup };
}

export function orderEventsForReplay(events: ScoringEvent[]): ScoringEvent[] {
  // Amended replacement actions carry targetSeq pointing to the original slot.
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  const rootSlot = (e: ScoringEvent): number => {
    let cur: ScoringEvent = e;
    const seen = new Set<number>([cur.seq]);
    while (cur.kind === "action" && typeof cur.targetSeq === "number") {
      if (seen.has(cur.targetSeq)) break;
      const parent = bySeq.get(cur.targetSeq);
      if (!parent) return cur.targetSeq;
      seen.add(parent.seq);
      cur = parent;
    }
    return cur.seq;
  };
  return events.slice().sort((a, b) => {
    const ra = rootSlot(a);
    const rb = rootSlot(b);
    return ra !== rb ? ra - rb : a.seq - b.seq;
  });
}

async function loadAllEvents(
  load: (...paths: string[]) => Promise<(RecordData | undefined)[]>,
  matchPath: string,
  eventSeq: number,
  tournamentId: string,
): Promise<ScoringEvent[]> {
  if (eventSeq <= 0) return [];
  const paths: string[] = [];
  for (let i = 1; i <= eventSeq; i++) {
    paths.push(`${matchPath}/events/${padSeq(i)}`);
  }
  const rows: ScoringEvent[] = [];
  for (let offset = 0; offset < paths.length; offset += 100) {
    const docs = await load(...paths.slice(offset, offset + 100));
    for (const d of docs) {
      check(
        d &&
          d.tournamentId === tournamentId &&
          d.seq === rows.length + 1 &&
          d.schemaVersion === 2 &&
          "sports/" + d.sport + "/matches/" + d.matchId === matchPath &&
          (d.kind === "action" || d.kind === "void"),
        "event_history_inconsistent",
        409,
      );
      rows.push(d as ScoringEvent);
    }
  }
  const active=new Set<number>();
  for(const row of rows){
    const target=row.targetSeq;
    if(row.kind==="void"){
      check(target!==null && active.delete(target)&&row.action===null,"event_history_inconsistent",409);
    }else{
      check(row.action && typeof row.action==="object" && !Array.isArray(row.action),"event_history_inconsistent",409);
      if(target!==null){
        const prev=rows[row.seq-2];
        check(prev?.kind==="void" && prev.targetSeq===target && prev.requestKey===row.requestKey,"event_history_inconsistent",409);
      }
      active.add(row.seq);
    }
  }
  return orderEventsForReplay(rows);
}

export async function getScoringState(
  env: Env,
  uid: string,
  sport: Sport,
  matchId: string,
  history?: URLSearchParams,
) {
  const engine = getScoringEngine(sport);
  const root = "sports/" + sport;
  const matchPath = root + "/matches/" + matchId;
  const { transaction } = await call<{ transaction: string }>(
    env,
    "beginTransaction",
    {},
  );
  try {
    const load = (...paths: string[]) => read(env, transaction, paths);
    const [profile, match] = await load("users/" + uid, matchPath);
    check(isActiveUser(profile), "forbidden", 403);
    check(
      match && match.sport === sport && match.schemaVersion === 2,
      "not_found",
      404,
    );
    const tournamentId = match.tournamentId as string;
    check(validId(tournamentId), "inconsistent", 409);
    const [event, grant] = await load(
      `${root}/tournaments/${tournamentId}`,
      `${matchPath}/assignments/${uid}`,
    );
    check(
      event && event.sport === sport && event.schemaVersion === 2,
      "inconsistent",
      409,
    );
    const { isOrganizer: isOrg, isScorer } = matchAccess(
      uid,
      sport,
      matchId,
      profile,
      event,
      match,
      grant,
    );
    check(isOrg || isScorer, "forbidden", 403);
    await requirePublished(load, event, match);
    const eventSeq = typeof match.eventSeq === "number" ? match.eventSeq : 0;
    if(history){
      const resolved=(match.resolved??{}) as Record<string,ResolvedSide|null>;
      check(resolved.home&&resolved.away,"not_ready",409);
      check(
        validId(resolved.home.registrationId)&&
        validId(resolved.away.registrationId)&&
        resolved.home.registrationId!==resolved.away.registrationId&&
        resolved.home.teamId!==resolved.away.teamId,
        "inconsistent",
        409,
      );
      const number=(key:string,fallback:number)=>{
        const raw=history.get(key);
        if(raw===null)return fallback;
        check(/^[1-9][0-9]{0,7}$/.test(raw),"invalid_fields",422);
        return Number(raw);
      };
      const limit=number("limit",20),before=number("beforeSeq",eventSeq+1);
      check(limit<=30 && before<=eventSeq+1,"invalid_fields",422);
      check(number("version",Number(match.version))===match.version,"stale",409);
      const seqs=Array.from({length:Math.min(limit,before-1)},(_,i)=>before-1-i);
      const paths=seqs.map(padSeq);
      const events=paths.length?await load(...paths.map(n=>matchPath+"/events/"+n)):[];
      const rows=paths.length?await load(...paths.map(n=>root+"/publicFixtures/"+matchId+"/timeline/"+n)):[];
      return {version:match.version,eventSeq,status:match.status,isOrganizer:isOrg,isScorer,
        nextBeforeSeq:before>limit+1?before-limit:null,
        rows:seqs.map((seq,i)=>{
          const e=events[i],t=rows[i];
          check(e?.seq===seq&&e.matchId===matchId&&e.sport===sport&&e.tournamentId===tournamentId&&t?.seq===seq&&t.sport===sport&&t.tournamentId===tournamentId,"event_history_inconsistent",409);
          return {seq,kind:e.kind,targetSeq:e.targetSeq,action:e.action,label:t.label,periodLabel:t.periodLabel,voided:t.voided};
        })};
    }
    const { home, away, homeLineup, awayLineup } = await loadLineups(
      load,
      sport,
      root,
      match,
    );
    const config = event.config as RecordData;
    const startSeq = Math.max(1, eventSeq - 19);
    const recentPaths: string[] = [];
    for (let i = startSeq; i <= eventSeq; i++) {
      recentPaths.push(`${matchPath}/events/${padSeq(i)}`);
    }
    const recentDocs = recentPaths.length > 0 ? await load(...recentPaths) : [];
    const revision=Number(match.resultRevision??0);
    const revisions=isOrg&&revision?await load(...Array.from({length:Math.min(20,revision)},(_,i)=>matchPath+"/results/"+(revision-i))):[];
    const next=match.next as {matchId:string}|null;
    const [successor]=isOrg&&next?.matchId?await load(root+"/matches/"+next.matchId):[];
    const state =
      match.scoringState ??
      engine.initState({ config, home: homeLineup, away: awayLineup });
    const projection = engine.project(state, homeLineup, awayLineup);
    return {
      matchId,
      sport,
      tournamentId,
      status: match.status,
      version: match.version,
      eventSeq,
      isScorer,
      isOrganizer: isOrg,
      ...(isOrg?{resultRevision:revision,locked:event.competitionStatus==="completed"||!!successor&&hasStarted(successor),
      revisions:revisions.map(r=>({revision:r?.revision,summary:r?.summary,reason:r?.reason}))}:{}),
      config,
      home: { name: home.teamName, seed: home.seed, ...homeLineup },
      away: { name: away.teamName, seed: away.seed, ...awayLineup },
      scoringState: state,
      projection,
      recentEvents: recentDocs
        .filter((d): d is RecordData => Boolean(d))
        .map(({ seq, kind, targetSeq, action, createdAt }) => ({
          seq,
          kind,
          targetSeq,
          action,
          createdAt,
        })),
    };
  } finally {
    await call(env, "rollback", { transaction }).catch(() => undefined);
  }
}

export async function scoringCommand(
  env: Env,
  uid: string,
  sport: Sport,
  key: string,
  method: string,
  path: string[],
  body: RecordData,
) {
  const engine = getScoringEngine(sport);
  const [, matchId, sub, seqStr, subAction] = path;
  const preview=sub==="correctionPreview";
  const actionName = preview?"correct":
    subAction === "void" || subAction === "amend" ? subAction : sub;
  const command = method + " " + path.join("/");
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(command + "\n" + canonical(body)),
  );
  const fingerprint = Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const root = "sports/" + sport;
  const matchPath = root + "/matches/" + matchId;
  const receiptPath = root + "/operators/" + uid + "/operations/" + key;
  const auditId = crypto.randomUUID();

  return async () => {
    const { transaction } = await call<{ transaction: string }>(
      env,
      "beginTransaction",
      {},
    );
    let committed = false;
    try {
      const load = (...paths: string[]) => read(env, transaction, paths);
      const [profile, match, receipt] = await load(
        "users/" + uid,
        matchPath,
        receiptPath,
      );
      check(isActiveUser(profile), "forbidden", 403);
      check(
        match && match.sport === sport && match.schemaVersion === 2,
        "not_found",
        404,
      );
      const tournamentId = match.tournamentId as string;
      check(validId(tournamentId), "inconsistent", 409);
      const eventPath = `${root}/tournaments/${tournamentId}`;
      const listingPath = `publicEvents/${sport}_${tournamentId}`;
      const summaryPath = `${eventPath}/fixtureSummaries/${matchId}`;
      const publicPath = `${root}/publicFixtures/${matchId}`;
      const [event, grant] = await load(
        eventPath,
        `${matchPath}/assignments/${uid}`,
      );
      check(
        event && event.sport === sport && event.schemaVersion === 2,
        "inconsistent",
        409,
      );
      requireAction(
        actionName,
        matchAccess(uid, sport, matchId, profile, event, match, grant),
      );
      if (receipt && !preview) {
        check(
          receipt.fingerprint === fingerprint && receipt.command === command,
          "key_reused",
          409,
        );
        return receipt.result;
      }

      await requirePublished(load, event, match);
      const now = new Date();
      const published = event.bracketPublished === true;
      const bracketVersion = integer(match.bracketVersion, 1);
      const currentVersion = integer(match.version, 1);
      const nextVersion = currentVersion + 1;
      const eventSeq = typeof match.eventSeq === "number" ? match.eventSeq : 0;
      const writes: object[] = [];
      let destination:RecordData|null=null;
      async function reconcile(rows:TimelineEntry[]){
        for(let i=0;i<rows.length;i+=80){
          const batch=rows.slice(i,i+80);
          const paths=batch.map(r=>publicPath+"/timeline/"+padSeq(r.seq));
          const old=await load(...paths);
          batch.forEach(({label,teamSide,periodLabel,kind},j)=>{
            const row=old[j];
            check(row && row.kind===kind,"event_history_inconsistent",409);
            if(kind==="action"&&(row.label!==label||row.periodLabel!==periodLabel||row.teamSide!==teamSide))
              writes.push(update(paths[j],{label,teamSide,periodLabel}));
          });
        }
      }
      let result: RecordData;

      const { home, away, homeLineup, awayLineup } = await loadLineups(
        load,
        sport,
        root,
        match,
      );
      const config = event.config as RecordData;

      if (actionName === "lineup") {
        const allowed = ["version", "side", "starters", "bench"];
        if (Object.hasOwn(body, "extras")) allowed.push("extras");
        exactKeys(body, allowed, "invalid_fields");
        check(integer(body.version, 1) === currentVersion, "stale", 409);
        check(match.status === "inProgress", "scoring_not_started", 409);
        check(eventSeq === 0, "period_closed", 409);
        check(isSide(body.side), "invalid_fields");
        const target = body.side === "home" ? homeLineup : awayLineup;
        const validated = engine.validateLineup({
          config,
          side: body.side,
          target,
          starters: body.starters as string[],
          bench: body.bench as string[],
          extras: body.extras as RecordData | undefined,
        });
        const updatedLineups = {
          ...((match.lineups ?? {}) as RecordData),
          [body.side]: validated,
        };
        const updatedHome =
          body.side === "home" ? { ...homeLineup, ...validated } : homeLineup;
        const updatedAway =
          body.side === "away" ? { ...awayLineup, ...validated } : awayLineup;
        const nextState = engine.initState({
          config,
          home: updatedHome,
          away: updatedAway,
        });
        const proj = engine.project(nextState, updatedHome, updatedAway);
        const updatedMatch: RecordData = {
          ...match,
          lineups: updatedLineups,
          scoringState: nextState,
          periodLabel: proj.periodLabel,
          score: proj.score,
          scoreSummary: proj.scoreSummary,
          liveMeta: proj.liveMeta,
          scoringReady: proj.readyToFinalize,
          version: nextVersion,
          updatedAt: now,
        };
        writes.push(
          update(matchPath, {
            lineups: updatedLineups,
            scoringState: nextState,
            periodLabel: proj.periodLabel,
            score: proj.score,
            scoreSummary: proj.scoreSummary,
            liveMeta: proj.liveMeta,
            scoringReady: proj.readyToFinalize,
            version: nextVersion,
            updatedAt: now,
          }),
          update(summaryPath, toFixtureSummary(updatedMatch)),
        );
        if (published) {
          writes.push(update(publicPath, toPublicFixture(updatedMatch)));
        }
        result = {
          id: matchId,
          version: nextVersion,
          eventSeq,
          projection: proj,
        };
      } else if (actionName === "events") {
        exactKeys(body, ["version", "action"], "invalid_fields");
        check(integer(body.version, 1) === currentVersion, "stale", 409);
        check(match.status === "inProgress", "scoring_not_started", 409);
        const currentState =
          match.scoringState ??
          engine.initState({ config, home: homeLineup, away: awayLineup });
        const applied = engine.applyAction({
          state: currentState,
          config,
          homeLineup,
          awayLineup,
          action: body.action,
        });
        const nextSeq = eventSeq + 1;
        const proj = engine.project(applied.next, homeLineup, awayLineup);
        const eventDoc: ScoringEvent = {
          seq: nextSeq,
          kind: "action",
          targetSeq: null,
          action: body.action as RecordData,
          actorUid: uid,
          reason: null,
          requestKey: key,
          sport,
          matchId,
          tournamentId,
          createdAt: now,
          schemaVersion: 2,
        };
        const timelineDoc: TimelineEntry = {
          seq: nextSeq,
          kind: "action",
          targetSeq: null,
          label: applied.label,
          teamSide: applied.teamSide,
          periodLabel: proj.periodLabel,
          voided: false,
          commentary: null,
          createdAt: now,
          sport,
          tournamentId,
          bracketVersion,
          schemaVersion: 2,
        };
        // O1: Incremental dirtyStats — compare in memory (zero extra Firestore reads).
        const prevStats = engine.stats({
          state: currentState,
          homeLineup,
          awayLineup,
          tournamentId,
          bracketVersion,
        });
        const prevByKey = new Map(
          prevStats.map((st) => [st.entryId, canonical(st.totals)]),
        );
        const stats = engine.stats({
          state: applied.next,
          homeLineup,
          awayLineup,
          tournamentId,
          bracketVersion,
        });
        const dirtyStats = stats.filter(
          (st) => prevByKey.get(st.entryId) !== canonical(st.totals),
        );
        const updatedMatch: RecordData = {
          ...match,
          eventSeq: nextSeq,
          scoringState: applied.next,
          periodLabel: proj.periodLabel,
          score: proj.score,
          scoreSummary: proj.scoreSummary,
          liveMeta: proj.liveMeta,
          scoringReady: proj.readyToFinalize,
          version: nextVersion,
          updatedAt: now,
        };
        writes.push(
          create(`${matchPath}/events/${padSeq(nextSeq)}`, eventDoc),
          update(matchPath, {
            eventSeq: nextSeq,
            scoringState: applied.next,
            periodLabel: proj.periodLabel,
            score: proj.score,
            scoreSummary: proj.scoreSummary,
            liveMeta: proj.liveMeta,
            scoringReady: proj.readyToFinalize,
            version: nextVersion,
            updatedAt: now,
          }),
          update(summaryPath, toFixtureSummary(updatedMatch)),
        );
        if (published) {
          writes.push(
            update(publicPath, toPublicFixture(updatedMatch)),
            create(`${publicPath}/timeline/${padSeq(nextSeq)}`, timelineDoc),
            ...dirtyStats.map((st) => ({
              update: {
                name: `${base}/${publicPath}/stats/${st.entryId}`,
                fields: encodeFields(st),
              },
            })),
          );
        }
        result = {
          id: matchId,
          seq: nextSeq,
          version: nextVersion,
          eventSeq: nextSeq,
          label: applied.label,
          projection: proj,
        };
      } else if (actionName === "void") {
        exactKeys(body, ["version", "reason"], "invalid_fields");
        check(integer(body.version, 1) === currentVersion, "stale", 409);
        check(match.status === "inProgress", "scoring_not_started", 409);
        const targetSeq = Number(seqStr);
        check(targetSeq >= 1 && targetSeq <= eventSeq, "not_found", 404);
        const reason = text(body.reason, 200);
        const allEvents = await loadAllEvents(
          load,
          matchPath,
          eventSeq,
          tournamentId,
        );
        const targetDoc = allEvents.find((e) => e.seq === targetSeq);
        check(
          targetDoc && targetDoc.kind === "action",
          "invalid_correction",
          409,
        );
        const alreadyVoided = allEvents.some(
          (e) => e.kind === "void" && e.targetSeq === targetSeq,
        );
        check(!alreadyVoided, "invalid_correction", 409);
        const nextSeq = eventSeq + 1;
        const voidDoc: ScoringEvent = {
          seq: nextSeq,
          kind: "void",
          targetSeq,
          action: null,
          actorUid: uid,
          reason,
          requestKey: key,
          sport,
          matchId,
          tournamentId,
          createdAt: now,
          schemaVersion: 2,
        };
        let reduced;
        try {
          reduced=replayCorrection(engine,config,homeLineup,awayLineup,[...allEvents,voidDoc],eventSeq,bracketVersion);
          await reconcile(reduced.prior);
        } catch {
          throw new Failure(409, "invalid_correction");
        }
        const proj = engine.project(reduced.state, homeLineup, awayLineup);
        const stats = engine.stats({
          state: reduced.state,
          homeLineup,
          awayLineup,
          tournamentId,
          bracketVersion,
        });
        const timelineDoc: TimelineEntry = {
          seq: nextSeq,
          kind: "void",
          targetSeq,
          label: `Undid event #${targetSeq}`,
          teamSide: null,
          periodLabel: proj.periodLabel,
          voided: false,
          commentary: null,
          createdAt: now,
          sport,
          tournamentId,
          bracketVersion,
          schemaVersion: 2,
        };
        const updatedMatch: RecordData = {
          ...match,
          eventSeq: nextSeq,
          scoringState: reduced.state,
          periodLabel: proj.periodLabel,
          score: proj.score,
          scoreSummary: proj.scoreSummary,
          liveMeta: proj.liveMeta,
          scoringReady: proj.readyToFinalize,
          version: nextVersion,
          updatedAt: now,
        };
        writes.push(
          create(`${matchPath}/events/${padSeq(nextSeq)}`, voidDoc),
          update(matchPath, {
            eventSeq: nextSeq,
            scoringState: reduced.state,
            periodLabel: proj.periodLabel,
            score: proj.score,
            scoreSummary: proj.scoreSummary,
            liveMeta: proj.liveMeta,
            scoringReady: proj.readyToFinalize,
            version: nextVersion,
            updatedAt: now,
          }),
          update(summaryPath, toFixtureSummary(updatedMatch)),
        );
        if (published) {
          writes.push(
            update(publicPath, toPublicFixture(updatedMatch)),
            update(`${publicPath}/timeline/${padSeq(targetSeq)}`, {
              voided: true, commentary:null,
            }),
            create(`${publicPath}/timeline/${padSeq(nextSeq)}`, timelineDoc),
            ...stats.map((st) => ({
              update: {
                name: `${base}/${publicPath}/stats/${st.entryId}`,
                fields: encodeFields(st),
              },
            })),
          );
          const activeIds = new Set(stats.map((s) => s.entryId));
          for (const [side, lineup] of [
            ["home", homeLineup] as const,
            ["away", awayLineup] as const,
          ]) {
            for (const p of lineup.players) {
              const entryId = `${side}_${p.jerseyNumber}`;
              if (!activeIds.has(entryId)) {
                writes.push({
                  delete: `${base}/${publicPath}/stats/${entryId}`,
                });
              }
            }
          }
        }
        result = {
          id: matchId,
          seq: nextSeq,
          voidedSeq: targetSeq,
          version: nextVersion,
          eventSeq: nextSeq,
          projection: proj,
        };
      } else if (actionName === "amend") {
        // D6: Atomic in-place event amendment (void targetSeq + append replacement).
        exactKeys(body, ["version", "reason", "action"], "invalid_fields");
        check(integer(body.version, 1) === currentVersion, "stale", 409);
        check(match.status === "inProgress", "scoring_not_started", 409);
        const targetSeq = Number(seqStr);
        check(targetSeq >= 1 && targetSeq <= eventSeq, "not_found", 404);
        const reason = text(body.reason, 200);
        const allEvents = await loadAllEvents(
          load,
          matchPath,
          eventSeq,
          tournamentId,
        );
        const targetDoc = allEvents.find((e) => e.seq === targetSeq);
        check(
          targetDoc && targetDoc.kind === "action",
          "invalid_correction",
          409,
        );
        const alreadyVoided = allEvents.some(
          (e) => e.kind === "void" && e.targetSeq === targetSeq,
        );
        check(!alreadyVoided, "invalid_correction", 409);
        const voidSeq = eventSeq + 1;
        const replaceSeq = eventSeq + 2;
        const voidDoc: ScoringEvent = {
          seq: voidSeq,
          kind: "void",
          targetSeq,
          action: null,
          actorUid: uid,
          reason,
          requestKey: key,
          sport,
          matchId,
          tournamentId,
          createdAt: now,
          schemaVersion: 2,
        };
        const replaceDoc: ScoringEvent = {
          seq: replaceSeq,
          kind: "action",
          targetSeq,
          action: body.action as RecordData,
          actorUid: uid,
          reason,
          requestKey: key,
          sport,
          matchId,
          tournamentId,
          createdAt: now,
          schemaVersion: 2,
        };
        const replayed = orderEventsForReplay([
          ...allEvents,
          voidDoc,
          replaceDoc,
        ]);
        let reduced;
        try {
          reduced = replayCorrection(
            engine,
            config,
            homeLineup,
            awayLineup,
            replayed,
            eventSeq,
            bracketVersion,
          );
        } catch {
          throw new Failure(409, "invalid_correction");
        }
        await reconcile(reduced.prior);
        const replacement = reduced.timeline.find(
          (row) => row.seq === replaceSeq,
        );
        check(replacement, "invalid_correction", 409);
        const replaceLabel = replacement.label;
        const proj = engine.project(reduced.state, homeLineup, awayLineup);
        const stats = engine.stats({
          state: reduced.state,
          homeLineup,
          awayLineup,
          tournamentId,
          bracketVersion,
        });
        const updatedMatch: RecordData = {
          ...match,
          eventSeq: replaceSeq,
          scoringState: reduced.state,
          periodLabel: proj.periodLabel,
          score: proj.score,
          scoreSummary: proj.scoreSummary,
          liveMeta: proj.liveMeta,
          scoringReady: proj.readyToFinalize,
          version: nextVersion,
          updatedAt: now,
        };
        writes.push(
          create(`${matchPath}/events/${padSeq(voidSeq)}`, voidDoc),
          create(`${matchPath}/events/${padSeq(replaceSeq)}`, replaceDoc),
          update(matchPath, {
            eventSeq: replaceSeq,
            scoringState: reduced.state,
            periodLabel: proj.periodLabel,
            score: proj.score,
            scoreSummary: proj.scoreSummary,
            liveMeta: proj.liveMeta,
            scoringReady: proj.readyToFinalize,
            version: nextVersion,
            updatedAt: now,
          }),
          update(summaryPath, toFixtureSummary(updatedMatch)),
        );
        if (published) {
          writes.push(
            update(publicPath, toPublicFixture(updatedMatch)),
            update(`${publicPath}/timeline/${padSeq(targetSeq)}`, {
              voided: true, commentary:null,
            }),
            ...reduced.timeline.map((row) =>
              create(
                publicPath + "/timeline/" + padSeq(row.seq),
                row.seq === replaceSeq ? { ...row, label: replaceLabel } : row,
              ),
            ),
            ...stats.map((st) => ({
              update: {
                name: `${base}/${publicPath}/stats/${st.entryId}`,
                fields: encodeFields(st),
              },
            })),
          );
          const activeIds = new Set(stats.map((st) => st.entryId));
          for (const [side, lineup] of [
            ["home", homeLineup] as const,
            ["away", awayLineup] as const,
          ]) {
            for (const p of lineup.players) {
              const entryId = `${side}_${p.jerseyNumber}`;
              if (!activeIds.has(entryId)) {
                writes.push({
                  delete: `${base}/${publicPath}/stats/${entryId}`,
                });
              }
            }
          }
        }
        result = {
          id: matchId,
          seq: replaceSeq,
          amendedSeq: targetSeq,
          version: nextVersion,
          eventSeq: replaceSeq,
          label: replaceLabel,
          projection: proj,
        };
      } else if (actionName === "commentary") {
        exactKeys(
          body,
          ["version", "eventSeq", "message"],
          "commentary_invalid",
        );
        check(integer(body.version, 1) === currentVersion, "stale", 409);
        const refSeq = nonNegInt(body.eventSeq, "commentary_invalid");
        check(refSeq >= 1 && refSeq <= eventSeq, "not_found", 404);
        check(match.status === "inProgress", "scoring_not_started", 409);
        const [timeline] = await load(
          publicPath + "/timeline/" + padSeq(refSeq),
        );
        check(
          timeline?.kind === "action" &&
            timeline.voided === false &&
            timeline.seq === refSeq &&
            timeline.sport === sport &&
            timeline.tournamentId === tournamentId &&
            timeline.bracketVersion === bracketVersion,
          "commentary_invalid",
          409,
        );
        const message = text(body.message, 240);
        writes.push(
          update(summaryPath, { version: nextVersion }),
          update(publicPath, { version: nextVersion }),
        );
        writes.push(
          {
            update: {
              name: `${base}/${matchPath}/commentary/${padSeq(refSeq)}`,
              fields: encodeFields({
                eventSeq: refSeq,
                authorUid: uid,
                message,
                createdAt: now,
              }),
            },
          },
          update(matchPath, { version: nextVersion, updatedAt: now }),
        );
        if (published) {
          writes.push(
            update(`${publicPath}/timeline/${padSeq(refSeq)}`, {
              commentary: message,
            }),
          );
        }
        result = {
          id: matchId,
          version: nextVersion,
          eventSeq,
          commentarySeq: refSeq,
        };
      } else {
        const isCorrect = actionName === "correct";
        let reason: string | null = null;
        const allEvents = await loadAllEvents(
          load,
          matchPath,
          eventSeq,
          tournamentId,
        );
        let nextSeq = eventSeq;
        if (isCorrect) {
          exactKeys(
            body,
            ["version", "resultRevision", "reason", "correction",...(Object.hasOwn(body,"confirmation")?["confirmation"]:[])],
            "invalid_fields",
          );
          check(event.competitionStatus !== "completed", "transition", 409);
          check(match.status === "finalized", "transition", 409);
          check(
            integer(body.version, 1) === currentVersion &&
              integer(body.resultRevision, 1) === match.resultRevision,
            "stale",
            409,
          );
          reason = text(body.reason, 300);
          exactKeys(
            body.correction,
            ["voidSeqs", "appendActions",...(body.correction && typeof body.correction==="object" && Object.hasOwn(body.correction,"replacements")?["replacements"]:[])],
            "invalid_fields",
          );
          const replacements=Object.hasOwn(body.correction,"replacements")?body.correction.replacements:[];
          check(Array.isArray(replacements)&&Array.isArray(body.correction.voidSeqs),"invalid_fields",422);
          const changes=new Map<number,RecordData>();
          for(const r of replacements){
            exactKeys(r,["targetSeq","action"],"invalid_fields");
            check(r.action&&typeof r.action==="object"&&!Array.isArray(r.action),"invalid_fields",422);
            const n=integer(r.targetSeq,1);
            check(!changes.has(n),"invalid_correction",409);
            changes.set(n,r.action as RecordData);
          }
          const voidSeqs=[...body.correction.voidSeqs,...changes.keys()];
          const appendActions = (body.correction as RecordData).appendActions;
          check(
            Array.isArray(voidSeqs) && Array.isArray(appendActions),
            "invalid_fields",
          );
          check(
            voidSeqs.length + appendActions.length > 0 &&
              voidSeqs.length + changes.size + appendActions.length <= 100 &&
              new Set(voidSeqs).size === voidSeqs.length,
            "invalid_correction",
            409,
          );
          const priorVoids = new Set(
            allEvents.filter((e) => e.kind === "void").map((e) => e.targetSeq),
          );
          for (const target of voidSeqs) {
            const tSeq = nonNegInt(target, "invalid_correction");
            const existing = allEvents.find((e) => e.seq === tSeq);
            check(
              existing && existing.kind === "action" && !priorVoids.has(tSeq),
              "invalid_correction",
              409,
            );
            nextSeq++;
            const vDoc: ScoringEvent = {
              seq: nextSeq,
              kind: "void",
              targetSeq: tSeq,
              action: null,
              actorUid: uid,
              reason,
              requestKey: key,
              sport,
              matchId,
              tournamentId,
              createdAt: now,
              schemaVersion: 2,
            };
            allEvents.push(vDoc);
            writes.push(create(`${matchPath}/events/${padSeq(nextSeq)}`, vDoc));
            if(changes.has(tSeq)){
              const replacement:ScoringEvent={...vDoc,kind:"action",action:changes.get(tSeq)!,seq:++nextSeq};
              allEvents.push(replacement);
              writes.push(create(matchPath+"/events/"+padSeq(nextSeq),replacement));
            }
            if (published) {
              writes.push(
                update(`${publicPath}/timeline/${padSeq(tSeq)}`, {
                  voided: true, commentary:null,
                }),
              );
            }
          }
          for (const act of appendActions) {
            nextSeq++;
            const aDoc: ScoringEvent = {
              seq: nextSeq,
              kind: "action",
              targetSeq: null,
              action: act as RecordData,
              actorUid: uid,
              reason,
              requestKey: key,
              sport,
              matchId,
              tournamentId,
              createdAt: now,
              schemaVersion: 2,
            };
            allEvents.push(aDoc);
            writes.push(create(`${matchPath}/events/${padSeq(nextSeq)}`, aDoc));
          }
        } else {
          exactKeys(body, ["version"], "invalid_fields");
          check(integer(body.version, 1) === currentVersion, "stale", 409);
          check(match.status === "inProgress", "transition", 409);
        }

        let reduced;
        try {
          if (isCorrect) {
            const replay = replayCorrection(
              engine,
              config,
              homeLineup,
              awayLineup,
              orderEventsForReplay(allEvents),
              eventSeq,
              bracketVersion,
            );
            await reconcile(replay.prior);
            for (const row of replay.timeline)
              writes.push(
                create(publicPath + "/timeline/" + padSeq(row.seq), row),
              );
            reduced = replay;
          } else
            reduced = engine.reduceEvents({
              config,
              homeLineup,
              awayLineup,
              events: allEvents,
            });
        } catch {
          throw new Failure(409, "invalid_correction");
        }
        const terminal = engine.validateTerminal(reduced.state);
        const proj = engine.project(reduced.state, homeLineup, awayLineup);
        const stats = engine.stats({
          state: reduced.state,
          homeLineup,
          awayLineup,
          tournamentId,
          bracketVersion,
        });
        const winner = terminal.winnerSide === "home" ? home : away;
        const loser = terminal.loserSide === "home" ? home : away;
        const prevRev = integer(match.resultRevision ?? 0, 0);
        const nextResultRev = prevRev + 1;
        const updatedMatch: RecordData = {
          ...match,
          status: "finalized",
          eventSeq: nextSeq,
          scoringState: reduced.state,
          periodLabel: proj.periodLabel,
          score: terminal.score,
          scoreSummary: terminal.summary,
          liveMeta: proj.liveMeta,
          scoringReady: true,
          outcome: terminal.outcome,
          winnerSide: terminal.winnerSide,
          winnerName: winner.teamName,
          loserSide: terminal.loserSide,
          loserName: loser.teamName,
          resultRevision: nextResultRev,
          version: nextVersion,
          finalizedAt: match.finalizedAt ?? now,
          updatedAt: now,
        };
        writes.push(
          create(`${matchPath}/results/${nextResultRev}`, {
            revision: nextResultRev,
            supersedes: isCorrect ? prevRev : null,
            reason,
            actorUid: uid,
            sport,
            matchId,
            winnerSide: terminal.winnerSide,
            winnerTeamId: winner.teamId,
            score: terminal.score,
            summary: terminal.summary,
            outcome: terminal.outcome,
            sourceEventSeq: nextSeq,
            inputVersion: currentVersion,
            engineVersion: engine.engineVersion,
            simulated: false,
            createdAt: now,
          }),
          update(matchPath, {
            status: "finalized",
            eventSeq: nextSeq,
            scoringState: reduced.state,
            periodLabel: proj.periodLabel,
            score: terminal.score,
            scoreSummary: terminal.summary,
            liveMeta: proj.liveMeta,
            scoringReady: true,
            outcome: terminal.outcome,
            winnerSide: terminal.winnerSide,
            winnerName: winner.teamName,
            loserSide: terminal.loserSide,
            loserName: loser.teamName,
            resultRevision: nextResultRev,
            version: nextVersion,
            finalizedAt: updatedMatch.finalizedAt,
            updatedAt: now,
          }),
          update(summaryPath, toFixtureSummary(updatedMatch)),
        );
        if (published) {
          writes.push(
            update(publicPath, toPublicFixture(updatedMatch)),
            ...stats.map((st) => ({
              update: {
                name: `${base}/${publicPath}/stats/${st.entryId}`,
                fields: encodeFields(st),
              },
            })),
          );
          // Mirror void cleanup so corrections that zero out a player remove stale stats rows.
          const activeIds = new Set(stats.map((st) => st.entryId));
          for (const [side, lineup] of [
            ["home", homeLineup] as const,
            ["away", awayLineup] as const,
          ]) {
            for (const p of lineup.players) {
              const entryId = `${side}_${p.jerseyNumber}`;
              if (!activeIds.has(entryId)) {
                writes.push({
                  delete: `${base}/${publicPath}/stats/${entryId}`,
                });
              }
            }
          }
        }

        const next = match.next as { matchId: string; side: Side } | null;
        let championName: string | null = null;
        let runnerUpName: string | null = null;
        let competitionStatus = event.competitionStatus as string;
        if (next) {
          const destPath = `${root}/matches/${next.matchId}`;
          const [dest] = await load(destPath);
          check(
            dest &&
              dest.sport === sport &&
              dest.tournamentId === tournamentId &&
              dest.bracketVersion === bracketVersion,
            "inconsistent",
            409,
          );
          await requirePublished(load, event, dest);
          const sourceSlot = dest[next.side] as Slot;
          check(
            sourceSlot.kind === "winner" && sourceSlot.matchId === matchId,
            "inconsistent",
            409,
          );
          const destResolved = {
            ...((dest.resolved ?? {}) as Record<string, ResolvedSide | null>),
          };
          const existingSide = destResolved[next.side];
          if (isCorrect) {
            check(
              !hasStarted(dest) &&
                (dest.status === "waiting" || dest.status === "ready"),
              "downstream_started",
              409,
            );
            check(
              existingSide?.sourceMatchId === matchId &&
                existingSide.sourceResultRevision === prevRev,
              "stale",
              409,
            );
          } else {
            check(
              existingSide === null || existingSide === undefined,
              "inconsistent",
              409,
            );
          }
          destResolved[next.side] = {
            kind: "winner",
            seed: winner.seed,
            teamId: winner.teamId,
            teamName: winner.teamName,
            registrationId: winner.registrationId,
            rosterVersion: winner.rosterVersion,
            sourceMatchId: matchId,
            sourceResultRevision: nextResultRev,
          };
          const destStatus =
            destResolved.home && destResolved.away ? "ready" : "waiting";
          const destVersion = integer(dest.version, 1) + 1;
          const updatedDest: RecordData = {
            ...dest,
            resolved: destResolved,
            status: destStatus,
            version: destVersion,
            updatedAt: now,
          };
          await checkAdvancement(load,root,eventPath,event!,updatedDest);
          destination={id:next.matchId,side:next.side,version:dest.version};
          writes.push(
            {
              update: {
                name: `${base}/${destPath}`,
                fields: encodeFields({
                  resolved: destResolved,
                  status: destStatus,
                  version: destVersion,
                  updatedAt: now,
                }),
              },
              updateMask: {
                fieldPaths: [
                  `resolved.${next.side}`,
                  "status",
                  "version",
                  "updatedAt",
                ],
              },
              currentDocument: { exists: true },
            },
            update(
              `${eventPath}/fixtureSummaries/${next.matchId}`,
              toFixtureSummary(updatedDest),
            ),
          );
          if (published) {
            writes.push(
              update(
                `${root}/publicFixtures/${next.matchId}`,
                toPublicFixture(updatedDest),
              ),
            );
          }
        } else {
          const [manifest] = await load(`${eventPath}/draws/${bracketVersion}`);
          const fixtureIds = (manifest?.fixtureIds ?? []) as string[];
          const otherIds = fixtureIds.filter((fid) => fid !== matchId);
          if (otherIds.length > 0) {
            const others = await load(
              ...otherIds.map((fid) => `${root}/matches/${fid}`),
            );
            check(
              others.every((m) => m?.status === "finalized"),
              "inconsistent",
              409,
            );
          }
          championName = winner.teamName;
          runnerUpName = loser.teamName;
          competitionStatus = "completed";
          writes.push(
            update(eventPath, {
              competitionStatus: "completed",
              championName,
              runnerUpName,
              completedAt: now,
              updatedAt: now,
            }),
          );
          if (published) {
            writes.push(
              update(listingPath, {
                competitionStatus: "completed",
                championName,
                runnerUpName,
                completedAt: now,
                updatedAt: now,
              }),
            );
          }
        }
        if(isCorrect){
          check(writes.length<=498,"correction_too_large",409);
          const {confirmation,...proposal}=body;
          const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(canonical({proposal,destination,matchId,sport,uid})));
          const token=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
          if(preview)return {confirmation:token,previous:match.scoreSummary,previousWinner:match.winnerName,summary:terminal.summary,winnerName:winner.teamName,destination,stats};
          check(confirmation===token,"stale_preview",409);
        }
        result = {
          id: matchId,
          version: nextVersion,
          resultRevision: nextResultRev,
          status: "finalized",
          winnerSide: terminal.winnerSide,
          winnerName: winner.teamName,
          outcome: terminal.outcome,
          competitionStatus,
          simulated: false,
          ...(championName ? { championName, runnerUpName } : {}),
        };
      }

      writes.push(
        create(receiptPath, {
          ...receiptScope(uid, sport, "match", matchId, tournamentId),
          command,
          fingerprint,
          result,
          createdAt: now,
        }),
        create("auditLogs/" + auditId, {
          uid,
          sport,
          target: matchPath,
          command,
          key,
          version: nextVersion,
          previousVersion: currentVersion,
          createdAt: now,
        }),
      );
      check(writes.length<=500,"correction_too_large",409);
      await call(env, "commit", { transaction, writes });
      committed = true;
      return result;
    } finally {
      if (!committed)
        await call(env, "rollback", { transaction }).catch(() => undefined);
    }
  };
}
