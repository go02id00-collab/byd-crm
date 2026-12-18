export function koreaDay(value){if(!value)return '';const d=new Date(value);if(Number.isNaN(d.getTime()))return '';return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);}
export function calendarDays(month){const [y,m]=month.split('-').map(Number),offset=new Date(Date.UTC(y,m-1,1)).getUTCDay(),days=new Date(Date.UTC(y,m,0)).getUTCDate();return [...Array(offset).fill(null),...Array.from({length:days},(_,i)=>`${month}-${String(i+1).padStart(2,'0')}`)];}
export const registrationDay=c=>c.registration_date||koreaDay(c.created_at);
export function registrations(records,day){return records.filter(c=>c.kind==='customer'&&!c.deleted_at&&registrationDay(c)===day);}
export function consultingCount(records){const active=new Set(records.filter(c=>c.kind==='customer'&&!c.deleted_at).map(c=>c.id));return records.filter(c=>c.kind==='case'&&c.status==='상담중'&&active.has(c.customer_id)).length;}

export function activeSchedules(records,includeCompleted=false,today=koreaDay(new Date())){const active=new Set(records.filter(c=>c.kind==='customer'&&!c.deleted_at).map(c=>c.id));return records.filter(s=>s.kind==='schedule'&&(!s.google_origin||(s.google_due_missing===false&&s.date&&s.date>=today))&&(!s.customer_id||active.has(s.customer_id))&&!s.deleted_at&&!s.google_deleted&&(includeCompleted||(!s.completed&&s.google_completion!=='completed'))).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))||String(b.time||'').localeCompare(String(a.time||''))||String(b.created_at||'').localeCompare(String(a.created_at||'')));}

export function nearestSchedules(records,today){return activeSchedules(records,false,today).sort((a,b)=>{const pastA=a.date<today,pastB=b.date<today;if(pastA!==pastB)return pastA?1:-1;return (pastA?b.date.localeCompare(a.date):a.date.localeCompare(b.date))||String(a.time||'').localeCompare(String(b.time||''))||String(a.id).localeCompare(String(b.id));});}

// Date-only UTC arithmetic avoids daylight-saving and device timezone offsets.
export function dayCountdown(date,today){const days=Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000);return {days,label:days<0?`D+${-days}`:days===0?'D-DAY':`D-${days}`,tone:days<0?'overdue':days===0?'due-today':'upcoming'};}
export function dashboardTasks(records,today){const active=new Set(records.filter(c=>c.kind==='customer'&&!c.deleted_at).map(c=>c.id));return records.filter(s=>s.kind==='schedule'&&s.target==='tasks'&&!s.work_type&&!s.deleted_at&&!s.google_deleted&&!s.completed&&s.google_completion!=='completed'&&/^\d{4}-\d{2}-\d{2}$/.test(s.date||'')&&(!s.customer_id||active.has(s.customer_id))&&(!s.google_origin||(s.google_due_missing===false))).sort((a,b)=>a.date.localeCompare(b.date)||String(a.created_at||'').localeCompare(String(b.created_at||''))||String(a.id).localeCompare(String(b.id)));}
export function calendarItems(schedules,day){const items=schedules.filter(s=>s.date===day),work=items.filter(s=>s.work_type),normal=items.filter(s=>!s.work_type).sort((a,b)=>Number(!['contract_date','expected_transport','expected_registration','expected_delivery','cancel_date'].includes(a.contract_milestone))-Number(!['contract_date','expected_transport','expected_registration','expected_delivery','cancel_date'].includes(b.contract_milestone))||String(a.time||'').localeCompare(String(b.time||''))||String(a.id).localeCompare(String(b.id)));return {work,visible:normal.slice(0,2),remaining:Math.max(0,normal.length-2),total:items.length};}

export function taskCompletionDay(s){return s.target==='tasks'&&(s.completed||s.google_completion==='completed')?koreaDay(s.completed_at):'';}
export function isOverdueTask(s,today){return s.target==='tasks'&&!s.deleted_at&&!s.google_deleted&&!s.completed&&s.google_completion!=='completed'&&!!s.date&&s.date<today;}
function cancellationCalendarEvents(records,customers){
 return records.filter(t=>t.kind==='contract'&&t.status==='cancelled'&&!t.deleted_at&&customers.has(t.customer_id)&&/^\d{4}-\d{2}-\d{2}$/.test(t.cancel_date||'')).map(t=>({
  id:t.id+':cancel_date',contract_id:t.id,customer_id:t.customer_id,target:'calendar',date:t.cancel_date,contract_milestone:'cancel_date',
  content:[customers.get(t.customer_id).name,t.model,'해약'].filter(Boolean).join(' · ')
 }));
}
export function calendarSchedules(records,today){const customers=new Map(records.filter(c=>c.kind==='customer'&&!c.deleted_at).map(c=>[c.id,c]));const completed=records.filter(s=>s.kind==='schedule'&&!s.deleted_at&&!s.google_deleted&&(!s.customer_id||customers.has(s.customer_id))&&taskCompletionDay(s));const schedules=[...new Map([...activeSchedules(records,true,today),...dashboardTasks(records,today),...completed].map(s=>[s.id,s])).values()].filter(s=>!s.contract_milestone||['contract_date','expected_delivery'].includes(s.contract_milestone)).map(s=>taskCompletionDay(s)?{...s,scheduled_date:s.date,date:taskCompletionDay(s)}:s);return [...schedules,...cancellationCalendarEvents(records,customers)];}

