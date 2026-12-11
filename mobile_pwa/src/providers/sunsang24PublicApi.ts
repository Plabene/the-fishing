import {dateOnly,type Boat} from '../models';
import type {AvailabilityProvider,ProviderResult} from '../provider';
import {apiOrigin,requestJson,validateApiResult} from './thefishingApi';
import {sunsangListing} from '../platforms';
import {publicRouteForBoat,SUNSANG_PUBLIC_UNMAPPED} from '../sunsang24PublicRoutes';

const unavailable=(message:string,status:ProviderResult['status']='API_UNAVAILABLE'):ProviderResult=>({status,message,events:[],source:'api',stage:'api',stop:false});
const REQUEST_TIMEOUT_MS=45000;
const PAGE_TIMEOUT_MS=75000;

function waitForRetry(ms:number,signal:AbortSignal):Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);reject(signal.reason);};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);
    signal.addEventListener('abort',abort,{once:true});
  });
}

/** A new instance per query button. Sibling vessels share one fresh homepage response in that run. */
export class Sunsang24PublicApi implements AvailabilityProvider {
  private pages=new Map<string,Promise<{data:Record<string,unknown>;byShip:Map<string,object[]>}>>();
  constructor(private origin:string,private request:typeof fetch=(...args)=>fetch(...args)) {}
  private async readPage(host:string,shipId:string,month:string,signal:AbortSignal) {
    const url=`${apiOrigin(this.origin)}/v1/sunsang24/public-month?ship=${shipId}&month=${month}&fresh=1&host=${host}`;
    const deadline=Date.now()+PAGE_TIMEOUT_MS;
    const querySignal=AbortSignal.any([signal,AbortSignal.timeout(PAGE_TIMEOUT_MS)]);
    const read=async()=>await requestJson(this.request,url,AbortSignal.any([querySignal,AbortSignal.timeout(REQUEST_TIMEOUT_MS)])) as Record<string,unknown>;
    let data=await read();
    const wait=data?.retryAfterMs;
    if(data?.status==='API_BUSY' && typeof wait==='number' && Number.isInteger(wait) && wait>=250 && wait<=60000) {
      const delay=wait+Math.floor(Math.random()*250);
      if(Date.now()+delay+1000<deadline) {
        await waitForRetry(delay,querySignal);
        data=await read();
      }
    }
    const byShip=new Map<string,object[]>();
    if(data?.status==='ALLOWED_READABLE') {
      if(data.host!==host || data.month!==month || !Array.isArray(data.shipIds) || data.shipIds.length>300 || !Array.isArray(data.events) || data.events.length>2000 || data.shipIds.some(id=>typeof id!=='string' || !/^[1-9]\d{0,9}$/.test(id))) throw new Error('요청한 공개 예약표와 응답이 다릅니다.');
      if(data.fresh!==true || data.cached===true) throw new Error('새 원본 조회가 아닙니다.');
      for(const event of data.events) {
        if(typeof event?.uid!=='string') continue;
        const group=byShip.get(event.uid) || [];
        group.push(event);
        byShip.set(event.uid,group);
      }
    }
    return {data,byShip};
  }
  async readMonth(boat:Boat,month:string,signal:AbortSignal):Promise<ProviderResult> {
    signal.throwIfAborted();
    const route=publicRouteForBoat(boat.uid),listing=sunsangListing(boat.uid);
    if(!route || !listing) return unavailable(SUNSANG_PUBLIC_UNMAPPED,'UNSUPPORTED_SOURCE');
    if(!this.origin) return unavailable('조회 API를 먼저 연결하세요.','API_NOT_CONFIGURED');
    if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return unavailable('조회 월을 확인하세요.','PARSER_UNSUPPORTED');
    try {
      const key=`${route.host}:${month}`;
      if(!this.pages.has(key)) this.pages.set(key,this.readPage(route.host,listing.shipId,month,signal));
      const {data,byShip}=await this.pages.get(key)!;
      signal.throwIfAborted();
      if(data?.status==='ALLOWED_READABLE') {
        if(Array.isArray(data.shipFailures)) {const failed=data.shipFailures.find(f=>f?.shipId===listing.shipId);if(failed) return {...unavailable(`이 선박의 일정 검증 실패: ${String(failed.message).slice(0,160)}`,'PARSER_UNSUPPORTED'),stage:'calendar',httpStatus:200};}
        if(!(data.shipIds as string[]).includes(listing.shipId)) return unavailable('공개 예약표에서 이 선박의 해당 월 일정을 확인하지 못했습니다. 공식 페이지에서 확인하세요.','UNVERIFIED');
      }
      const rows=byShip.get(`sunsang24:ship:${listing.shipId}`) || [];
      const result=validateApiResult({...data,events:rows.map(e=>({...e,uid:boat.uid}))},boat,month);
      if(result.status==='ALLOWED_READABLE') {
        const unpublished=Array.isArray(data.unpublishedDates)?new Set(data.unpublishedDates.filter(d=>d?.shipId===listing.shipId && dateOnly(d.date)?.startsWith(month+'-')).map(d=>d.date)).size:0;
        if(unpublished) result.message+=` · 원본 일정 미등록 ${unpublished}일 (잔여석 미제공)`;
      }
      return result;
    } catch(error) {if(signal.aborted) throw error;return unavailable(`선상24 조회 실패: ${error instanceof Error?error.message:'응답 확인 불가'}`,error instanceof Error && /timeout|abort/i.test(error.name)?'TIMEOUT':error instanceof TypeError?'NETWORK_OR_CORS':'API_UNAVAILABLE');}
  }
}
