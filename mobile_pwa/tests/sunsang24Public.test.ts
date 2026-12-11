import {expect,test,vi} from 'vitest';
import {parsePublicMonth,robotsAllows,Sunsang24PublicService} from '../availability_api/sunsang24Public';
import {Sunsang24PublicApi} from '../src/providers/sunsang24PublicApi';
import {publicRouteForBoat,SUNSANG_PUBLIC_ROUTES} from '../src/sunsang24PublicRoutes';
import {defaultFleet} from '../src/defaultFleet';
import {handleRequest} from '../availability_api/worker';
import type {Store} from '../availability_api/service';

const at=()=>new Date().toISOString(),signal=()=>new AbortController().signal;
class Memory implements Store {data=new Map<string,unknown>();async get<T>(k:string){return this.data.get(k) as T|undefined;}async put<T>(k:string,v:T){this.data.set(k,v);}async delete(k:string){this.data.delete(k);}}
// Minimal observed DOM, synthetic schedule IDs. Personal reservation rows are intentionally excluded.
const card=(ship='1976',id='123',date='2026-10-25',state='ING',count=4)=>`<table class="ship_unit_ship_no_${ship} ship_unit"><tr><td class="ship_info"><div class="title">시험호</div><button class="btn_user_reservation" data-schedule_no="${id}" data-ship_status_code="${state}">바로예약</button></td><td><ul class="reservation_detail" data-sdate="${date}" data-schedule_no="${id}"><li class="fishspecies"><div id="fish">주꾸미,갑오징어</div></li><li class="shiptime"><div class="detail">06:00 ~ 16:00</div></li><li class="reservation_complete">반드시 버릴 예약자 정보</li><li class="small_event">버릴 메모</li></ul></td><td class="ship_info2"><li class="remain">${state==='ING'?`남은자리<br><span class="number">${count}명</span>`:`<span class="shipping_status" data-status_code="${state}">${state==='END'?'예약마감':'전화예약'}</span><span class="number">21명</span>`}<br>예약/<span class="number">17명</span></li></td></tr></table>`;
const page=(cards=card(),month='2026-10')=>`<div class="month_nav">${month.slice(0,4)}년 ${Number(month.slice(5))}월 &gt;</div>${cards}`;
const response=(body:string)=>new Response(body,{headers:{'Content-Type':'text/html'}});
const host='akbari.sunsang24.com';
const boat=(id:string)=>defaultFleet().boats.find(b=>b.uid===`sunsang24:ship:${id}`)!;

test('public parser preserves explicit seats, species, departure; never booked totals or personal rows',()=>{
  const result=parsePublicMonth(page(),host,'2026-10',at());
  expect(result).toMatchObject({status:'ALLOWED_READABLE',fresh:true,cached:false,shipIds:['1976']});
  expect(result.events[0]).toMatchObject({remaining:4,price:null,departure:'06:00',speciesKey:'주꾸미+갑오징어',reservationStatus:'available',verified:true});
  expect(JSON.stringify(result)).not.toMatch(/예약자|메모/);
  expect(parsePublicMonth(page(card().replace('남은자리','<span class="shipping_status n_gray">출항확정</span><br>남은자리')),host,'2026-10',at()).events[0].remaining).toBe(4);
  for(const state of ['END','call','NEW']) {
    const event=parsePublicMonth(page(card('1976','123','2026-10-25',state)),host,'2026-10',at()).events[0];
    expect(event.remaining).toBeNull();expect(event.reservationStatus).toBe(state==='END'?'closed':'unknown');
  }
});
test('wrong month, missing ship identity, conflicting duplicates and mismatching action IDs fail closed',()=>{
  for(const html of [page('', '2026-11'),page(card('99999')),page(card()+card('1976','123','2026-10-25','ING',8)),page(card().replace('data-schedule_no="123"','data-schedule_no="456"')),page(card().replace('2026-10-25','2026-11-25'))]) expect(()=>parsePublicMonth(html,host,'2026-10',at())).toThrow();
  expect(parsePublicMonth(page(card()+card()),host,'2026-10',at()).events).toHaveLength(1);
});

