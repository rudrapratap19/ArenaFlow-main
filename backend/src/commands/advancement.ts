import {validateScheduleChange,type ScheduleInterval} from "../domain/competition.ts";
import {type Load} from "../authorization/matchAccess.ts";
import {type RecordData,Failure} from "../local/store.ts";

export async function checkAdvancement(load:Load,root:string,eventPath:string,event:RecordData,dest:RecordData){
 if(dest.scheduledTime==null)return;
 const [manifest,schedule]=await load(eventPath+"/draws/"+dest.bracketVersion,eventPath+"/private/schedule");
 const ids=manifest?.fixtureIds as string[];
 const intervals=schedule?.intervals as ScheduleInterval[];
 const slot=intervals?.find(i=>i.matchId===dest.id);
 if(!slot||!ids?.includes(slot.matchId)||!(dest.scheduledTime instanceof Date)||!(dest.endsAt instanceof Date)||slot.startsAt!==+dest.scheduledTime||slot.endsAt!==+dest.endsAt)throw new Failure(409,"inconsistent");
 const matches=await load(...ids.map(id=>root+"/matches/"+id));
 const matchesById=new Map<string,RecordData>();
 matches.forEach((m,i)=>{if(!m)throw new Failure(409,"inconsistent"); matchesById.set(ids[i],m)});
 validateScheduleChange({...slot,match:dest,matchesById,existingIntervals:intervals,eventStartsAt:event.startsAt instanceof Date?+event.startsAt:0});
}