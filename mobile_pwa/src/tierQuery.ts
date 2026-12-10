import {TIERS,type AppState,type Boat,type Filter} from './models';
import {orderedBoats,matchesTier,tierFor} from './tierStore';
import {boatPlatform,matchesPlatform} from './platforms';
import {matchesRegion} from './regions';
import {uniqueFleet} from './fleetList';
import catalog from './data/sunsang24Fleet.json';

const publishedFleet:Boat[]=catalog.boats.map(b=>({
  uid:b.uid,name:b.name,port:b.port,url:b.url,
  region:{sea:b.sea,province:b.province,local:b.local},
}));

function sunsangFleetBoats(boats:Boat[]):Boat[] {
  // Saved entries take priority for matching IDs. The published fleet also includes
  // vessels absent from the user's personal list. Neither tier map is modified.
  return uniqueFleet([...boats.filter(b=>boatPlatform(b)==='sunsang24'),...publishedFleet]);
}

export function fleetQueryState(state:AppState):AppState {
  return {...state,boats:sunsangFleetBoats(state.boats),selectedPlatform:'sunsang24'};
}

/** Query membership comes from explicit tier assignments. Legacy selections stay in backups. */
export function tierQueryState(state:AppState):AppState {
  const known=new Set(state.boats.map(boat=>boat.uid));
  return {...state,selectedUids:[...new Set(TIERS.flatMap(tier=>state.tiers[tier]))].filter(id=>known.has(id))};
}
export function tierQueryBoats(state:AppState,filter:Filter) {
  if(filter==='sunsang-fleet') return eligibleBoats(state,filter,[]);
  return eligibleBoats(state,filter,tierQueryState(state).selectedUids);
}

// The main app uses live tier membership. Legacy saved-query callers can still
// specify their own selections, as before.
export function eligibleBoats(state:AppState,filter:Filter,selection=state.selectedUids):Boat[] {
  if(filter==='sunsang-fleet') return sunsangFleetBoats(state.boats).filter(b=>matchesRegion(b,state.selectedRegion));
  const selected=new Set(selection);
  return orderedBoats(state).filter(b=>selected.has(b.uid) && matchesTier(tierFor(state,b.uid),filter) && matchesPlatform(b,state.selectedPlatform) && matchesRegion(b,state.selectedRegion));
}