test('one malformed vessel is isolated while siblings and their verified month remain readable',async()=>{
  const result=parsePublicMonth(page(card('1976','123')+card('2171','124').replace('data-sdate="2026-10-25"','data-sdate="2026-11-25"')),host,'2026-10',at());
  expect(result.events).toHaveLength(1);expect(result.shipIds).toEqual(['1976']);expect(result.shipFailures).toMatchObject([{shipId:'2171'}]);
  const request=vi.fn<typeof fetch>(async()=>Response.json(result)),provider=new Sunsang24PublicApi('https://fishing.example.workers.dev',request);
  expect((await provider.readMonth(boat('1976'),'2026-10',signal())).status).toBe('ALLOWED_READABLE');
  expect(await provider.readMonth(boat('2171'),'2026-10',signal())).toMatchObject({status:'PARSER_UNSUPPORTED',stop:false,events:[],httpStatus:200});expect(request).toHaveBeenCalledTimes(1);
});

test('a verified whole-fleet month distinguishes an empty sibling from an unidentified vessel',async()=>{
  const nav='<button class="btn-schedule-ship" data-ship-list-no="2171">다른호</button>';
  const result=parsePublicMonth(page(card())+nav,host,'2026-10',at());
  const provider=new Sunsang24PublicApi('https://fishing.example.workers.dev',async()=>Response.json(result));
  expect(await provider.readMonth(boat('2171'),'2026-10',signal())).toMatchObject({status:'ALLOWED_READABLE',events:[],fresh:true});
  expect(()=>parsePublicMonth(page('')+nav,host,'2026-10',at())).toThrow();
});

test('a recognized empty calendar reads successfully, but an incomplete shell remains unverified',()=>{
  const nav='<button class="btn-schedule-ship" data-ship-list-no="2171">다른호</button>';
  const shell=(id:string,contents='')=>`<input name="host_ship_no" value="${id}">${nav}<div class="ships_contents"><div class="container_calendar">${page('')}${contents}</div></div>`;
  expect(parsePublicMonth(shell('1976'),host,'2026-10',at())).toMatchObject({status:'ALLOWED_READABLE',events:[],shipIds:['1976','2171']});
  expect(()=>parsePublicMonth(shell('1976','<table id="d2026-10-25"></table>'),host,'2026-10',at())).toThrow();
  expect(()=>parsePublicMonth(shell('abc'),host,'2026-10',at())).toThrow();
  const unverified=shell('99999').replace(nav,'');
  expect(parsePublicMonth(unverified,host,'2026-10',at())).toMatchObject({status:'UNVERIFIED',events:[],httpStatus:200});
});

test('known trips survive unavailable and absent seat states without inventing a count',()=>{
  for(const label of ['예약마감','만석','예약불가']) {
    const html=card().replace(/<li class="remain">.*?<\/li>/,`<li class="remain">${label}</li>`);
    expect(parsePublicMonth(page(html),host,'2026-10',at()).events[0]).toMatchObject({reservationStatus:'closed',remaining:null,reservationStatusLabel:label});
  }
  const noSeats=card().replace(/<li class="remain">.*?<\/li>/,'');
  expect(parsePublicMonth(page(noSeats),host,'2026-10',at()).events[0]).toMatchObject({verified:false,remaining:null,reservationStatus:'unknown'});
  expect(parsePublicMonth(page(card('1976','123','2026-10-25','ING',0)),host,'2026-10',at()).events[0]).toMatchObject({remaining:0,reservationStatusLabel:'만석'});
  const noButton=/<button.*?<\/button>/;
  expect(parsePublicMonth(page(card('1976','123','2026-10-25','ING',0).replace(noButton,'')),host,'2026-10',at()).events[0]).toMatchObject({remaining:0,verified:true,reservationStatus:'closed',reservationStatusLabel:'잔여 0석'});
  expect(parsePublicMonth(page(card().replace(noButton,'')),host,'2026-10',at()).events[0]).toMatchObject({remaining:null,verified:false,reservationStatus:'unknown'});
});

