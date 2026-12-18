import {koreaDay,registrationDay} from './dashboard-utils.mjs';
const day=d=>d.toISOString().slice(0,10);
const date=s=>new Date(s+'T00:00:00Z');
const shift=(s,n)=>{const d=date(s);d.setUTCDate(d.getUTCDate()+n);return day(d)};
const month=(s,n)=>{const d=date(s);return day(new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+n,1)))};
export function period(mode,today,start,end){
 let a,b,c,d,label;
 if(mode==='이번 달'||mode==='지난 달'){a=month(today,mode==='이번 달'?0:-1);b=shift(month(a,1),-1);c=month(a,-1);d=shift(a,-1);label='전월'}
 else if(mode==='최근 3개월'){a=month(today,-2);b=shift(month(today,1),-1);c=month(a,-3);d=shift(a,-1);label='직전 3개월'}
 else if(mode==='올해'){a=today.slice(0,4)+'-01-01';b=today;const y=Number(today.slice(0,4))-1;c=y+'-01-01';const last=day(new Date(Date.UTC(y,Number(today.slice(5,7)),0)));d=y+today.slice(4);if(d>last)d=last;label='전년 동일 기간'}
 else{a=start;b=end;if(!/^\d{4}-\d{2}-\d{2}$/.test(a||'')||!/^\d{4}-\d{2}-\d{2}$/.test(b||'')||!Number.isFinite(+date(a))||!Number.isFinite(+date(b))||day(date(a))!==a||day(date(b))!==b||a>b)throw new Error('시작일과 종료일을 확인하세요.');const days=Math.round((date(b)-date(a))/86400000)+1;d=shift(a,-1);c=shift(a,-days);label='직전 동일 기간'}
 return {start:a,end:b,previousStart:c,previousEnd:d,label};
}
export function calculate(records,settings,p,today){
 const customers=records.filter(r=>r.kind==='customer'&&!r.deleted_at),customerMap=new Map(customers.map(c=>[c.id,c]));
 const rows=records.filter(r=>!r.deleted_at&&customerMap.has(r.customer_id));
 const cases=rows.filter(r=>r.kind==='case'),caseMap=new Map(cases.map(c=>[c.id,c]));
 const notes=rows.filter(r=>r.kind==='consultation'),contracts=rows.filter(r=>r.kind==='contract'&&['active','delivered'].includes(r.status)),delivered=contracts.filter(r=>r.status==='delivered');
 const extraProgress=customers.flatMap(c=>['test_drive','quote'].flatMap(key=>{const entry=c.consultation_checklist?.[key];return entry?.done&&!entry.legacy?[{customer_id:c.id,case_id:entry.case_id,date:entry.date,[key]:true,test_model:entry.model,quote_model:entry.model}]:[]}));
 const progressNotes=[...notes,...extraProgress];
 const inside=(d,a=p.start,b=p.end)=>Boolean(d)&&d>=a&&d<=b;
 const counters=(a,b)=>[customers.filter(c=>inside(registrationDay(c),a,b)).length,notes.filter(n=>inside(koreaDay(n.created_at),a,b)).length,progressNotes.filter(n=>n.test_drive&&inside(n.date,a,b)).length,progressNotes.filter(n=>n.quote&&inside(n.date,a,b)).length,contracts.filter(c=>inside(c.contract_date,a,b)).length,delivered.filter(c=>inside(c.delivery_date,a,b)).length];
 const contractCases=new Map(),contractCustomers=new Map();
 for(const c of contracts){if(!c.contract_date||c.contract_date>today)continue;for(const [map,key] of [[contractCases,c.case_id],[contractCustomers,c.customer_id]]){if(!map.has(key))map.set(key,[]);map.get(key).push(c)}}
 const cohort=customers.filter(c=>inside(koreaDay(c.created_at)));
 const convertedCustomer=c=>(contractCustomers.get(c.id)||[]).some(t=>t.contract_date>=koreaDay(c.created_at));
 const stages=[{label:'신규고객 → 계약',total:cohort.length,converted:cohort.filter(convertedCustomer).length,unit:'명'}];
 for(const [label,test] of [['상담 → 계약',n=>true],['시승완료 → 계약',n=>n.test_drive],['견적완료 → 계약',n=>n.quote]]){
  const reached=new Map();for(const n of label==='상담 → 계약'?notes:progressNotes){const when=label==='상담 → 계약'?koreaDay(n.created_at):n.date;if(test(n)&&inside(when)&&caseMap.has(n.case_id)&&(!reached.has(n.case_id)||when<reached.get(n.case_id)))reached.set(n.case_id,when)}
  stages.push({label,total:reached.size,converted:[...reached].filter(([id,when])=>(contractCases.get(id)||[]).some(c=>c.contract_date>=when)).length,unit:'구매 건'});
 }
 const months=new Map();for(let m=month(p.start,0);m<=p.end;m=month(m,1))months.set(m.slice(0,7),{month:m.slice(0,7),values:[0,0,0]});
 for(const [items,key,index] of [[customers,'created_at',0],[contracts,'contract_date',1],[delivered,'delivery_date',2]])for(const r of items){const d=key==='created_at'?registrationDay(r):r[key];if(inside(d))months.get(d.slice(0,7)).values[index]++}
 const models=new Map((settings.models||[]).map(m=>[m,[0,0,0,0,0]]));
 const increment=(m,i)=>{m=m||'차종 미기록';if(!models.has(m))models.set(m,[0,0,0,0,0]);models.get(m)[i]++};
 for(const c of cases)if(inside(koreaDay(c.created_at)))for(const m of new Set([c.model,c.model2].filter(Boolean)))increment(m,0);
 for(const n of progressNotes)if(inside(n.date)){if(n.test_drive)increment(n.test_model,1);if(n.quote)increment(n.quote_model||'',2)}
 for(const c of contracts){if(inside(c.contract_date))increment(c.model,3);if(c.status==='delivered'&&inside(c.delivery_date))increment(c.model,4)}
 const source=c=>c.source==='SNS'?(c.sns||'SNS · 미분류'):(c.source||'미기록');
 const sources=new Map();for(const name of settings.sources||[]){if(name==='SNS'){for(const sub of settings.sns||[])sources.set(sub,[0,0,0])}else sources.set(name,[0,0,0])}
 for(const c of cohort){const name=source(c);if(!sources.has(name))sources.set(name,[0,0,0]);const v=sources.get(name);v[0]++;if(convertedCustomer(c))v[1]++;if((contractCustomers.get(c.id)||[]).some(t=>t.status==='delivered'&&t.delivery_date>=koreaDay(c.created_at)&&t.delivery_date<=today))v[2]++}
 return {current:counters(p.start,p.end),previous:counters(p.previousStart,p.previousEnd),stages,months:[...months.values()],models:[...models],sources:[...sources],pending:records.some(r=>r.pending)};
}
