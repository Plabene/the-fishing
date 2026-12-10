// @vitest-environment jsdom
import {expect,test,vi} from 'vitest';
import 'fake-indexeddb/auto';
import {emptyState,localMonth,type AppState} from '../src/models';
import {saveState,loadState} from '../src/availabilityStore';
import {emptyRegion} from '../src/regions';
import {defaultFleet} from '../src/defaultFleet';
import {tierQueryBoats} from '../src/tierQuery';
import {vesselFetch} from './vesselFetch';

test('whole fleet adds published unassigned boats, shares host reads and applies existing filters',async()=>{
  const state=emptyState(),month=localMonth(),day=`${month}-06`;
  state.selectedRegion={...emptyRegion(),province:'충남',local:'보령'};
  state.boats=[defaultFleet().boats.find(b=>b.uid==='sunsang24:ship:299')!,{
    uid:'9977',name:'더피싱 테스트호',port:'오천항',url:'https://thefishing.kr/reservation/list.php?uid=9977',region:{sea:'서해권',province:'충남',local:'보령'},
  }];
  state.tiers.tier1=['9977'];state.tiers.tier2=['sunsang24:ship:299'];
  state.selectedUids=['9977'];
  await saveState(state);
  document.body.innerHTML='<div id="app"></div>';localStorage.clear();
  let restricted=false;
  const request=vi.fn<typeof fetch>(async input=>{
    const url=new URL(String(input)),host=url.searchParams.get('host'),requestMonth=url.searchParams.get('month'),observedAt=new Date().toISOString();
    if(url.pathname==='/v1/month') return Response.json({status:'ALLOWED_READABLE',fresh:true,cached:false,observedAt,events:[]});
    if(restricted) return Response.json({status:'PERMISSION_DENIED',events:[],message:'시험 접근 제한',stop:false});
    if(host!=='ocpro.sunsang24.com') return Response.json({status:'TIMEOUT',events:[],message:'시험 응답 시간 초과',stop:false});
    const events=[['299','문어',0,'available'],['300','문어,주꾸미',null,'closed'],['307','갑오징어',4,'available']].map(([id,trip,remaining,reservationStatus])=>({id:`sunsang24-schedule-${id}`,uid:`sunsang24:ship:${id}`,date:`${requestMonth}-06`,trip,remaining,reservationStatus,reservationStatusLabel:reservationStatus==='closed'?'예약마감':remaining===0?'만석':'예약가능',verified:true,observedAt}));
    return Response.json({status:'ALLOWED_READABLE',host,month:requestMonth,observedAt,fresh:true,cached:false,shipIds:['299','300','307'],events});
  });
  vi.stubGlobal('fetch',vesselFetch(request));
  try {
    await import('../src/main');
    const el=<T extends HTMLElement=HTMLElement>(s:string)=>document.querySelector<T>(s)!;
    const settle=()=>vi.waitFor(()=>expect(el('#app').getAttribute('aria-busy')).toBe('false'));
    const click=async(s:string)=>{el(s).click();await settle();};
    await click('[data-tier=sunsang-fleet]');
    expect(el('[data-tier=sunsang-fleet]').getAttribute('aria-pressed')).toBe('true');
    expect(el('[data-platform=sunsang24]').getAttribute('aria-pressed')).toBe('true');
    expect(el('#query-target').textContent).toContain('미연동');
    expect(tierQueryBoats(state,'sunsang-fleet').map(b=>b.uid)).toContain('sunsang24:ship:307');
    expect(request).not.toHaveBeenCalled();
    const people=el<HTMLInputElement>('#people');people.value='2';people.dispatchEvent(new Event('change'));
    await click('#query-submit');
    const urls=()=>request.mock.calls.map(([input])=>new URL(String(input)));
    expect(urls().every(u=>u.pathname==='/v1/sunsang24/public-month' && u.searchParams.get('fresh')==='1' && u.searchParams.get('month')===month)).toBe(true);
    const hosts=urls().map(u=>u.searchParams.get('host'));
    expect(hosts).toContain('ocpro.sunsang24.com');expect(new Set(hosts).size).toBe(hosts.length);
    expect(el('#query-result-state').textContent).toBe('일부 완료');
    await click(`[data-date="${day}"]`);
    expect(el('#day-view').textContent).toContain('가즈아호');
    expect(el('#day-view').textContent).toContain('티어 미등록');
    expect(el('#day-view').textContent).toContain('비바호');
    expect(el('#day-view').textContent).toContain('오천 프로낚시');
    expect(el('#day-view').textContent).toContain('예약마감');
    expect(el('#day-view').textContent).toContain('만석');
    expect(el('#query-result-counts').textContent).toContain('확인 3척');
    expect(el('#query-result-counts').textContent).toContain('미연동');
    expect(el('#query-status').textContent).toContain('5척에 수집 실패 이력');
    await click('[data-species-choice="문어"]');
    expect(el('#day-view').textContent).toContain('오천 프로낚시');
    await click('#species-include');
    expect(el('#day-view').textContent).toContain('비바호');
    expect(el('#day-view').textContent).not.toContain('오천 프로낚시');
    await click('#species-include');await click('#species-all');
    await click('#matching-only');
    expect(el('#day-view').textContent).not.toContain('오천 프로낚시');
    await click('[data-species-choice="갑오징어"]');
    expect(el('#day-view').textContent).toContain('가즈아호');
    expect(el('#day-view').textContent).not.toContain('오천 프로낚시');
    expect(urls()).toHaveLength(hosts.length);
    await click('#query-submit');
    expect(urls().filter(u=>u.searchParams.get('host')==='ocpro.sunsang24.com')).toHaveLength(2);
    const saved=await loadState() as AppState;
    expect(saved.tiers).toEqual(state.tiers);expect(saved.selectedUids).toEqual(state.selectedUids);
    expect(saved.boats.map(b=>b.uid)).toEqual(state.boats.map(b=>b.uid));
    expect(saved.selectedTiers).toBe('sunsang-fleet');
    restricted=true;await click('#query-submit');
    expect(el('#query-result-state').textContent).toBe('원본 미확인');
    expect(el('#query-result-counts').textContent).toContain('조회 실패 0척');
    expect(el('#query-status').textContent).not.toContain('수집 실패 이력');
    expect(el('#day-view').textContent).not.toContain('오천 프로낚시');
    await click('[data-tier=tier1]');await click('#query-submit');
    expect(urls().at(-1)?.searchParams.get('uid')).toBe('9977');
    expect(el('#query-result-state').textContent).toBe('완료');
  } finally {vi.unstubAllGlobals();}
},30000);
