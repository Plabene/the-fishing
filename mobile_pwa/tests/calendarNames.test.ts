// @vitest-environment jsdom
import {queryMonth} from '../src/monthlyQuery';
import {renderDay} from '../src/dayView';
import {renderMonthlyList} from '../src/monthlyView';
import {expect,test,vi} from 'vitest';
import {renderCalendar} from '../src/calendarView';
import {emptyState} from '../src/models';
import {defaultFleet} from '../src/defaultFleet';
import {readFileSync} from 'node:fs';

test('calendar cells put complete vessel names before species without platform badges',()=>{
  const state=emptyState();state.month='2026-10';
  state.boats=[{uid:'6130',name:'이름이 긴 더피싱 시험선박호',port:'',url:''},defaultFleet().boats.find(b=>b.uid==='sunsang24:ship:115')!];
  state.selectedUids=state.boats.map(b=>b.uid);
  state.events=state.boats.flatMap((b,i)=>[0,1].map(n=>({id:`${i}:${n}`,uid:b.uid,date:'2026-10-25',trip:n ? '문어':'갑오징어',remaining:4,verified:true,observedAt:new Date().toISOString(),port:'',departure:'05:00',source:'api' as const})));
  const root=document.createElement('div'),onSelect=vi.fn();renderCalendar(root,state,'all','','2026-10-01',onSelect);
  const labels=[...root.querySelectorAll<HTMLElement>('.calendar-boat')];expect(labels).toHaveLength(2);
  expect(root.querySelector('.platform-tag')).toBeNull();
  labels.forEach((label,i)=>{
    expect(label.firstElementChild?.className).toBe('calendar-boat-name');expect(label.firstElementChild?.textContent).toBe(state.boats[i].name);expect((label.firstElementChild as HTMLElement).title).toBe(state.boats[i].name);
    expect(label.querySelector('.calendar-boat-species')?.textContent).toContain('갑오징어');expect(label.title).toContain(state.boats[i].name);
  });
  labels[0].closest('button')!.click();expect(onSelect).toHaveBeenCalledWith('2026-10-25',true);
  state.month='2026-11';renderCalendar(root,state,'all','','2026-11-01',onSelect);expect(root.querySelectorAll('.calendar-boat')).toHaveLength(0);
});
test('calendar names stay on one line with ellipsis under the complete stylesheet cascade',()=>{
  const style=document.createElement('style');style.textContent=[...readFileSync('src/style.css','utf8').matchAll(/@import '\.\/(.*?)';/g)].map(match=>readFileSync('src/'+match[1],'utf8')).join('\n');document.head.append(style);
  const label=document.createElement('span');label.className='calendar-boat';label.innerHTML='<span class="calendar-boat-name">까치선장 자이언트호</span><span class="calendar-boat-species">문어</span>';document.body.append(label);
  try {const name=getComputedStyle(label.firstElementChild!);expect(name.display).toBe('block');expect(name.whiteSpace).toBe('nowrap');expect(name.overflow).toBe('hidden');expect(name.textOverflow).toBe('ellipsis');expect(name.overflowWrap).toBe('normal');expect(getComputedStyle(label.lastElementChild!).textOverflow).toBe('ellipsis');}
  finally {style.remove();label.remove();}
});


test('calendar shows only bookable ships while day and month preserve all booking groups and their order',()=>{
  const state=emptyState(),month='2026-11',date=month+'-25';
  state.month=month;state.requiredPeople=2;
  state.boats=['매진호','첫예약호','취소호','미확인호','둘째예약호','마감호','인원미달호'].map((name,i)=>{
    const uid=String(100+i);
    return {uid,name,port:'시험항',url:'https://thefishing.kr/reservation/list.php?uid='+uid};
  });
  state.selectedUids=state.boats.map(b=>b.uid);state.tiers.tier1=state.selectedUids;
  const observedAt=new Date().toISOString();
  state.events=state.boats.map((b,i)=>({id:b.uid,uid:b.uid,date,trip:'문어',port:b.port,departure:'05:00',
    remaining:[0,4,5,null,3,5,1][i],price:100000,verified:true,observedAt,source:'api' as const,
    reservationStatus:i===2?'cancelled':i===5?'closed':'available',reservationStatusLabel:i===2?'운항 취소':i===5?'예약 마감':undefined}));
  state.events.push({...state.events[1],id:'second-trip',departure:'06:00'}, {...state.events[0],id:'other-day',date:month+'-26'});
  const calendar=document.createElement('div'),day=document.createElement('div'),list=document.createElement('div');
  const q={month,requiredPeople:2,tier:'all' as const,search:'',matchingOnly:false};
  const result=queryMonth(state,q);
  renderCalendar(calendar,state,'all','',date,vi.fn(),false,result);
  const cell=calendar.querySelector('[data-date="'+date+'"]')!;
  expect([...cell.querySelectorAll('.calendar-boat-name')].map(node=>node.textContent)).toEqual(['첫예약호','둘째예약호']);
  expect(cell.querySelector('.calendar-overflow')?.textContent).toBe('+1척 더 보기');
  expect(cell.getAttribute('data-availability')).toBe('available');
  expect(calendar.querySelector('[data-date="'+month+'-26"] .calendar-boat')).toBeNull();
  renderDay(day,state,date,'all','',false,result);
  renderMonthlyList(list,state,result,50,vi.fn(),vi.fn());
  for(const view of [day,list]) {
    const sections=[...view.querySelectorAll<HTMLElement>('.booking-group')];
    expect(sections.map(section=>section.dataset.bookingGroup)).toEqual(['available','unavailable','unknown']);
    const names=(index:number)=>[...sections[index].querySelectorAll('h4')].map(node=>node.textContent);
    expect(names(0)).toEqual(['첫예약호','첫예약호','둘째예약호','인원미달호']);
    expect(names(1).slice(0,3)).toEqual(['매진호','취소호','마감호']);
    expect(names(2)).toEqual(['미확인호']);
    expect(sections[0].textContent).toContain('예약 가능 · 3척 · 4건');
    expect(sections[1].textContent).toContain('매진 · 0석');
    expect(sections[1].textContent).toContain('운항 취소');
    expect(sections[1].textContent).toContain('예약 마감');
    expect(sections[0].querySelector('a')?.textContent).toContain('예약 페이지');
    expect(sections[1].querySelector('button.booking-disabled:disabled')).not.toBeNull();
    expect(sections[1].querySelector('a')?.textContent).toContain('공식 일정 확인');
    expect(sections[2].querySelector('.booking-group-title')?.textContent).toBe('예약 여부 확인 불가 · 1척');
  }
  const filtered=queryMonth(state,{...q,matchingOnly:true});
  expect(filtered.events.map(event=>event.uid)).toEqual(['101','101','104']);
  const archived=queryMonth(state,{...q,historical:true});
  renderCalendar(calendar,state,'all','',date,vi.fn(),false,archived);
  renderDay(day,state,date,'all','',false,archived);
  expect(calendar.querySelector('.calendar-boat')).toBeNull();
  expect(day.textContent).toContain('예약 가능한 선박이 없습니다.');
  expect(day.querySelector('[data-booking-group=unknown]')).not.toBeNull();
});
