import { type AppState, type Filter, type DisplayStatus, type Observation, type SpeciesSelection } from './models';
import { eligibleBoats } from './tierQuery';
import { eventStatus } from './availabilityStore';
import { eventSpecies, includedSpecies, matchesIncludedSpecies, matchesSpecies, speciesFilterKey, speciesLabel } from './species';

export interface MonthQuery { month:string; requiredPeople:number; tier:Filter; search:string; matchingOnly:boolean; species?:SpeciesSelection; excludedSpeciesKeys?:string[]; includeSpecies?:boolean; historical?:boolean }
export function validateQuery(query:MonthQuery):void {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(query.month)) throw new Error('조회할 연월을 선택하세요.');
  if (!Number.isInteger(query.requiredPeople) || query.requiredPeople<1 || query.requiredPeople>100) throw new Error('인원은 1~100명으로 입력하세요.');
}
export function queryMonth(state:AppState, query:MonthQuery, now=Date.now()) {
  validateQuery(query);
  const context={...state,month:query.month,requiredPeople:query.matchingOnly?query.requiredPeople:1};
  const boats=eligibleBoats(state,query.tier);
  const ids=new Set(boats.map(b=>b.uid)), order=new Map(boats.map((b,i)=>[b.uid,i]));
  const boatById=new Map(boats.map(b=>[b.uid,b]));
  const search=query.search.trim().toLocaleLowerCase();
  const sourceRaw=state.events.filter(e=>ids.has(e.uid) && e.date.startsWith(query.month+'-'));
  const raw=sourceRaw.filter(e=> {
    const b=boatById.get(e.uid);
    return !search || `${b?.name} ${b?.port} ${e.trip} ${speciesLabel(eventSpecies(e))}`.toLocaleLowerCase().includes(search);
  }).sort((a,b)=>a.date.localeCompare(b.date) || order.get(a.uid)!-order.get(b.uid)! || a.departure.localeCompare(b.departure) || a.trip.localeCompare(b.trip));
  const statuses=new Map<Observation,DisplayStatus>();
  for(const event of raw) {
    const status=eventStatus(event,context,now);
    const historical=query.historical && (status==='AVAILABLE' || status==='FULL' || status==='UNAVAILABLE');
    statuses.set(event,historical?'STALE':status);
  }
  const meetsPeople=(e:Observation) => {
    const status=statuses.get(e);
    if(status==='AVAILABLE') return true;
    // The saved and demo views can still search recorded seat counts.
    return (status==='STALE' || status==='DEMO') && (!e.reservationStatus || e.reservationStatus==='available')
      && e.remaining!==null && e.remaining>=query.requiredPeople;
  };
  const speciesCounts=new Map<string,number>();
  const rawSpeciesCounts=new Map<string,number>();
  const excluded=new Set((query.excludedSpeciesKeys ?? state.excludedSpeciesKeys ?? []).map(speciesFilterKey).filter(key=>key!==null));
  const species=query.species ?? state.selectedSpecies ?? 'all';
  const includeSpecies=query.includeSpecies ?? (query.tier==='sunsang-fleet' && !state.sunsangExactSpecies);
  const includedCounts=new Map<string,number>();
  const all=raw.filter(e=>{
    const key=eventSpecies(e);
    rawSpeciesCounts.set(key,(rawSpeciesCounts.get(key) || 0)+1);
    const visible=!query.matchingOnly || meetsPeople(e);
    if(visible) speciesCounts.set(key,(speciesCounts.get(key) || 0)+1);
    if(excluded.has(key)) return false;
    if(includeSpecies && visible) {
      for(const fish of includedSpecies(key,e.trip)) includedCounts.set(fish,(includedCounts.get(fish) || 0)+1);
    }
    return includeSpecies?matchesIncludedSpecies(key,species,e.trip):matchesSpecies(key,species);
  });
  const matches=all.filter(meetsPeople), events=query.matchingOnly ? matches : all;
  const days=[...new Set(events.map(e=>e.date))];
  const checked=new Set((state.monthChecks || []).filter(c=>c.month===query.month && c.requiredPeople<=query.requiredPeople && ids.has(c.uid)).map(c=>c.uid));
  for (const e of sourceRaw) checked.add(e.uid);
  const failures=state.failures.filter(f=>f.month===query.month && ids.has(f.uid));
  const dates=sourceRaw.flatMap(e=>e.observedAt ? [e.observedAt] : []);
  dates.push(...(state.monthChecks || []).filter(c=>c.month===query.month && ids.has(c.uid)).map(c=>c.observedAt));
  dates.sort((a,b)=>Date.parse(b)-Date.parse(a));
  return {events,all,matches,statuses,days,boats,speciesCounts,rawSpeciesCounts,includedCounts,checkedCount:checked.size,missingBoats:boats.filter(b=>!checked.has(b.uid)),failures,latest:dates[0] || null,
    liveCount:events.filter(e=>statuses.get(e)==='AVAILABLE').length};
}
