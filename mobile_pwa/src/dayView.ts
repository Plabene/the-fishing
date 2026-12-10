import { LABELS, TIERS, reservationLink, type AppState, type DisplayStatus, type Filter } from './models';
import { eventStatus } from './availabilityStore';
import { visibleEvents } from './calendarView';
import { orderedBoats, tierFor, assignedTier } from './tierStore';
import {eligibleBoats} from './tierQuery';
import { speciesBadge, tripDescription } from './species';
import type { queryMonth } from './monthlyQuery';
import { regionalTideMonth } from './tideRegion';
import { renderDayTide } from './tideView';
import {regionLabel} from './regions';
import {platformBadge} from './platforms';
import {calendarStatus} from './calendarStatus';
import {retainDisclosureUi} from './uiFocus';

export const STATUS_LABELS: Record<DisplayStatus, string> = { AVAILABLE: '확인된 잔여석', UNKNOWN: '확인 불가', STALE: '이전 자료', BLOCKED: '접근 제한', UNVERIFIED: '미검증', FULL: '확인된 인원 미달', DEMO: '예시 자료',UNAVAILABLE:'예약 가능 상태 아님' };
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag); node.textContent = text; node.className = className; return node;
}
export function sourceLink(url: string, id: string, context=''): HTMLAnchorElement | null {
  const safe = reservationLink(url, id); if (!safe) return null;
  const link = el('a', '공식 페이지 ↗', 'source-link'); link.href = safe; link.target = '_blank'; link.rel = 'noopener noreferrer';
  if(context) link.setAttribute('aria-label',`공식 페이지 · ${context} · 새 탭`);
  return link;
}
export function renderDay(target: HTMLElement, state: AppState, day: string, tier: Filter, search: string, matchingOnly=false,result?:ReturnType<typeof queryMonth>): void {
  const restoreUi=retainDisclosureUi(target,()=>target.querySelector('#day-heading'));
  target.replaceChildren();
  const events = (result?.events ?? visibleEvents(state, tier, search,matchingOnly)).filter(e => e.date === day);
  const heading=el('h2', `${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일 · ${new Set(events.map(e=>e.uid)).size}척 · ${events.length}개 출조 일정`);heading.id='day-heading';heading.tabIndex=-1;target.append(heading);
  if(result) {const status=calendarStatus(state,result,day);const summary=el('p',`${status.label}${result.missingBoats.length?` · ${result.missingBoats.length}척 미확인`:''}`,'day-status');summary.dataset.availability=status.kind;target.append(summary);}
  if (!events.length) {
    const kind=result?calendarStatus(state,result,day).kind:'empty';
    const copy:Record<string,string>={unqueried:'조회 전입니다. 조회하기를 눌러 이 월의 잔여석을 확인하세요.',failed:'조회에 실패한 선박이 있습니다. 다시 조회하거나 공식 페이지를 확인하세요.',filtered:'선택 조건에 맞는 일정이 없습니다. 어종·인원 조건을 확인하세요.',unknown:'잔여석 정보가 미확인입니다. 공식 페이지에서 확인하세요.',stale:'이전 자료입니다. 현재 잔여석은 새로 조회하세요.',unavailable:'확인된 일정 중 인원 조건을 충족하는 일정이 없습니다.'};
    target.append(el('p',`${copy[kind] || '선택한 조건에 맞는 조회 결과가 없습니다.'} 미조회·자료 없음은 예약 마감을 뜻하지 않습니다.`, 'empty'));
  }
  const order = new Map(orderedBoats(state).map((b,i) => [b.uid,i]));
  const boats = new Map(state.boats.map(b=>[b.uid,b]));
  const eventTier=(uid:string)=>tier==='sunsang-fleet'?assignedTier(state,uid) || 'unassigned':tierFor(state,uid);
  for (const t of [...TIERS,'unassigned'] as const) {
    const rows = events.filter(e => eventTier(e.uid)===t).sort((a,b)=>(order.get(a.uid) ?? -1)-(order.get(b.uid) ?? -1));
    if (!rows.length) continue;
    const group = el('section', '', 'day-group'); group.append(el('h3', `${t==='unassigned'?'티어 미등록':LABELS[t]} · ${rows.length}건`));
    for (const event of rows) {
      const boat = boats.get(event.uid); const status = eventStatus(event, state);
      const card = el('article', '', 'event-card'); card.dataset.status = status;
      const heading=el('div','','event-heading');
      heading.append(el('h4',boat?.name || event.uid),el('p',`조회 당시 잔여 ${event.remaining === null ? '미확인' : event.remaining + '석'}`,'seats'));
      const tags=el('div','','event-tags');
      if(boat) tags.append(platformBadge(boat));
      tags.append(speciesBadge(event),el('span',STATUS_LABELS[status],`badge status-${status.toLowerCase()}`));
      const details=el('div','','event-details');
      details.append(tripDescription(event),el('p',`${boat ? regionLabel(boat)+' · ':''}${event.port || boat?.port || '항구 미표시'} · ${event.departure || '시간 미표시'}`,'muted'));
      const booking=el('div','','event-booking');
      if(event.price!==undefined && event.price!==null) booking.append(el('p',`${event.price.toLocaleString('ko-KR')}원 · 조회 당시 요금`,'muted'));
      if(event.reservationStatusLabel) booking.append(el('p',`원본 예약 상태 · ${event.reservationStatusLabel}`,'muted'));
      const footer=el('div','','event-footer');
      footer.append(el('p',`관측 ${event.observedAt ? new Date(event.observedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}) : '시각 미확인'}`,'timestamp'));
      const link=boat && sourceLink(event.reservationUrl || boat.url,boat.uid,`${boat.name} · ${day} · ${event.departure || '시간 미표시'} · ${event.trip}`);if(link) {link.dataset.focusKey=`day-source:${event.uid}:${event.id}`;footer.append(link);}
      card.append(heading,tags,details);if(booking.childElementCount) card.append(booking);card.append(footer);
      group.append(card);
    }
    target.append(group);
  }
  const ids = new Set((result?.boats ?? eligibleBoats(state,tier)).map(b=>b.uid));
  if(tier!=='sunsang-fleet') for (const failure of state.failures.filter(f => f.month === state.month && ids.has(f.uid))) {
    target.append(el('p', `${boats.get(failure.uid)?.name || failure.uid} · ${failure.status === 'BLOCKED' ? '접근 제한' : '확인 불가'} · 최근 수집 실패 기록이 있습니다.`, 'notice'));
  }
  const tideDetails=el('details','','day-tide-details');tideDetails.dataset.focusKey=`day-tide:${day}`;tideDetails.append(el('summary','이 날짜의 물때 상세'));
  renderDayTide(tideDetails,day,regionalTideMonth(state,tier));target.append(tideDetails);
  restoreUi();
}
