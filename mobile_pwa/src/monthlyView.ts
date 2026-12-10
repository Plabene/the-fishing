import { el, bookingGroups, bookingSection, bookingStatus, appendBookingAction } from './dayView';
import { LABELS, type AppState } from './models';
import { assignedTier, tierFor } from './tierStore';
import type { queryMonth } from './monthlyQuery';
import { speciesBadge, tripDescription } from './species';
import {regionLabel} from './regions';
import {platformBadge} from './platforms';
import {retainFocus} from './uiFocus';
import {isRequestFailure} from './queryFeedback';

export function renderMonthlyList(target:HTMLElement,state:AppState,result:ReturnType<typeof queryMonth>,limit:number,onMore:()=>void,onDay:(date:string,keyboard?:boolean)=>void) {
  const restoreFocus=retainFocus(target,()=>target.querySelector('.month-date-heading') || document.querySelector('#booking-heading'));
  target.replaceChildren();
  if (!result.events.length) {
    const failed=state.selectedTiers==='sunsang-fleet'?result.failures.some(isRequestFailure):result.failures.length>0;
    target.append(el('p',`${failed?'조회에 실패한 선박이 있습니다. 다시 조회하거나 공식 페이지를 확인하세요.':result.missingBoats.length?'아직 확인하지 못한 선박이 있습니다. 조회하기로 새 잔여석을 확인하세요.':'선택 조건에 맞는 월별 일정이 없습니다. 어종·인원 조건을 확인하세요.'} 자료가 없다고 예약 마감인 것은 아닙니다.`,'empty'));
  }
  let budget=limit;
  const boats=new Map(state.boats.map(boat=>[boat.uid,boat]));
  for(const {kind,events} of bookingGroups(result.events,result.statuses)) {
    if(kind!=='available' && (!events.length || budget===0)) continue;
    const section=bookingSection(kind,events);
    if(!events.length) section.append(el('p','예약 가능한 선박이 없습니다.','booking-empty'));
    const dayCounts=new Map<string,number>();
    for(const event of events) dayCounts.set(event.date,(dayCounts.get(event.date) || 0)+1);
    let date='';
    for(const event of events.slice(0,budget)) {
      if(date!==event.date) {
        date=event.date;
        const heading=el('button',`${date} · ${dayCounts.get(date)}개 일정`,'month-date-heading');
        heading.dataset.focusKey=`month-date:${kind}:${date}`;
        const day=date;heading.addEventListener('click',event=>onDay(day,event.detail===0));section.append(heading);
      }
      const boat=boats.get(event.uid),row=el('article','','monthly-result');
      const info=el('div'),status=result.statuses.get(event)!;
      row.dataset.status=status;
      if(boat) info.append(platformBadge(boat));
      const tier=state.selectedTiers==='sunsang-fleet'?assignedTier(state,event.uid):tierFor(state,event.uid);
      info.append(el('span',tier?LABELS[tier]:'티어 미등록','result-tier'),el('h4',boat?.name || event.uid),speciesBadge(event),tripDescription(event),el('p',`${boat ? regionLabel(boat)+' · ':''}${event.port || boat?.port || '항구 미표시'} · ${event.departure || '시간 미표시'}`,'muted'));
      const detail=el('div','','result-detail');
      detail.append(el('strong',event.remaining===null ? '잔여석 미확인' : `조회 당시 ${event.remaining}석`),el('span',bookingStatus(status,event),`badge status-${status.toLowerCase()}`));
      if(event.price!==undefined && event.price!==null) detail.append(el('span',`${event.price.toLocaleString('ko-KR')}원`,'muted'));
      const footer=el('div','','monthly-footer');
      footer.append(el('span',event.observedAt ? new Date(event.observedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}) : '조회 시각 미확인','timestamp'));
      if(event.reservationStatusLabel) detail.append(el('span',`원본 예약 상태 · ${event.reservationStatusLabel}`,'muted'));
      appendBookingAction(footer,event,status,boat?.url || '',`${boat?.name || event.uid} · ${event.date} · ${event.departure || '시간 미표시'} · ${event.trip}`,`month-source:${event.uid}:${event.id}`);
      row.append(info,detail,footer);section.append(row);
    }
    budget=Math.max(0,budget-events.length);
    target.append(section);
  }
  if (result.events.length>limit) {
    const more=el('button',`50개 더 보기 · ${limit} / ${result.events.length}개 표시`,'more-results');
    more.dataset.focusKey='month-more';
    more.addEventListener('click',onMore); target.append(more);
  }
  restoreFocus();
}