test('calendar retries a transient failure once within its total deadline but never retries 403 or parsing errors',async()=>{
  for(const status of [503,403]) {
    let reads=0;
    const request=vi.fn<typeof fetch>(async input=>String(input).endsWith('robots.txt')?response('User-agent: *\nAllow: /'):++reads===1?new Response('',{status}):response(page()));
    const result=await new Sunsang24PublicService(new Memory(),request).query('1976','2026-10');
    expect(result.status).toBe(status===503?'ALLOWED_READABLE':'ACCESS_RESTRICTED');expect(reads).toBe(status===503?2:1);
    if(status===403) expect(result.httpStatus).toBe(403);
  }
});

test('a newly verified calendar ID on an already reviewed host works without a worker redeployment',async()=>{
  const html=page(card('9999999'))+'<button class="btn-schedule-ship" data-ship-list-no="9999999">신규호</button>';
  const request=vi.fn<typeof fetch>(async input=>String(input).endsWith('robots.txt')?response('User-agent: *\nAllow: /'):response(html));
  expect(await new Sunsang24PublicService(new Memory(),request).query('9999999','2026-10',host)).toMatchObject({status:'ALLOWED_READABLE',shipIds:['9999999']});
  const coordinatorFetch=vi.fn(async()=>Response.json({status:'test'})),env={ALLOWED_ORIGIN:'https://plabene.github.io',MONTHLY:{idFromName:(x:string)=>x,get:()=>({fetch:coordinatorFetch})}} as never;
  for(const suffix of ['host=evil.sunsang24.com','host='+host+'&host='+host,'host=127.0.0.1']) expect((await handleRequest(new Request('https://worker/v1/sunsang24/public-month?ship=9999999&month=2026-10&fresh=1&'+suffix),env)).status).toBe(400);
  expect(coordinatorFetch).not.toHaveBeenCalled();expect((await handleRequest(new Request('https://worker/v1/sunsang24/public-month?ship=9999999&month=2026-10&fresh=1&host='+host),env)).status).toBe(200);
});

