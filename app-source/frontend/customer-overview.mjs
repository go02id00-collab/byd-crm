const monthIndex=(y,m)=>Number(y)*12+Number(m)-1;
const unknown=new Set(['','미정','미확인','미기록','확인중','확인필요','모름']);
export function timingBucket(value,reference,today){
 const raw=String(value||'').trim(),text=raw.replace(/\s+/g,'');
 if(unknown.has(text))return '미정';
 const base=/^(\d{4})-(\d{2})/.exec(reference||today),now=/^(\d{4})-(\d{2})/.exec(today||'');
 if(!base||!now)return '기타';
 const origin=monthIndex(base[1],base[2]),current=monthIndex(now[1],now[2]);let target=null;
 if(/^(이번달|금월|이달|당월)(중|초|중순|말|예정|구매예정)?$/.test(text))target=origin;
 else if(/^(다음달|내달|익월)(중|초|중순|말|예정|구매예정)?$/.test(text))target=origin+1;
 else {
  const ymd=/^(\d{4})[-./](\d{1,2})(?:[-./](\d{1,2}))?\.?$/.exec(text);
  const ko=/^(?:(\d{4})년)?(\d{1,2})월(?:\d{1,2}일|초|중순|말|중)?(?:예정)?$/.exec(text);
  const parts=ymd||ko;
  if(parts&&+parts[2]>=1&&+parts[2]<=12){
   let year=parts[1]?+parts[1]:+base[1];
   if(!parts[1]&&+parts[2]<+base[2])year++;
   target=monthIndex(year,parts[2]);
  }
 }
 return target===current?'이번 달':target===current+1?'다음 달':target==null?'미정':'기타';
}
export function overviewProgress(n){
 if(!n)return '미기록';
 const v=n.intake||{}, p=v.progress;
 const drive=n.test_drive||v.drive==='완료',quote=n.quote||v.estimate==='제공';
 if(p==='보류'||p==='종료')return p;
 if(p==='고객 답변 대기')return quote?'견적 후 답변 대기':'고객 답변 대기';
 if(v.drive==='예약')return '시승 예약';
 if(quote)return '견적 완료';
 if(drive)return '시승 완료';
 if(v.stage==='구매 결정')return '구매 결정';
 if(p==='진행 중')return '진행 중';
 if(v.stage==='첫 상담'||v.stages?.includes('첫 상담'))return '첫 상담 완료';
 return '미기록';
}
export function nextContactTask(tasks,customerId,caseId){
 return tasks.find(t=>{
  if(t.customer_id!==customerId||(t.case_id&&t.case_id!==caseId))return false;
  const text=[t.content,t.title,t.google_title].filter(Boolean).join(' ');
  if(/(?:연락|문자|전화|수신)\s*(?:금지|거부|하지\s*않|하지\s*말)|고객(?:이|님이)\s*먼저/.test(text))return false;
  return /연락|통화|전화|문자|콜백|회신|재안내/.test(text);
 })||null;
}

export function compareOverviewPriority(a,b){
 return Number(!!b.c.hot_customer)-Number(!!a.c.hot_customer)||
  Number(b.p?.status==='상담중')-Number(a.p?.status==='상담중')||
  Number(!a.due)-Number(!b.due)||
  (a.due||'').localeCompare(b.due||'');
}
