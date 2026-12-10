// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import 'fake-indexeddb/auto';
import {vesselFetch} from './vesselFetch';
import { emptyState } from '../src/models';
import { saveState, loadState } from '../src/availabilityStore';
import { initializeFleet } from '../src/defaultFleet';
// These fixtures use October 2026. Keep startup month independent of CI date.
vi.setSystemTime(new Date('2026-10-30T00:00:00Z'));

test('species controls filter calendar/list/day, persist choices, switch months and preserve records without fetch',async()=>{
  const state=emptyState();state.month='2026-10';state.boats=[{uid:'998899',name:'어종 시험호',port:'항구',url:'https://thefishing.kr/reservation/list.php?uid=998899'}];state.selectedUids=['998899'];state.tiers.tier1=['998899'];
  state.events=['쭈꾸미&갑이','문어','다운샷','갑오징어'].map((trip,i)=>({id:String(i),uid:'998899',date:'2026-10-26',trip,speciesKey:i===0 ? '주꾸미':trip,port:'',departure:'',remaining:10,verified:true,observedAt:new Date().toISOString(),source:'imported' as const}));
  state.events.push({...state.events[1],id:'next',date:'2026-11-26'});await saveState(state);
  document.body.innerHTML='<div id="app"></div>';const network=vi.fn();vi.stubGlobal('fetch',vesselFetch(network));await import('../src/main');
  (document.querySelector('#query-mode') as HTMLSelectElement).value='saved';document.querySelector('#query-mode')!.dispatchEvent(new Event('change'));
  const el=(q:string)=>document.querySelector<HTMLElement>(q)!;
  const settle=()=>vi.waitFor(()=>expect(el('#app').getAttribute('aria-busy')).toBe('false'));
  const choice=(value:string)=>el(`[data-species-choice="${value}"]`) as HTMLInputElement;
  // Keyboard assertions must operate inside an actually open disclosure.
  const choose=async(...values:string[])=>{(el('#species-toggle') as HTMLDetailsElement).open=true;el('#species-none').click();await settle();for(const value of values) {choice(value).click();await settle();}};
  expect(el('#summary').textContent).toContain('4개 출조');expect(el('#species-select').textContent).not.toContain('다운샷');
  await choose('unknown');expect(el('#summary').textContent).toContain('1개 출조');el('#view-list').click();
  expect(el('#month-results').textContent).toContain('다운샷');expect(el('#month-results').textContent).toContain('어종 · 기타/미확인');el('#view-calendar').click();
  await choose('갑오징어','문어');expect(el('#summary').textContent).toContain('2개 출조');expect(el('#species-selection-summary').textContent).toContain('정확히 일치 2건');
  expect(choice('갑오징어').checked).toBe(true);expect(choice('문어').checked).toBe(true);
  const multiple=initializeFleet(await loadState()).state;expect(multiple.selectedSpecies).toEqual({mode:'options',keys:['갑오징어','문어']});
  choice('문어').focus();choice('문어').click();await settle();expect(el('#summary').textContent).toContain('1개 출조');expect(document.activeElement).toBe(choice('문어'));
  await choose('갑오징어');expect(el('#summary').textContent).toContain('1개 출조');
  expect(el('#calendar').querySelector('.calendar-boat')).toBeNull();el('#view-list').click();expect(el('#month-results').textContent).toContain('어종 · 갑오징어');expect(el('#month-results').textContent).not.toContain('어종 · 문어');
  el('.month-date-heading').click();expect(el('#day-view').textContent).toContain('어종 · 갑오징어');
  expect(el('#day-view').textContent).not.toContain('쭈꾸미');
  await choose('주꾸미+갑오징어');expect(el('#summary').textContent).toContain('1개 출조');expect(el('#day-view').textContent).toContain('쭈꾸미&갑이');el('#view-list').click();expect(el('#month-results').textContent).toContain('쭈꾸미ㆍ갑오징어');
  await choose('갑오징어','문어');
  const month=el('#month') as HTMLInputElement;month.value='2026-11';month.dispatchEvent(new Event('change'));await settle();expect(el('#summary').textContent).toContain('1개 출조');expect(choice('갑오징어')).toBeNull();expect(el('#species-all').getAttribute('aria-pressed')).toBe('true');expect(choice('문어').checked).toBe(false);
  await choose('문어');expect(el('#summary').textContent).toContain('1개 출조');
  el('[data-species="문어"]').click();await settle();expect(el('#summary').textContent).toContain('0개 출조');expect(el('#species-filter').textContent).toContain('제외 1개');
  el('#species-none').click();await settle();expect(el('#summary').textContent).toContain('0개 출조');expect(el('#species-selection-summary').textContent).toContain('선택한 어종이 없습니다');
  el('#species-all').click();await settle();expect(el('#summary').textContent).toContain('1개 출조');
  const saved=await loadState() as typeof state;expect(saved.events.filter(e=>e.uid==='998899')).toHaveLength(5);expect(saved.events.find(e=>e.id==='0')?.speciesKey).toBe('주꾸미+갑오징어');expect(network).not.toHaveBeenCalled();vi.unstubAllGlobals();
});