test('older clients without the host parameter receive only their reviewed route IDs',async()=>{
  const value={status:'ALLOWED_READABLE',shipIds:['1976','9999999'],events:[{uid:'sunsang24:ship:1976'},{uid:'sunsang24:ship:9999999'}]};
  const env={ALLOWED_ORIGIN:'https://plabene.github.io',MONTHLY:{idFromName:(x:string)=>x,get:()=>({fetch:async()=>Response.json(value)})}} as never;
  const old=await handleRequest(new Request('https://worker/v1/sunsang24/public-month?ship=1976&month=2026-11&fresh=1'),env);
  expect(await old.json()).toMatchObject({shipIds:['1976'],events:[{uid:'sunsang24:ship:1976'}]});
  const current=await handleRequest(new Request('https://worker/v1/sunsang24/public-month?ship=1976&month=2026-11&fresh=1&host='+host),env);
  expect(await current.json()).toEqual(value);
});
test('copied calendars inside operator notices cannot override live seats or poison sibling vessel parsing',()=>{
  const copied=card('1976','999','2026-09-01','ING',999);
  const html=page(card('1976','123','2026-10-25','ING',4).replace('버릴 메모',`<div class="editor_memo_pc">${copied}</div>`));
  const result=parsePublicMonth(html,host,'2026-10',at());expect(result.events).toHaveLength(1);expect(result.events[0]).toMatchObject({id:'sunsang24-schedule-123',remaining:4,date:'2026-10-25'});
});
test('robots specific groups, wildcard rules and longest allow exception are respected',()=>{
  expect(robotsAllows('User-agent: Googlebot\nAllow: /\nUser-agent: bingbot\nDisallow: /','/ship/schedule_fleet/202610')).toBe(true);
  expect(robotsAllows('User-agent: *\nDisallow: /','/ship/schedule_fleet/202610')).toBe(false);
  expect(robotsAllows('User-agent: *\nDisallow: /ship/*\nAllow: /ship/schedule_fleet/','/ship/schedule_fleet/202610')).toBe(true);
  expect(robotsAllows('User-agent: *\nAllow: /\nUser-agent: TheFishingAvailability\nDisallow: /ship/','/ship/schedule_fleet/202610')).toBe(false);
  expect(robotsAllows('User-agent: *\nDisallow: /ship/schedule_fleet$','/ship/schedule_fleet/202610')).toBe(true);
});
test('server shares only in-flight homepage reads, refreshes next request/month and stores no seats',async()=>{
  const store=new Memory(),request=vi.fn<typeof fetch>(async input=>String(input).endsWith('robots.txt')?response('User-agent: *\nAllow: /'):response(page(card('1976','123',String(input).endsWith('202611')?'2026-11-25':'2026-10-25'),String(input).endsWith('202611')?'2026-11':'2026-10')));
  const service=new Sunsang24PublicService(store,request);
  const [a,b]=await Promise.all([service.query('1976','2026-10'),service.query('2171','2026-10')]);
  expect(a).toEqual(b);expect(a.status).toBe('ALLOWED_READABLE');expect(request).toHaveBeenCalledTimes(2);
  await service.query('1976','2026-10');await service.query('1976','2026-11');expect(request).toHaveBeenCalledTimes(4);
  expect(JSON.stringify([...store.data])).not.toMatch(/remaining|schedule-123|予約|예약자/);
  expect(request.mock.calls.every(([url,init])=>!String(url).includes('api.sunsang24') && init?.cache==='no-store' && init?.redirect==='manual')).toBe(true);
});

test('server queues distinct months in order and shares a queued read without increasing concurrency',async()=>{
  const store=new Memory(),starts:string[]=[],releases:Array<()=>void>=[];
  await store.put(`robots:${host}`,{at:Date.now(),body:'User-agent: *\nAllow: /'});
  const request=vi.fn<typeof fetch>(input=>new Promise(resolve=>{
    const stamp=String(input).slice(-6),month=`${stamp.slice(0,4)}-${stamp.slice(4)}`;
    starts.push(month);
    releases.push(()=>resolve(response(page(card('1976','123',`${month}-25`),month))));
  }));
  const service=new Sunsang24PublicService(store,request);
  const months=['2027-01','2027-02','2027-03','2027-04','2027-05'];
  const reads=months.map(month=>service.query('1976',month));
  expect(service.query('2171',months[3])).toBe(reads[3]);
  await vi.waitFor(()=>expect(starts).toEqual(months.slice(0,3)));
  releases[1]();
  await vi.waitFor(()=>expect(starts).toEqual(months.slice(0,4)));
  releases[3]();
  await vi.waitFor(()=>expect(starts).toEqual(months));
  releases.forEach(release=>release());
  expect((await Promise.all(reads)).map(result=>result.status)).toEqual(months.map(()=> 'ALLOWED_READABLE'));
  expect(request).toHaveBeenCalledTimes(5);
});

test('full and expired queue slots return a retry hint without fetching the origin',async()=>{
  vi.useFakeTimers();
  try {
    const store=new Memory(),request=vi.fn<typeof fetch>(()=>new Promise(()=>{}));
    const service=new Sunsang24PublicService(store,request);
    const jobs=Array.from({length:15},(_,i)=>service.query('1976',`202${7+Math.floor(i/12)}-${String(i%12+1).padStart(2,'0')}`));
    expect(await service.query('1976','2028-04')).toMatchObject({status:'API_BUSY',retryAfterMs:1000});
    await vi.advanceTimersByTimeAsync(15000);
    for(const result of await Promise.all(jobs.slice(3))) expect(result).toMatchObject({status:'API_BUSY',retryAfterMs:1000});
    expect(request).toHaveBeenCalledTimes(3);
  } finally {vi.useRealTimers();}
});

