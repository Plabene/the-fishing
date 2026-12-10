import type {AppState,Boat,Failure,Filter} from './models';
import type {LiveRow} from './liveQuery';
import type {QueryOutcome,QueryIssue} from './filterPanels';
import type {queryMonth} from './monthlyQuery';
import {regionSummary,readRegionFilter,regionValues,REGION_FIELDS} from './regions';
import {tierFilterLabel,readTierFilter,matchesTier} from './tierStore';
import {PLATFORM_LABELS,boatPlatform} from './platforms';
import {TIERS} from './models';
import {tierQueryBoats} from './tierQuery';
import {canFocus} from './uiFocus';
import {FRESH_MS} from './availabilityStore';
import {uniqueFleet} from './fleetList';

export interface QuerySession {
  month:string;
  scope:string;
  outcome:QueryOutcome;
  issue?:QueryIssue;
  message?:string;
  counts?:ReturnType<typeof requestCounts>;
}
const LABELS:Record<QueryOutcome,string>={loading:'조회 중',success:'완료',empty:'완료',partial:'일부 완료',unavailable:'원본 미확인',error:'실패',cancelled:'취소'};
/** Request identity only: presentation search/species and legacy selection never affect it. */
export function queryScopeFingerprint(state:AppState,tier:Filter=readTierFilter(state.selectedTiers)):string {
  const region=readRegionFilter(state.selectedRegion);
  return JSON.stringify([state.month,state.requiredPeople,tier==='sunsang-fleet'?'sunsang24':state.selectedPlatform || 'all',
    REGION_FIELDS.map(key=>regionValues(region[key]).sort()),tier==='sunsang-fleet'?tier:TIERS.filter(t=>matchesTier(t,tier)),
    [...new Set(tierQueryBoats(state,tier).map(boat=>JSON.stringify([boatPlatform(boat),boat.uid])))].sort()]);
}
export function beginQuerySession(state:AppState,tier:Filter,outcome:QueryOutcome='loading'):QuerySession {
  return {month:state.month,scope:queryScopeFingerprint(state,tier),outcome,counts:requestCounts(tierQueryBoats(state,tier),[])};
}
export function queryScopeChanged(state:AppState,tier:Filter,session:QuerySession|null):boolean {
  return !!session && session.scope!==queryScopeFingerprint(state,tier);
}
export function requestCounts(boats:Boat[],rows:LiveRow[]) {
  const ids=new Set(uniqueFleet(boats).map(b=>b.uid)),responses=new Map(rows.filter(r=>ids.has(r.boat.uid)).map(r=>[r.boat.uid,r.result.status]));
  let success=0,failed=0,unlinked=0,unverified=0,restricted=0;
  for(const status of responses.values()) {
    if(status==='ALLOWED_READABLE') success++;
    else if(status==='UNSUPPORTED_SOURCE') unlinked++;
    else if(status==='UNVERIFIED') unverified++;
    else if(['ACCESS_RESTRICTED','AUTH_OR_COOKIE_BLOCKED','PERMISSION_DENIED'].includes(status)) restricted++;
    else failed++;
  }
  return {total:ids.size,success,failed,unlinked,unverified,restricted,unqueried:ids.size-responses.size};
}
export function countIssues(counts:ReturnType<typeof requestCounts>,split:boolean):string {
  if(!split) return `실패/미지원 ${counts.failed+counts.unlinked+counts.unverified+counts.restricted}척`;
  return `조회 실패 ${counts.failed}척 · 미연동 ${counts.unlinked}척 · 일정 미확인 ${counts.unverified}척 · 접근 제한 ${counts.restricted}척`;
}
/** An unreadable source has no booking result and may have no request failure. */
export function isRequestFailure(failure:Failure):boolean {
  return failure.status!=='BLOCKED' && !['unsupported_source','unverified','permission_denied','access_restricted','auth_or_cookie_blocked'].includes(failure.code);
}
function setText(node:HTMLElement,value:string) {if(node.textContent!==value) node.textContent=value;}

