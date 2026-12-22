import type { ScoringEngine } from "./index.ts";
import {
  requireScoring as check,
  type FrozenLineup,
  type ScoringEvent,
  type TimelineEntry,
} from "./shared.ts";
import type { RecordData } from "../../local/store.ts";

// Rebuild the corrected state in play order. Publish only the new rows, never
// the private event payload, audit reason, request key or actor identity.
export function replayCorrection(
  engine: ScoringEngine,
  config: RecordData,
  homeLineup: FrozenLineup,
  awayLineup: FrozenLineup,
  events: ScoringEvent[],
  priorSeq: number,
  bracketVersion: number,
) {
  const voided = new Set<number>();
  for (const e of events)
    if (e.kind === "void") {
      check(
        e.targetSeq !== null && !voided.has(e.targetSeq),
        "invalid_correction",
        409,
      );
      voided.add(e.targetSeq);
    }
  let state = engine.initState({ config, home: homeLineup, away: awayLineup });
  const timeline: TimelineEntry[] = [];
 const prior: TimelineEntry[]=[];
  for (const e of events) {
    if (voided.has(e.seq)) continue;
    const step =
      e.kind === "action"
        ? engine.applyAction({
            state,
            config,
            homeLineup,
            awayLineup,
            action: e.action,
          })
        : null;
    if (step) state = step.next;

    const { seq, kind, targetSeq, sport, tournamentId, createdAt } = e;
    (e.seq<=priorSeq ? prior:timeline).push({
      seq,
      kind,
      targetSeq,
      sport,
      tournamentId,
      createdAt,
      bracketVersion,
      schemaVersion: 2,
      label: step ? (targetSeq == null ? step.label : "Amended #"+targetSeq+": "+step.label) : "Undid event #" + targetSeq,
      teamSide: step?.teamSide ?? null,
      periodLabel: engine.project(state, homeLineup, awayLineup).periodLabel,
      voided: false,
      commentary: null,
    });
  }
  return { state, voided, timeline, prior };
}