test.each([{count:120,hosts:{}},{count:12,hosts:{[host]:12}}])('origin quota is enforced and reports its reset time',async counts=>{
  const store=new Memory(),request=vi.fn<typeof fetch>(),service=new Sunsang24PublicService(store,request);
  await store.put('publicBudget',{at:Date.now()-5000,...counts});
  const result=await service.query('1976','2027-07');
  expect(result).toMatchObject({status:'API_BUSY',stop:false});
  expect(result.retryAfterMs).toBeGreaterThan(50000);
  expect(result.retryAfterMs).toBeLessThanOrEqual(55000);
  expect(request).not.toHaveBeenCalled();
});
test('robots denial makes no calendar request; 403 cooldown is isolated to its host',async()=>{
  const denied=vi.fn<typeof fetch>(async()=>response('User-agent: *\nDisallow: /'));
  const policy=await new Sunsang24PublicService(new Memory(),denied).query('1976','2026-10');expect(policy.status).toBe('PERMISSION_DENIED');expect(policy.stop).toBe(false);expect(denied).toHaveBeenCalledTimes(1);
  const request=vi.fn<typeof fetch>(async input=>String(input).includes('akbari')?new Response('',{status:403}):String(input).endsWith('robots.txt')?response('User-agent: *\nAllow: /'):response(page(card('1530'))));
  const service=new Sunsang24PublicService(new Memory(),request);
  expect((await service.query('1976','2026-10')).status).toBe('ACCESS_RESTRICTED');expect((await service.query('2171','2026-11')).status).toBe('ACCESS_RESTRICTED');
  expect((await service.query('1530','2026-10')).status).toBe('ALLOWED_READABLE');expect(request).toHaveBeenCalledTimes(3);
});
test('client groups siblings per click, separates month, and rejects absent ship or stale result',async()=>{
  const request=vi.fn<typeof fetch>(async input=>{
    const month=new URL(String(input)).searchParams.get('month')!;
    return Response.json(parsePublicMonth(page(card('1976','123',`${month}-25`)+card('2171','456',`${month}-25`),month),host,month,at()));
  });
  const run=()=>new Sunsang24PublicApi('https://fishing.example.workers.dev',request),first=run();
  const results=await Promise.all(['1976','2171'].map(id=>first.readMonth(boat(id),'2026-10',signal())));
  expect(results.map(r=>r.events[0]?.uid)).toEqual(['sunsang24:ship:1976','sunsang24:ship:2171']);expect(request).toHaveBeenCalledTimes(1);
  await run().readMonth(boat('1976'),'2026-10',signal());await first.readMonth(boat('1976'),'2026-11',signal());expect(request).toHaveBeenCalledTimes(3);
  expect((await first.readMonth(boat('2299'),'2026-10',signal())).status).toBe('UNVERIFIED');
  const stale=vi.fn<typeof fetch>(async()=>Response.json({...parsePublicMonth(page(),host,'2026-10',at()),cached:true}));
  expect((await new Sunsang24PublicApi('https://fishing.example.workers.dev',stale).readMonth(boat('1976'),'2026-10',signal())).status).toBe('API_UNAVAILABLE');
});

