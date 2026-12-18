export function contractMemos(r,fallback=''){return r.contract_memos?.map(x=>({...x}))||((r.contract_memo??fallback)?[{id:'legacy',date:'',content:r.contract_memo??fallback}]:[]);}
export function contractChecks(r){
 if(r.contract_check_items!==undefined)return r.contract_check_items.map(x=>({...x}));
 const old=r.checklist||{},mapping={'차량 배정':'차량배정','보험 가입':'보험가입여부'};
 const items=[['document','계약서 작성'],['deposit','계약금 확인'],['allocation','차량 배정'],['finance','금융 승인'],['balance','잔금 확인'],['insurance','보험 가입'],['registration','차량 등록'],['delivery','출고 완료']].map(([id,label])=>({id,label,completed_date:old[mapping[label]||label]||''}));
 for(const [id,label] of [['legacy_approval','품의서 작성'],['legacy_payment','인도금 입금']])if(label in old)items.push({id,label,completed_date:old[label]||''});return items;
}
export function contractProgress(r,key){if(r.contract_progress&&key in r.contract_progress)return r.contract_progress[key];return key==='allocation'?r.checklist?.['차량배정']||'':'';}
const DB_NAME='byd-crm-v1';
const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('byd-crm-sync'):null;
let peerRefresh=false;
if(channel)channel.onmessage=async()=>{if(!db||syncing){peerRefresh=true;return;}await reloadLocal();project();};
async function reloadLocal(){queue=await all('queue');attachments=await all('files');const saved=await read('meta','snapshot');if(saved){serverRecords=saved.records;settings=saved.settings;fileList=saved.files||[];generation=saved.generation||'initial';}}
let db;
export let serverRecords=[],records=[],queue=[],attachments=[],fileList=[],settings={},online=false,syncError='',conflict=null,generation='initial',generationBlocked=false;
let syncing=false;
export const id=()=>crypto.randomUUID?crypto.randomUUID():'10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(Number(c)^crypto.getRandomValues(new Uint8Array(1))[0]&15>>Number(c)/4).toString(16));
export const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const stamp=()=>new Date().toISOString();
export async function init(){
 db=await new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,1);req.onupgradeneeded=()=>{for(const name of ['meta','queue','files'])req.result.createObjectStore(name,{keyPath:'id'});};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
 const data=await read('meta','snapshot');serverRecords=data?.records||[];settings=data?.settings||{};fileList=data?.files||[];generation=data?.generation||'initial';
 queue=await all('queue');attachments=await all('files');project();
 window.addEventListener('online',()=>sync());document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync()});setInterval(()=>{if(!document.hidden)sync()},20000);
 return sync();
}
const read=(store,key)=>new Promise((resolve,reject)=>{const r=db.transaction(store).objectStore(store).get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
const all=store=>new Promise((resolve,reject)=>{const r=db.transaction(store).objectStore(store).getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
const transaction=(stores,fn)=>new Promise((resolve,reject)=>{const tx=db.transaction(stores,'readwrite');fn(tx);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('로컬 저장을 완료하지 못했습니다.'))});
function changed(){window.dispatchEvent(new CustomEvent('crmchange'));}
export function project(){
 records=structuredClone(serverRecords);
 const find=id=>records.find(r=>r.id===id);
 for(const op of [...queue].sort((a,b)=>a.order-b.order)){
  const previousSchedule=['schedule.update','schedule.delete','schedule.complete','delivery.task.save'].includes(op.action)?{...find(op.data.id)}:null;
  const d=op.data,now=op.created_at,operationDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));const newRecord=(kind,data)=>{const r={kind,created_at:now,updated_at:now,version:1,pending:true,...data};records.push(r);return r};
  const update=(r,data)=>{if(r)Object.assign(r,data,{version:r.version+1,updated_at:now,pending:true})};
  const activity=(cid,content,case_id,date=operationDay,extra={})=>newRecord('activity',{...extra,id:op.id+'-'+records.length,customer_id:cid,case_id,date,content});
  const timeline=(s,previous=null)=>{if(!s?.customer_id)return;const before=previous||s;let entries=records.filter(x=>x.kind==='activity'&&x.customer_id===s.customer_id&&x.schedule_id===s.id);if(!entries.length){const legacy=records.filter(x=>x.kind==='activity'&&x.customer_id===s.customer_id&&!x.schedule_id&&x.case_id===s.case_id&&x.date===before.date&&x.content===(before.target==='calendar'?'Google Calendar':'Google Tasks')+' · '+before.content);if(legacy.length===1)entries=legacy;}const status=s.deleted_at||s.google_deleted?'삭제':s.completed||s.google_completion==='completed'?'완료':previous?'예정':'등록',content=(['tasks','local'].includes(s.target)?'할 일':'일정')+' '+status+' · '+(s.time?s.time+' · ':'')+(s.title||s.google_title||s.content),values={schedule_id:s.id,schedule_status:status,date:s.date,content};if(entries.length)entries.forEach(x=>update(x,values));else activity(s.customer_id,content,s.case_id,s.date,{schedule_id:s.id,schedule_status:status});};
  const scheduled=(s,cid,case_id)=>{if(s){const r=newRecord('schedule',{...s,id:s.id||op.id+'-schedule',customer_id:cid,case_id,google_status:'pending'});if(cid)timeline(r);}};
  const contractCalendar=t=>{for(const [key,label] of Object.entries({contract_date:'계약일',expected_transport:'탁송예정일',expected_registration:'등록예정일',expected_delivery:'출고예정일',cancel_date:'해약일'})){const old=records.find(x=>x.kind==='schedule'&&x.contract_id===t.id&&x.contract_milestone===key),day=['contract_date','expected_delivery'].includes(key)&&t.status!=='cancelled'?t[key]:'',content=(find(t.customer_id)?.name||'')+' · '+(t.model||'')+' · '+({contract_date:'계약',expected_transport:'탁송',expected_registration:'등록',expected_delivery:'출고예정',cancel_date:'해약'}[key]),calendar_title=(key==='contract_date'?'📝 ':'🚗 ')+(find(t.customer_id)?.name||'')+' · '+(t.model||'')+(key==='contract_date'?' 계약':' 출고예정');if(!day){if(old&&!old.deleted_at){const before={...old};update(old,{deleted_at:now,google_status:'pending'});timeline(old,before);}continue;}if(old){if(old.deleted_at||old.date!==day||old.content!==content){const before={...old};update(old,{date:day,content,calendar_title,deleted_at:null,google_status:'pending'});timeline(old,before);}}else {const r=newRecord('schedule',{id:op.id+'-'+key,customer_id:t.customer_id,case_id:t.case_id,contract_id:t.id,contract_milestone:key,date:day,time:'',content,calendar_title,target:'calendar',google_status:'pending'});timeline(r);}}};
  if(op.action==='customer.create'){newRecord('customer',{...d,version:2});newRecord('case',{id:d.case_id,customer_id:d.id,model:d.model,trim:d.trim||'',model2:d.model2||'',trim2:d.trim2||'',color:d.color||'',interior_color:d.interior_color||'',purchase_method:d.purchase_method||'',purchase_date:d.purchase_date,purchase_timing:d.purchase_timing||'',status:'상담중'});activity(d.id,'고객등록',d.case_id);
   const f=d.initial_consultation;if(f){newRecord('consultation',{...f,case_id:d.case_id,customer_id:d.id,number:1});activity(d.id,'1차 상담',d.case_id,f.date,{consultation_id:f.id});for(const item of f.schedules||[])scheduled({...item,consultation_id:f.id},d.id,d.case_id);if(f.test_drive)activity(d.id,'시승완료 · '+f.test_model,d.case_id,f.date);if(f.quote)activity(d.id,'견적완료',d.case_id,f.date);}
  }
  if(op.action==='customer.update')update(find(d.id),d);
  if(op.action==='case.create'){newRecord('case',{...d,status:'상담중'});activity(d.customer_id,'추가 구매 상담 · '+d.model,d.id)}
  if(op.action==='case.update')update(find(d.id),d);
  if(['case.remove_interest','case.restore_interest'].includes(op.action))update(find(d.id),{interest_removed_at:op.action==='case.remove_interest'?now:''});
  if(op.action==='case.other_dealer_purchase'){
   const r=find(d.id);if(!r||r.other_dealer_purchase_date||!['상담중','가망고객','잠재고객'].includes(r.status))continue;
   update(r,{status:'잠재고객',other_dealer_purchase_date:operationDay});activity(r.customer_id,'타딜러 구매 · 잠재고객 전환',r.id);
  }
  if(op.action==='case.competitor_purchase'){
   const r=find(d.id);if(!r||r.competitor_purchase_date||!['상담중','가망고객','잠재고객'].includes(r.status))continue;
   update(r,{status:'잠재고객',competitor_purchase_date:operationDay});activity(r.customer_id,'타사차량 구매 · 잠재고객 전환',r.id);
  }
  if(op.action==='consultation.create'){
   const c=find(d.case_id);if(!c)continue;
   const number=records.filter(r=>r.kind==='consultation'&&r.case_id===c.id).length+1;
   if(d.intake?.timing)update(c,{purchase_timing:d.intake.timing.slice(0,100)});
   newRecord('consultation',{...d,number,customer_id:c.customer_id});activity(c.customer_id,number+'차 상담',c.id,d.date);scheduled(d.schedule,c.customer_id,c.id);for(const item of d.schedules||[])scheduled({...item,consultation_id:d.id},c.customer_id,c.id);
   if(d.test_drive)activity(c.customer_id,'시승완료 · '+d.test_model,c.id,d.date);if(d.quote)activity(c.customer_id,'견적완료',c.id,d.date);
  }
  if(op.action==='consultation.update'){const r=find(d.id);update(r,d);for(const item of records.filter(x=>x.kind==='activity'&&x.consultation_id===d.id))update(item,{date:d.date});}
  if(op.action==='consultation.delete')update(find(d.id),{deleted_at:now});
  if(op.action==='customer.checklist.custom'){const r=find(d.id);if(r){const old=r.custom_consultation_checks||[];update(r,{custom_consultation_checks:d.items.map((x,i)=>({text:x.text.trim(),done:x.done,date:x.done?(old[i]?.done?old[i].date:operationDay):''}))});}}
  if(op.action==='customer.checklist'){
   const r=find(d.id),c=find(d.case_id);if(!r||!c)continue;
   const items=structuredClone(r.consultation_checklist||{});
   for(const key of ['test_drive','quote'])if(!(key in items)){const n=records.filter(n=>n.kind==='consultation'&&n.customer_id===r.id&&!n.deleted_at&&n[key]).sort((a,b)=>b.date.localeCompare(a.date))[0];if(n)items[key]={done:true,date:n.date,case_id:n.case_id,model:n.test_model||'',legacy:true};}
   for(const key of d.key==='reset'?['vehicle','options','price','promotion','subsidy','finance','test_drive','quote']:[d.key]){const done=d.key==='reset'?false:d.done;if(items[key]?.done===done)continue;items[key]={done,date:done?operationDay:'',case_id:c.id,model:c.model||'',updated_at:now};}
   update(r,{consultation_checklist:items});
  }
  if(op.action==='consultation.check.complete'){const r=find(d.id);if(r?.consultation_checks?.[d.index]){const items=r.consultation_checks.map((x,i)=>i===d.index?{...x,done:true,completed_at:now}:x);update(r,{consultation_checks:items});}}
  if(op.action==='contract.create'){
   const c=find(d.case_id);if(!c)continue;newRecord('contract',{...d,customer_id:c.customer_id,model:c.model,trim:c.trim||'',color:c.color||'',purchase_method:c.purchase_method||'',contract_date:operationDay,status:'active',checklist:{},ownership:'보유중'});update(c,{status:'계약'});contractCalendar(find(d.id));activity(c.customer_id,records.some(x=>x.kind==='contract'&&x.case_id===c.id&&x.id!==d.id)?'재계약':'계약',c.id,operationDay,{contract_id:d.id});
  }
  if(op.action==='contract.update'){
   const r=find(d.id);if(r){if(d.memo_add||d.memo_edit){const entries=contractMemos(r,find(r.customer_id)?.memo||''),value=d.memo_add||d.memo_edit;if(d.memo_add)entries.push({id:value.id,date:operationDay,created_at:now,content:value.content.trim()});else{const entry=entries.find(x=>x.id===value.id);if(entry)Object.assign(entry,{content:value.content.trim(),updated_at:now});}Object.assign(r,{contract_memos:entries,contract_memo:entries.map(x=>x.content).join('\n\n')});}const old=contractChecks(r),items=d.contract_check_items?.map(x=>({id:x.id,label:x.label.trim(),completed_date:old.find(o=>o.id===x.id)?.completed_date||''})),archive=items?[...(r.archived_contract_checks||[]),...old.filter(x=>!items.some(i=>i.id===x.id)).map(x=>({...x,archived_at:now}))]:null;update(r,{...d,...(items?{contract_check_items:items,archived_contract_checks:archive}:{}),...(('price' in d||'discount' in d)?{net_price:(d.price??r.price)===''?'':String(Number(d.price??r.price??0)-Number(d.discount??r.discount??0))}:{}),...(d.vin!==undefined?{vin:d.vin.toUpperCase()}:{}),checklist:Object.fromEntries(Object.entries(d.checklist||r.checklist||{}).filter(([,v])=>v).map(([k])=>[k,r.checklist?.[k]||operationDay]))});contractCalendar(r);}
  }
  if(op.action==='contract.calendar.sync'){const r=find(d.id);if(r)contractCalendar(r);}
  if(op.action==='contract.progress'){const r=find(d.id);if(r)update(r,{contract_progress:{...r.contract_progress,[d.key]:d.done?(contractProgress(r,d.key)||operationDay):''}});}
  if(op.action==='contract.check.toggle'||op.action==='contract.check.reset'){const r=find(d.id);if(r)update(r,{contract_check_items:contractChecks(r).map(x=>op.action==='contract.check.reset'?{...x,completed_date:''}:x.id===d.item_id?{...x,completed_date:d.done?(x.completed_date||operationDay):''}:x)});}
  if(op.action==='contract.note.create'){const t=find(d.contract_id);if(t){newRecord('activity',{id:d.id,customer_id:t.customer_id,case_id:t.case_id,contract_id:t.id,contract_note:true,date:d.date,content:d.content});for(const item of d.schedules||[])scheduled({...item,contract_id:t.id,contract_note_id:d.id},t.customer_id,t.case_id);}}
  if(op.action==='contract.note.update')update(find(d.id),{date:d.date,content:d.content});
  if(op.action==='contract.note.delete')update(find(d.id),{deleted_at:now});
  const deliveryCare=t=>{const contents=['출고 감사 및 첫 만족도 확인','차량 사용법 및 충전 관련 불편사항 확인','1개월 만족도 확인','3개월 차량 사용 후기 확인','6개월 정기 고객관리','출고 1주년 감사 연락'];[3,7,30,90,180,365].forEach((offset,i)=>{const old=records.find(x=>x.delivery_auto&&x.contract_id===t.id&&x.care_number===i+1);if(old&&(old.deleted_at||old.google_deleted||old.completed||old.google_completion==='completed'))return;const day=new Date(t.delivery_date+'T00:00:00Z');day.setUTCDate(day.getUTCDate()+offset);const date=day.toISOString().slice(0,10),c=find(t.customer_id)||{},google_notes=['고객명: '+c.name,'차종: '+[t.model,t.trim].filter(Boolean).join(' '),'출고일: '+t.delivery_date,'관리차수: '+(i+1)+'차','관리내용: '+contents[i],'전화번호: '+(c.phone||'')].join('\n');if(old){if(old.delivery_date!==t.delivery_date)update(old,{date,delivery_date:t.delivery_date,google_notes,google_status:'pending'});}else newRecord('schedule',{id:op.id+'-care-'+(i+1),customer_id:t.customer_id,case_id:t.case_id,contract_id:t.id,delivery_task:true,delivery_auto:true,care_number:i+1,delivery_date:t.delivery_date,date,time:'',title:'🚗 '+c.name+' '+(i+1)+'차관리',content:contents[i],google_notes,target:'tasks',completed:false,google_status:'pending'});});};
  if(op.action==='contract.deliver'){
   const r=find(d.id);if(!r)continue;update(r,{status:'delivered',delivery_date:d.delivery_date||r.expected_delivery||operationDay});update(find(r.case_id),{status:'출고'});activity(r.customer_id,'출고완료 · '+r.model,r.case_id,operationDay,{contract_id:r.id});deliveryCare(r);
  }
  if(op.action==='delivery.task.save'){const r=find(d.id),t=find(d.contract_id);if(r)update(r,{...d,google_status:'local'});else if(t)newRecord('schedule',{...d,customer_id:t.customer_id,case_id:t.case_id,target:'local',delivery_task:true,google_status:'local'});}
  if(op.action==='delivery.update'){const r=find(d.id);if(r)update(r,{...d,delivery_history:[...(r.delivery_history||[]),{date:operationDay,action:'정정',before:{delivery_date:r.delivery_date,delivery_note:r.delivery_note||''}}]});}
  if(op.action==='delivery.update'&&find(d.id))deliveryCare(find(d.id));
  if(op.action==='delivery.revert'){const r=find(d.id);if(r){update(r,{status:'active',delivery_date:'',delivery_history:[...(r.delivery_history||[]),{date:operationDay,action:'출고완료 해제',delivery_date:r.delivery_date}]});update(find(r.case_id),{status:'계약'});activity(r.customer_id,'출고완료 해제',r.case_id,operationDay,{contract_id:r.id});}}
  if(op.action==='contract.cancel'){
   const r=find(d.id);if(!r)continue;update(r,{...d,status:'cancelled'});contractCalendar(r);update(find(r.case_id),{status:'잠재고객'});activity(r.customer_id,'계약 → 해약 · '+d.cancel_reason,r.case_id,d.cancel_date,{contract_id:r.id});
  }
  if(op.action==='vehicle.sell'){const r=find(d.id);update(r,{...d,ownership:'판매'});if(r)activity(r.customer_id,'차량 판매 · '+r.model,r.case_id,d.sale_date)}
  if(op.action==='aftercare.create'){
   const c=find(d.contract_id);if(!c)continue;newRecord('aftercare',{...d,customer_id:c.customer_id,case_id:c.case_id});activity(c.customer_id,d.content,c.case_id,d.date);scheduled(d.schedule,c.customer_id,c.case_id);for(const item of d.schedules||[])scheduled(item,c.customer_id,c.case_id);
  }
  if(op.action==='schedule.delete')update(find(d.id),{deleted_at:now,google_status:find(d.id)?.target==='local'?'local':'pending'});
  if(op.action==='schedule.update')update(find(d.id),{...d,...(find(d.id)?.delivery_auto?{title:d.content,google_title:null,...('completed' in d?{google_completion:d.completed?'completed':'needsAction'}:{})}:{}),google_status:find(d.id)?.target==='local'?'local':'pending'});
  if(op.action==='schedule.complete')update(find(d.id),{completed:true,completed_at:now,google_status:find(d.id)?.target==='local'?'local':'pending'});
  if(['schedule.update','schedule.delete','schedule.complete','delivery.task.save'].includes(op.action))timeline(find(d.id),previousSchedule);
  if(op.action==='work.bulk')for(let i=0;i<d.dates.length;i++)scheduled({id:d.ids[i],date:d.dates[i],content:d.work_type==='기타'?d.content:d.work_type,work_type:d.work_type,time:'',target:'calendar'},null,null);
  if(op.action==='schedule.create')scheduled(d,d.customer_id,d.case_id);
  if(op.action==='customer.trash')update(find(d.id),{deleted_at:now});
  if(op.action==='customer.restore')update(find(d.id),{deleted_at:null});
  if(op.action==='customer.purge')records=records.filter(r=>r.id!==d.id&&r.customer_id!==d.id);
 }
 changed();
}
export async function submit(action,data,version,files=[],waitForReceipt=false){
 if(waitForReceipt&&queue.some(x=>x.action===action&&x.data.id===data.id))throw new Error('이 상담에 아직 저장을 확인하지 못한 수정이 있습니다. 상단 동기화 상태를 확인해 주세요.');
 if(generationBlocked)throw new Error('복원된 서버에 다시 연결하기 전에는 저장할 수 없습니다. 설정의 동기화 안내를 확인하세요.');
 if(action==='customer.create'||action==='customer.update'){
  if(data.registration_date&&(!/^\d{4}-\d{2}-\d{2}$/.test(data.registration_date)||data.registration_date>today()))throw new Error('고객등록일을 확인하세요. 미래 날짜는 선택할 수 없습니다.');
  data.phone=(data.phone||'').replace(/\D/g,'');if(!/^01\d{8,9}$/.test(data.phone))throw new Error('올바른 휴대폰 번호를 입력하세요.');
  if(records.some(r=>r.kind==='customer'&&r.id!==data.id&&r.phone===data.phone))throw new Error('같은 휴대폰 번호의 고객이 있습니다. 휴지통도 확인하세요.');
 }
 if((action.startsWith('contract.note.')||(action==='contract.update'&&['contract_date','discount','registrant_type','contract_memo'].some(k=>k in data)))&&![2,3,4].includes(settings.contract_ui_version))throw new Error('계약관리 업데이트 적용을 위해 CRM 서버를 재시작한 뒤 동기화해 주세요.');
 if((['contract.progress','contract.check.toggle','contract.check.reset'].includes(action)||data.contract_check_items!==undefined)&&![3,4].includes(settings.contract_ui_version))throw new Error('최종 계약관리 업데이트를 적용하려면 CRM 서버를 재시작한 뒤 동기화해 주세요.');
 if(data.contract_check_items!==undefined){const items=data.contract_check_items;if(!Array.isArray(items)||items.length>40||new Set(items.map(x=>x.id)).size!==items.length||items.some(x=>!x.label?.trim()||x.label.length>200))throw new Error('체크 항목명을 확인하세요. 최대 40개까지 설정할 수 있습니다.');}
 if(['schedule.update','schedule.delete'].includes(action)&&records.find(r=>r.id===data.id)?.contract_milestone)throw new Error('계약 날짜 일정은 계약정보에서 날짜를 수정하거나 비워 주세요.');
 if((data.memo_add||data.memo_edit)&&settings.contract_memo_entries_version!==1)throw new Error('메모 업데이트 적용을 위해 서버를 재시작하고 동기화하세요.');
 if(action==='contract.update'&&data.expected_transport!==undefined&&settings.contract_transport_version!==1)throw new Error('탁송예정일 업데이트를 위해 서버를 재시작한 뒤 동기화해 주세요.');
 if(action==='contract.update'){
  if(data.vin!==undefined){data.vin=data.vin.toUpperCase();if(!/^[A-Z0-9]{0,17}$/.test(data.vin))throw new Error('차대번호는 영문·숫자 최대 17자리로 입력하세요.');}
  for(const k of ['price','discount'])if(data[k]!==undefined&&data[k]!==''&&(!/^\d+(\.\d+)?$/.test(String(data[k]))||!Number.isFinite(Number(data[k]))))throw new Error('차량가격과 할인금액을 확인하세요.');
  if(data.contract_memo?.length>1000)throw new Error('메모는 1,000자 이하로 입력하세요.');
 }
 if((action.startsWith('delivery.')||data.customer_grade!==undefined)&&![1,2].includes(settings.delivery_ui_version))throw new Error('출고관리 업데이트를 적용하려면 서버를 재시작하고 동기화하세요.');
 if(data.customer_grade!==undefined&&!['일반','우수','VIP'].includes(data.customer_grade))throw new Error('고객등급을 확인하세요.');
 if(action==='customer.update'&&data.customer_grade!==undefined&&!records.some(r=>r.kind==='contract'&&r.customer_id===data.id&&r.status==='delivered'))throw new Error('고객등급은 출고완료 고객만 선택할 수 있습니다.');
 if(action==='customer.create'&&data.customer_grade&&data.customer_grade!=='일반')throw new Error('신규 고객은 일반 등급으로 등록됩니다.');
 if(['contract.deliver','delivery.update'].includes(action)&&settings.delivery_tasks_version!==1)throw new Error('출고 자동 할 일 기능을 적용하려면 CRM 서버를 재시작한 후 화면을 새로고침하세요.');
 if(action==='delivery.task.save'&&settings.delivery_ui_version!==2)throw new Error('출고 상세 업데이트를 적용하려면 서버를 재시작하고 동기화하세요.');
 if(['delivery.update','delivery.revert'].includes(action)){const r=records.find(r=>r.id===data.id);if(r?.status!=='delivered')throw new Error('출고 완료된 계약만 수정할 수 있습니다.');if(action==='delivery.revert'&&r.ownership==='판매')throw new Error('판매 처리된 차량은 출고완료를 해제할 수 없습니다.');if(data.delivery_note!==undefined&&(typeof data.delivery_note!=='string'||data.delivery_note.length>1000))throw new Error('비고는 1,000자 이하로 입력하세요.');if(data.delivery_date!==undefined&&!/^\d{4}-\d{2}-\d{2}$/.test(data.delivery_date))throw new Error('출고일을 확인하세요.');}
 if(action==='work.bulk'){if(!Array.isArray(data.dates)||data.dates.length<1||data.dates.length>10||new Set(data.dates).size!==data.dates.length)throw new Error('날짜는 최대 10개 선택하세요.');const clash=records.filter(r=>r.kind==='schedule'&&r.work_type&&!r.deleted_at&&!r.google_deleted&&data.dates.includes(r.date));if(clash.length)throw new Error('이미 업무일정이 있는 날짜: '+clash.map(r=>r.date).join(', '));}
 for(const file of files)if(file.size>25*1024*1024)throw new Error('첨부파일은 각각 25MB 이하로 선택하세요.');
 const op={id:id(),action,data,version,order:Math.max(Date.now(),...queue.map(x=>x.order+1)),created_at:stamp()};
 const staged=files.map(f=>({id:id(),owner_id:data.id,name:f.name,type:f.type,size:f.size,blob:f,created_at:stamp()}));
 await transaction(['queue','files'],tx=>{tx.objectStore('queue').put(op);for(const file of staged)tx.objectStore('files').put(file)});
 queue.push(op);attachments.push(...staged);channel?.postMessage('queued');project();void sync();
 if(!waitForReceipt)return data.id;
 const deadline=Date.now()+14000;
 while(Date.now()<deadline){
  if(conflict?.id===op.id)throw new Error(conflict.error||'수정 내용을 저장하지 못했습니다.');
  if(!queue.some(x=>x.id===op.id))return true;
  if(generationBlocked||(!online&&syncError))return false;
  await new Promise(resolve=>setTimeout(resolve,125));
 }
 if(conflict?.id===op.id)throw new Error(conflict.error||'수정 내용을 저장하지 못했습니다.');
 return !queue.some(x=>x.id===op.id);
}
export async function attachFiles(ownerId,files){
 if(generationBlocked)throw new Error('복원된 서버에 다시 연결하기 전에는 저장할 수 없습니다.');
 const owner=records.find(r=>r.id===ownerId),customer=owner&&records.find(r=>r.id===owner.customer_id);
 if(!['case','contract'].includes(owner?.kind)||!customer||customer.deleted_at)throw new Error('첨부할 상담을 찾을 수 없습니다.');
 if(!files.length)throw new Error('첨부할 파일을 선택하세요.');
 for(const file of files)if(file.size>25*1024*1024)throw new Error('첨부파일은 각각 25MB 이하로 선택하세요.');
 const staged=files.map(f=>({id:id(),owner_id:ownerId,name:f.name,type:f.type,size:f.size,blob:f,created_at:stamp()}));
 await transaction(['files'],tx=>{for(const file of staged)tx.objectStore('files').put(file)});
 attachments.push(...staged);channel?.postMessage('queued');project();void sync();
}
export async function deleteAttachment(fileId){
 const file=[...fileList,...attachments].find(f=>f.id===fileId);if(!file)throw new Error('첨부파일을 찾을 수 없습니다.');
 await submit('file.delete',{id:fileId,owner_id:file.owner_id});
 await transaction(['files'],tx=>tx.objectStore('files').delete(fileId));attachments=attachments.filter(f=>f.id!==fileId);project();
}
export async function api(path,data){const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-BYD-Request':'1'},body:JSON.stringify(data||{})});const j=await r.json();if(!r.ok)throw new Error(j.error||'요청을 처리하지 못했습니다.');return j;}
async function persist(){await transaction(['meta'],tx=>tx.objectStore('meta').put({id:'snapshot',records:serverRecords,settings,files:fileList,generation}))}
export async function sync(){
 if(syncing||!db)return;
 if(navigator.locks)return navigator.locks.request('byd-crm-network-sync',{ifAvailable:true},async lock=>{if(lock)await doSync();});
 return doSync();
}
async function doSync(){
 if(syncing||!db)return;syncing=true;
 try{
  await reloadLocal();syncError='';
  if(queue.length&&!generationBlocked){
   const batch=[...queue].sort((a,b)=>a.order-b.order).slice(0,100);
   const response=await fetch('/api/sync',{method:'POST',headers:{'Content-Type':'application/json','X-BYD-Request':'1'},body:JSON.stringify({operations:batch,generation}),signal:AbortSignal.timeout(12000)});
   const result=await response.json();online=true;
   if(result.generation_changed){generationBlocked=true;conflict={error:result.error};changed();return}
   if(!response.ok)throw new Error(result.error);
   const done=new Set(result.results.filter(x=>x.ok).map(x=>x.id));
   await transaction(['queue','meta'],tx=>{for(const opid of done)tx.objectStore('queue').delete(opid);tx.objectStore('meta').put({id:'snapshot',records:result.records,settings:result.settings,files:fileList,generation})});
   queue=queue.filter(x=>!done.has(x.id));serverRecords=result.records;settings=result.settings;
   conflict=result.results.find(x=>!x.ok)||null;
  }
  if(!generationBlocked){
   const response=await fetch('/api/snapshot',{cache:'no-store',signal:AbortSignal.timeout(8000)});if(!response.ok)throw new Error('서버 확인 실패');
   const result=await response.json();online=true;const serverGeneration=result.settings.sync_generation||'initial';
   if(serverGeneration!==generation&&(queue.length||attachments.length)){generationBlocked=true;conflict={error:'백업 복원으로 서버가 변경되었습니다. 대기 입력을 내보내고 다시 연결하세요.'};changed();return}
   generation=serverGeneration;serverRecords=result.records;settings=result.settings;fileList=result.files;
   for(const file of [...attachments]){
    if((settings.deleted_file_ids||[]).includes(file.id)){await transaction(['files'],tx=>tx.objectStore('files').delete(file.id));attachments=attachments.filter(f=>f.id!==file.id);continue;}
    if(!serverRecords.some(r=>r.id===file.owner_id))continue;
    const res=await fetch('/api/files',{method:'POST',headers:{'X-BYD-Request':'1','X-File-Id':file.id,'X-Owner-Id':file.owner_id,'X-File-Name':encodeURIComponent(file.name),'Content-Type':file.type||'application/octet-stream'},body:file.blob,signal:AbortSignal.timeout(60000)});
    if(!res.ok)throw new Error('첨부파일 전송을 완료하지 못했습니다.');
    await transaction(['files'],tx=>tx.objectStore('files').delete(file.id));attachments=attachments.filter(f=>f.id!==file.id);fileList.push({...file,blob:undefined});
   }
   await persist();
  }
 }catch(e){online=false;syncError='동기화를 완료하지 못했습니다. 입력은 기기에 보관됩니다. 저장공간과 서버 연결을 확인하세요.';}finally{syncing=false;if(peerRefresh){peerRefresh=false;try{await reloadLocal();}catch{syncError='기기 저장소를 읽지 못했습니다. 저장공간을 확인한 뒤 다시 시도하세요.';}}project();channel?.postMessage('synced');}
}
export async function resolveConflict(mode){
 if(!conflict?.id)return;
 const op=queue.find(x=>x.id===conflict.id);if(!op)return;
 if(mode==='retry'&&conflict.current){op.version=conflict.current.version;await transaction(['queue'],tx=>tx.objectStore('queue').put(op));}
 else if(mode==='discard'){
  // Stop if later operations refer to a record that would no longer be created.
  if(op.action.endsWith('.create')&&queue.some(x=>x.id!==op.id&&JSON.stringify(x.data).includes(op.data.id)))throw new Error('이 입력을 사용하는 후속 기록이 있습니다. 대기 입력을 먼저 내보내 주세요.');
  await transaction(['queue','files'],tx=>{tx.objectStore('queue').delete(op.id);for(const f of attachments.filter(f=>f.owner_id===op.data.id))tx.objectStore('files').delete(f.id)});
  attachments=attachments.filter(f=>f.owner_id!==op.data.id);queue=queue.filter(x=>x.id!==op.id);
 }else throw new Error('이 충돌은 서버 내용을 확인한 뒤 수정해야 합니다.');
 conflict=null;await sync();
}
export async function reconnect(){
 if(queue.length||attachments.length)throw new Error('대기 입력이 남아 있어 다시 연결할 수 없습니다. 내보내기로 보관한 뒤 복원 데이터와의 충돌을 먼저 해결하세요.');
 generationBlocked=false;conflict=null;await sync();
}
export async function resetLocal(){
 // Check and clear in one transaction: another tab cannot enqueue between them.
 await new Promise((resolve,reject)=>{
  const tx=db.transaction(['meta','queue','files'],'readwrite');let pending=0,checked=0,blocked=false;
  tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(blocked?new Error('동기화 대기 입력이나 첨부파일이 있어 초기화할 수 없습니다. 먼저 동기화를 완료하세요.'):tx.error||new Error('초기화하지 못했습니다.'));
  for(const name of ['queue','files']){const request=tx.objectStore(name).count();request.onsuccess=()=>{pending+=request.result;if(++checked===2){if(pending){blocked=true;tx.abort();}else for(const store of ['meta','queue','files'])tx.objectStore(store).clear();}};}
 });location.reload();
}
export async function exportPending(){
 const files=await Promise.all(attachments.map(async f=>({...f,blob:undefined,base64:await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(r.error);r.readAsDataURL(f.blob)})})));
 return {format:'byd-pending-v1',generation,exported_at:stamp(),operations:queue,files};
}
export async function importPending(payload){
 if(payload.format!=='byd-pending-v1'||!Array.isArray(payload.operations)||!Array.isArray(payload.files))throw new Error('대기 입력 백업 파일이 아닙니다.');
 if(generationBlocked)throw new Error('서버 데이터를 먼저 다시 연결하세요.');
 const allowed=new Set(['customer.create','customer.update','customer.trash','customer.restore','customer.purge','case.create','case.update','case.remove_interest','case.restore_interest','case.competitor_purchase','case.other_dealer_purchase','consultation.create','consultation.update','consultation.delete','customer.checklist','customer.checklist.custom','file.delete','consultation.check.complete','contract.calendar.sync','contract.progress','contract.check.toggle','contract.check.reset','contract.note.create','contract.note.update','contract.note.delete','contract.create','contract.update','contract.deliver','delivery.update','delivery.revert','delivery.task.save','contract.cancel','vehicle.sell','aftercare.create','work.bulk','schedule.create','schedule.update','schedule.complete','schedule.delete']);
 for(const op of payload.operations){if(!op||typeof op.id!=='string'||!allowed.has(op.action)||!op.data||typeof op.data!=='object'||Array.isArray(op.data)||!Number.isFinite(op.order)||!Number.isFinite(Date.parse(op.created_at)))throw new Error('대기 작업의 형식을 확인하세요.');if(['__proto__','prototype','constructor'].some(k=>Object.hasOwn(op.data,k)))throw new Error('잘못된 대기 입력입니다.');}
 for(const f of payload.files){if(!f||typeof f.id!=='string'||typeof f.owner_id!=='string'||typeof f.name!=='string'||typeof f.base64!=='string'||f.base64.length>36*1024*1024)throw new Error('첨부파일의 형식을 확인하세요.');}
 const ops=payload.operations.filter(o=>!queue.some(x=>x.id===o.id));
 const incoming=payload.files.filter(f=>!attachments.some(x=>x.id===f.id)).map(f=>({...f,blob:new Blob([Uint8Array.from(atob(f.base64),c=>c.charCodeAt(0))],{type:f.type})}));
 await transaction(['queue','files'],tx=>{for(const op of ops)tx.objectStore('queue').put(op);for(const f of incoming)tx.objectStore('files').put(f)});queue.push(...ops);attachments.push(...incoming);project();void sync();
}