/** Presentation only: request counts are separate from the current scope and cached history. */
export function renderQueryFeedback(root:HTMLElement,state:AppState,result:ReturnType<typeof queryMonth>,tier:Filter,session:QuerySession|null,boats:Boat[],rows:LiveRow[],mode:'live'|'saved'|'demo',search='') {
  const get=(id:string)=>root.querySelector<HTMLElement>('#'+id)!;
  const changed=queryScopeChanged(state,tier,session),current=changed?null:session;
  const noTargets=!result.boats.length,history=mode!=='live';
  const issue=current?.issue==='scope' && !noTargets ? undefined:current?.issue;
  const outcome=current?.issue==='scope' && !noTargets ? undefined:current?.outcome;
  const counts=session?.outcome==='loading'?requestCounts(boats,rows):session?.counts ?? requestCounts(boats,rows);
  const scope=tier==='sunsang-fleet'?tierFilterLabel(tier):`${tierFilterLabel(tier)} · ${PLATFORM_LABELS[state.selectedPlatform || 'all']}`;
  setText(get('query-result-scope'),`${regionSummary(state.selectedRegion)} · ${scope} · ${state.requiredPeople}명 · 현재 대상 ${result.boats.length}척`);
  const label=mode==='demo'?'예시 자료':mode==='saved'?'이전 자료 열람':changed?'조건 변경 · 새 조회 필요':noTargets?'조회 대상 없음':outcome?LABELS[outcome]:'조회 전';
  get('query-feedback').dataset.outcome=history?mode:changed?'changed':noTargets?'empty':outcome || 'idle';
  const requested=!!current && !['scope','invalid'].includes(issue || '') && !history;
  const preflight=session?.issue && ['scope','invalid','offline','api'].includes(session.issue);
  const issues=countIssues(counts,tier==='sunsang-fleet');
  const countText=history?'저장 자료의 선박 수는 이번 실시간 확인 수가 아닙니다.':changed && session?`이전 조건의 ${preflight?'조회 전 점검':'조회'}: ${LABELS[session.outcome]} · ${session.month} · ${counts.total}척 · 확인 ${counts.success}척 · ${issues} · 미조회 ${counts.unqueried}척`:requested?`${state.month} ${issue==='offline' || issue==='api'?'요청 전 대상':'마지막 요청 대상'} ${counts.total}척 · 확인 ${counts.success}척 · ${issues} · ${outcome==='loading'?'대기':'미조회'} ${counts.unqueried}척`:'실시간 요청 전 · 지역·티어를 정한 뒤 조회하기를 누르세요.';
  setText(get('query-result-state'),label);
  setText(get('query-result-counts'),countText);
  let note=history?'현재 잔여석이 아닙니다. 실시간 모드에서 새로 조회하거나 공식 페이지를 확인하세요.':outcome==='loading'?'확인된 선박부터 표시합니다. 아직 응답하지 않은 선박은 미확인입니다.':result.missingBoats.length?`현재 대상 중 ${result.missingBoats.length}척 미확인 · 미조회·실패는 예약 마감이 아닙니다.`:'조회 당시 정보입니다. 최종 잔여석은 공식 페이지에서 확인하세요.';
  if(!history && changed) note='현재 조건은 재조회가 필요합니다. 이전 조건에서 확인한 자료가 일부 보일 수 있습니다. '+(noTargets?'현재 조회 대상이 없어 지역·티어를 먼저 변경하세요.':'조회하기를 눌러 현재 대상의 잔여석을 새로 확인하세요.');
  else if(!history && noTargets) note=tier==='sunsang-fleet'?'선택한 지역의 선상24 보유 목록이 비어 있습니다. 지역 조건을 변경하세요.':'선택한 지역·티어에 조회할 선박이 없습니다. 조건을 변경하거나 티어를 등록하세요.';
  else if(!history && issue && current?.message) note=current.message;
  else if(!history && !outcome) note='아직 이 월의 잔여석을 조회하지 않았습니다. 저장된 티어는 유지됩니다.';
  else if(!history && !result.events.length && (outcome==='success' || outcome==='empty')) note='선택 조건에 맞는 일정 없음 · 어종·인원 조건과 미확인 선박을 확인하세요. 예약 마감이라는 뜻은 아닙니다.';
  if(!changed && (history || outcome==='success' || outcome==='empty') && search.trim() && !result.events.length) note=`결과 내 검색과 현재 필터에 맞는 일정이 없습니다. 검색어를 지우면 조회된 결과를 다시 볼 수 있습니다. 추가 조회는 하지 않습니다.${history?' 현재 잔여석이 아닌 이전 자료입니다.':''}`;
  setText(get('query-result-note'),note);
  const latest=result.latest,age=latest?Date.now()-Date.parse(latest):Infinity;
  const recent=Number.isFinite(age) && age>=-60000 && age<=FRESH_MS;
  setText(get('last-observed'),latest?`관측 ${new Date(latest).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})} · ${history?'이전 자료':!navigator.onLine?'오프라인 · 새 확인 필요':recent?'조회 당시 정보':'시간 경과 · 새 조회 필요'}`:'관측 시각 · 확인된 자료 없음');
  const filteredEmpty=(outcome==='success' || outcome==='empty') && !result.events.length;
  const recover=!history && (changed || noTargets || filteredEmpty || outcome==='error' || outcome==='partial' || outcome==='unavailable' || outcome==='cancelled' || outcome==='empty');
  get('query-recovery').hidden=!recover;
  for(const [id,visible] of Object.entries({'recovery-fleet':noTargets && tier!=='sunsang-fleet','recovery-region':noTargets || issue==='scope' || filteredEmpty,'recovery-tiers':noTargets,'recovery-species':!noTargets && filteredEmpty,'recovery-query':recover,'recovery-api':issue==='api','recovery-storage':issue==='storage','recovery-official':!noTargets && recover})) get(id).hidden=!visible;
}