test('only one shared retry follows a server-issued busy hint, with cancellation during the wait',async()=>{
  vi.useFakeTimers();
  try {
    const busy={status:'API_BUSY',retryAfterMs:1000,events:[],stop:false};
    const success=parsePublicMonth(page(card()+card('2171','124')),host,'2026-10',at());
    for(const last of [success,busy]) {
      const request=vi.fn<typeof fetch>().mockImplementationOnce(async()=>Response.json(busy)).mockImplementation(async()=>Response.json(last));
      const provider=new Sunsang24PublicApi('https://fishing.example.workers.dev',request);
      const shared=signal(),reads=['1976','2171'].map(id=>provider.readMonth(boat(id),'2026-10',shared));
      await vi.advanceTimersByTimeAsync(999);
      expect(request).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(251);
      expect((await Promise.all(reads)).map(r=>r.status)).toEqual([last.status,last.status]);
      expect(request).toHaveBeenCalledTimes(2);
    }
    const request=vi.fn<typeof fetch>(async()=>Response.json(busy)),controller=new AbortController();
    const read=new Sunsang24PublicApi('https://fishing.example.workers.dev',request).readMonth(boat('1976'),'2026-10',controller.signal);
    const aborted=expect(read).rejects.toMatchObject({name:'AbortError'});
    await vi.advanceTimersByTimeAsync(500);
    controller.abort();
    await vi.advanceTimersByTimeAsync(1000);
    await aborted;
    expect(request).toHaveBeenCalledTimes(1);
  } finally {vi.useRealTimers();}
});
test('legacy IDs remain mapped; unresolved names do not trigger any guessed request',async()=>{
  expect(publicRouteForBoat('external:c4ebfacb32593d90a212')?.host).toBe('doublek.sunsang24.com');
  const request=vi.fn<typeof fetch>();expect((await new Sunsang24PublicApi('https://fishing.example.workers.dev',request).readMonth(boat('2068'),'2026-10',signal())).status).toBe('UNSUPPORTED_SOURCE');expect(request).not.toHaveBeenCalled();
  for(const route of SUNSANG_PUBLIC_ROUTES.values()) expect(route.host).toMatch(/^[a-z0-9-]+\.sunsang24\.com$/);
});
test('legacy linked vessel preserves its saved UID and current calendar link',async()=>{
  const legacy=defaultFleet().boats.find(b=>b.uid==='external:c4ebfacb32593d90a212')!;
  const request=vi.fn<typeof fetch>(async()=>Response.json(parsePublicMonth(page(card('1867')),'doublek.sunsang24.com','2026-10',at())));
  const result=await new Sunsang24PublicApi('https://fishing.example.workers.dev',request).readMonth(legacy,'2026-10',signal());
  expect(result.status).toBe('ALLOWED_READABLE');expect(result.events[0].uid).toBe(legacy.uid);expect(result.events[0].reservationUrl).toContain('ship_no=1867');
});
test.each(['TIMEOUT','NETWORK_OR_CORS','HTTP_ERROR'] as const)('public %s does not stop other vessels',async status=>{
  const request=vi.fn<typeof fetch>(async()=>{if(status==='TIMEOUT') throw new DOMException('timeout','TimeoutError');if(status==='NETWORK_OR_CORS') throw new TypeError('network');return new Response('',{status:503});});
  const result=await new Sunsang24PublicService(new Memory(),request).query('1976','2026-10');expect(result.status).toBe(status);expect(result.stop).toBe(false);expect(result.events).toEqual([]);
});
test('public worker path rejects arbitrary hosts, unknown ships, duplicate params, and routes separately',async()=>{
  const fetch=vi.fn(async()=>Response.json({status:'test'})),idFromName=vi.fn((x:string)=>x),env={ALLOWED_ORIGIN:'https://plabene.github.io',MONTHLY:{idFromName,get:()=>({fetch})}} as never;
  for(const suffix of ['ship=1&month=2026-10&fresh=1','ship=1976&month=2026-10&fresh=1&url=https://evil.test','ship=1976&ship=1530&month=2026-10&fresh=1']) expect((await handleRequest(new Request('https://worker/v1/sunsang24/public-month?'+suffix),env)).status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();const good=await handleRequest(new Request('https://worker/v1/sunsang24/public-month?ship=1976&month=2026-10&fresh=1'),env);
  expect(good.headers.get('Cache-Control')).toBe('no-store');expect(idFromName).toHaveBeenCalledWith('sunsang24-public-v1');
});
test('default fetch keeps the runtime receiver instead of binding to the service instance',async()=>{
  const original=globalThis.fetch;
  globalThis.fetch=function(this:unknown,input:RequestInfo|URL) {
    expect(this===undefined || this===globalThis).toBe(true);
    return Promise.resolve(String(input).endsWith('robots.txt')?response('User-agent: *\nAllow: /'):response(page()));
  } as typeof fetch;
  try {expect((await new Sunsang24PublicService(new Memory()).query('1976','2026-10')).status).toBe('ALLOWED_READABLE');}
  finally {globalThis.fetch=original;}
});

test('public catalog caches identity metadata only; a later seat query still reads the origin',async()=>{
  const store=new Memory(),html=page(card('903'))+'<div class="col-xs-6">오시는길 : 전북 군산시</div>',request=vi.fn<typeof fetch>(async input=>String(input).endsWith('robots.txt')?response('User-agent: *\nAllow: /'):response(html));
  const service=new Sunsang24PublicService(store,request),first=await service.catalog('blackpink.sunsang24.com');
  expect(first).toMatchObject({status:'OK',cached:false,boats:[{shipId:'903',province:'전북특별자치도',local:'군산'}]});
  expect(await service.catalog('blackpink.sunsang24.com')).toMatchObject({status:'OK',cached:true});expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.stringify([...store.data])).not.toMatch(/remaining|예약자|버릴/);
  expect((await service.query('903','2026-10')).status).toBe('ALLOWED_READABLE');expect(request).toHaveBeenCalledTimes(3);
  expect((await service.catalog('api.sunsang24.com')).status).toBe('UNAVAILABLE');expect(request).toHaveBeenCalledTimes(3);
});
test('large fleet public calendars are bounded at 12 MB instead of rejecting legitimate 4 MB pages',async()=>{
  const large=page(card())+'<!--'+' '.repeat(4000001)+'-->',request=vi.fn<typeof fetch>(async input=>String(input).endsWith('robots.txt')?response('User-agent: *\nAllow: /'):response(large));
  expect((await new Sunsang24PublicService(new Memory(),request).query('1976','2026-10')).status).toBe('ALLOWED_READABLE');
});
test('catalog worker validates fixed hosts, duplicate params and CORS',async()=>{
  const fetch=vi.fn(async()=>Response.json({status:'OK'})),env={ALLOWED_ORIGIN:'https://plabene.github.io',MONTHLY:{idFromName:(x:string)=>x,get:()=>({fetch})}} as never;
  for(const suffix of ['host=api.sunsang24.com','host=blackpink.sunsang24.com&host=gosu.sunsang24.com','host=blackpink.sunsang24.com&url=https://evil.test']) expect((await handleRequest(new Request('https://worker/v1/sunsang24/catalog?'+suffix),env)).status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();expect((await handleRequest(new Request('https://worker/v1/sunsang24/catalog?host=blackpink.sunsang24.com'),env)).status).toBe(200);
});

test('catalog retries a transient upstream 503 once but never retries an access restriction',async()=>{
  const html=page(card('903'))+'<div class="col-xs-6">오시는길 : 전북 군산시</div>';
  for(const status of [503,403]) {
    let reads=0;
    const request=vi.fn<typeof fetch>(async input=>String(input).endsWith('robots.txt')?response('User-agent: *\nAllow: /'):++reads===1?new Response('',{status}):response(html));
    const result=await new Sunsang24PublicService(new Memory(),request).catalog('blackpink.sunsang24.com');
    expect(result.status).toBe(status===503?'OK':'UNAVAILABLE');expect(reads).toBe(status===503?2:1);
  }
});