export function todayAgenda(records,today){return calendarSchedules(records,today).filter(s=>s.date===today&&['calendar','tasks'].includes(s.target)).sort((a,b)=>Number(!!(a.completed||a.google_completion==='completed'))-Number(!!(b.completed||b.google_completion==='completed'))||String(a.time||'').localeCompare(String(b.time||''))||String(a.id).localeCompare(String(b.id)));}

export function caseDisplayStatus(records,p){if(!p)return '상담중';const contracts=records.filter(r=>r.kind==='contract'&&r.case_id===p.id).sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')));if(contracts.some(t=>t.status==='active'))return '계약';if(contracts.some(t=>t.status==='delivered'))return '출고';if(contracts[0]?.status==='cancelled')return '해약';return p.status||'상담중';}

export function cancellationHistory(records,caseId=null,customerId=null){return records.filter(r=>r.kind==='contract'&&r.status==='cancelled'&&(!caseId||r.case_id===caseId)&&(!customerId||r.customer_id===customerId)).map(t=>({id:t.id,case_id:t.case_id,customer_id:t.customer_id,date:t.cancel_date,created_at:t.created_at,content:'해약 · '+(t.model||'')+' · '+(t.cancel_reason||''),cancelledHistory:true}));}

export function isDeliveredCustomer(records,customerId){return records.some(r=>r.kind==='contract'&&r.customer_id===customerId&&r.status==='delivered');}
export function customerAddress(c){const postal=c.postal_code||c.zip_code||c.postcode||'',base=c.address||c.base_address||c.address1||'',detail=c.detail_address||c.address_detail||c.address2||'';return [(postal&&!base.includes(postal)?'('+postal+')':''),base,detail&&!base.includes(detail)?detail:''].filter(Boolean).join(' ')||'미등록';}

export function contractCalendarEvents(records){
 const customers=new Map(records.filter(r=>r.kind==='customer'&&!r.deleted_at).map(c=>[c.id,c]));
 const fields=[['contract_date','계약'],['expected_transport','탁송예정'],['expected_allocation','차량배정'],['expected_payment','대금입금'],['expected_registration','차량등록'],['expected_delivery','출고예정']];
 return records.filter(t=>t.kind==='contract'&&!t.deleted_at&&t.status==='active'&&customers.has(t.customer_id)).flatMap(t=>fields.filter(([key])=>/^\d{4}-\d{2}-\d{2}$/.test(t[key]||'')).map(([key,label])=>{const c=customers.get(t.customer_id);return {id:t.id+':'+key,contractId:t.id,customerId:c.id,name:c.name,model:t.model||'',trim:t.trim||'',key,label,date:t[key],time:t[key+'_time']||'',memo:t[key+'_memo']||'',color:c.contract_calendar_color||'#64748b'};})).sort((a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time)||a.id.localeCompare(b.id));
}

export function contractCalendarMonths(today){const current=today.slice(0,7),[y,m]=current.split('-').map(Number);return [current,new Date(Date.UTC(y,m,1)).toISOString().slice(0,7)];}
export function contractCalendarVisibleMonth(month,today){const allowed=contractCalendarMonths(today);return allowed.includes(month)?month:allowed[0];}

// Group only the same contract and day so each badge keeps a unique detail link.
export function groupedContractCalendarEvents(records){const groups=new Map();for(const event of contractCalendarEvents(records)){const key=event.contractId+':'+event.date;const group=groups.get(key);if(group){group.labels.push(event.label);group.labels.sort((a,b)=>['계약','탁송예정','차량배정','대금입금','차량등록','출고예정'].indexOf(a)-['계약','탁송예정','차량배정','대금입금','차량등록','출고예정'].indexOf(b));group.label=group.labels.join('/');group.time=[...new Set([group.time,event.time].filter(Boolean))].join(' · ');group.memo=[...new Set([group.memo,event.memo].filter(Boolean))].join(' · ');}else groups.set(key,{...event,labels:[event.label]});}return [...groups.values()];}

// Completed sales activity is counted by its business date in the current Korean month.
export function monthlySalesSummary(records,today){
 const month=today.slice(0,7),inMonth=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')&&value.slice(0,7)===month&&value<=today;
 const customers=records.filter(r=>r.kind==='customer'&&!r.deleted_at),ids=new Set(customers.map(c=>c.id));
 const rows=records.filter(r=>!r.deleted_at&&ids.has(r.customer_id));
 const contracts=rows.filter(r=>r.kind==='contract'&&['active','delivered'].includes(r.status));
 return [customers.filter(c=>inMonth(registrationDay(c))).length,rows.filter(r=>r.kind==='consultation'&&inMonth(r.date)).length,contracts.filter(t=>inMonth(t.contract_date)).length,contracts.filter(t=>t.status==='delivered'&&inMonth(t.delivery_date)).length];
}

export function registrantFromCustomer(c){
 return {registrant_name:c.name||'',registrant_phone:c.phone||'',registrant_email:c.email||'',registrant_address:customerAddress(c)==='미등록'?'':customerAddress(c)};
}
export function registrantMatchesCustomer(t,c){const fields=registrantFromCustomer(c);return !!fields.registrant_name&&Object.entries(fields).every(([key,value])=>(t[key]||'')===value);}