export function scrollToControl(target:HTMLElement) {
  target.focus({preventScroll:true});
  target.scrollIntoView?.({block:'nearest',behavior:window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches?'auto':'smooth'});
}
export function installQueryRecovery(root:HTMLElement) {
  const routes:Record<string,string>={'manage-tier-boats':'#fleet-search','recovery-fleet':'#fleet-search','recovery-region':'#region-toggle>summary','recovery-tiers':'#tabs button','recovery-species':'#species-toggle>summary','recovery-query':'#query-submit','recovery-api':'#api-url','recovery-storage':'#tier-export','recovery-official':'#source-boat'};
  root.addEventListener('click',event=>{
    if((event.target as HTMLElement).closest('#skip-results')) {event.preventDefault();scrollToControl(root.querySelector<HTMLElement>('#booking-heading')!);return;}
    const link=(event.target as HTMLElement).closest<HTMLAnchorElement>('#query-recovery a,#manage-tier-boats');
    const selector=link && routes[link.id];if(!selector) return;
    const target=root.querySelector<HTMLElement>(selector);if(!target) return;
    event.preventDefault();
    for(let parent:HTMLElement|null=target.parentElement;parent && parent!==root;parent=parent.parentElement) if(parent instanceof HTMLDetailsElement) parent.open=true;
    if(canFocus(target)) scrollToControl(target);
  });
}

/** Only user date navigation announces; refreshing the whole detail panel stays silent. */
export function revealSelectedDay(root:HTMLElement,keyboard:boolean) {
  const panel=root.querySelector<HTMLElement>('#day-view')!,heading=panel.querySelector<HTMLElement>('h2')!;
  const narrow=!!window.matchMedia?.('(max-width: 900px)')?.matches;
  const announcement=document.querySelector<HTMLElement>('#app-announcement');
  if(narrow && keyboard) {if(announcement) setText(announcement,'');heading.focus({preventScroll:true});}
  else if(announcement) setText(announcement,heading.textContent || '');
  if(narrow) panel.scrollIntoView?.({block:'nearest',behavior:window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches?'auto':'smooth'});
}
