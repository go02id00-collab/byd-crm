import {timingBucket,overviewProgress,nextContactTask,compareOverviewPriority} from './customer-overview.mjs';
import {exteriorCombinations,interiorOptions} from './crm-vehicle-colors.mjs';
import {period as statsPeriod,calculate as calculateStatistics} from './statistics.mjs';
import * as S from './sync.js';
import {contractCalendarMonths,contractCalendarVisibleMonth,groupedContractCalendarEvents,contractCalendarEvents,koreaDay,registrationDay,calendarDays,registrations,monthlySalesSummary,activeSchedules,dashboardTasks,dayCountdown,calendarItems,calendarSchedules,todayAgenda,caseDisplayStatus,cancellationHistory,isOverdueTask,taskCompletionDay,isDeliveredCustomer,customerAddress,registrantFromCustomer,registrantMatchesCustomer} from './dashboard-utils.mjs';
let offlineReady=false;
const offlineStatus=()=>!window.isSecureContext?'오프라인 사용에는 HTTPS 주소가 필요합니다.':offlineReady?'오프라인 화면 준비 완료 · 이 기기에 저장한 자료를 사용할 수 있습니다.':'오프라인 화면 준비 전 · 서버에 연결한 상태로 잠시 기다린 후 확인하세요.';
async function prepareOffline(){
 if(!('serviceWorker' in navigator)||!window.isSecureContext)return;
 try{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;const check=async()=>{const c=await caches.open('byd-shell-desktop-18');offlineReady=(await Promise.all(['/','/index.html','/styles.css','/app.js','/sync.js','/dashboard-utils.mjs','/statistics.mjs','/crm-vehicle-colors.mjs','/customer-overview.mjs','/manifest.webmanifest','/vehicles/dolphin.png','/vehicles/atto3.png','/vehicles/seal.png','/vehicles/sealion7.png','/vehicles/sealion6.png','/vehicle-default.svg','/icon.svg','/icon-192.png','/icon-512.png'].map(p=>c.match(p)))).every(Boolean)&&!!navigator.serviceWorker.controller;render();};navigator.serviceWorker.addEventListener('controllerchange',check);await check();}catch{toast('오프라인 화면 저장을 완료하지 못했습니다. 연결 상태와 저장공간을 확인하세요.');}
}
const $=s=>document.querySelector(s), esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const all=kind=>S.records.filter(r=>r.kind===kind&&(kind!=='consultation'||!r.deleted_at)), rec=id=>S.records.find(r=>r.id===id), customer=id=>rec(id), activeCustomer=id=>customer(id)&&!customer(id).deleted_at;
const byNewest=(a,b)=>String(b.date||b.created_at).localeCompare(String(a.date||a.created_at))||String(b.created_at).localeCompare(String(a.created_at));
const canChooseGrade=cid=>all('contract').some(t=>t.customer_id===cid&&t.status==='delivered');
const cases=cid=>all('case').filter(r=>r.customer_id===cid&&!r.interest_removed_at).sort(byNewest);
const statuses=['상담중','가망고객','잠재고객','계약','출고'];
const firstCase=cid=>cases(cid).find(r=>r.status!=='출고')||cases(cid)[0];
const formatPhone=s=>String(s||'').replace(/\D/g,'').replace(/^(\d{3})(\d{3,4})(\d{4})$/,'$1-$2-$3');
const date=s=>s?String(s).slice(0,10).replaceAll('-','.'):'—';
const source=c=>c?.source==='SNS'?'SNS · '+(c.sns||'미지정'):c?.source||'—';
const option=(items,value='',blank='선택')=>`<option value="">${esc(blank)}</option>`+[...new Set([...items,...(value&&!items.includes(value)?[value]:[])])].map(x=>`<option value="${esc(x)}" ${x===value?'selected':''}>${esc(x)}</option>`).join('');
const choices=k=>S.settings[k]||({models:['SEALION 7','DOLPHIN','SEAL','ATTO 3'],colors:['화이트','블랙','그레이'],sources:['동대문전시장','월계전시장','전화','SNS','기타'],sns:['홈페이지','블로그','인스타그램']}[k]||[]);
const badge=s=>`<span class="badge ${esc(String(s).split(' · ')[0])}">${esc(s)}</span>`;
const pending=r=>r?.pending?'<span class="pending-tag">동기화 대기</span>':'';
const btn=(text,action,id='',cls='')=>`<button type="button" class="${cls}" data-action="${action}" data-id="${esc(id)}">${text}</button>`;
const field=(label,name,value='',type='text',extra='')=>`<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const select=(label,name,items,value='',extra='')=>`<label>${label}<select name="${name}" ${extra}>${option(items,value)}</select></label>`;
const detailModel=p=>[p?.trim||p?.model,p?.trim2||p?.model2].filter(Boolean).join(' / ')||'—';
const trimsFor=model=>[...new Set([...(S.settings.model_trims?.[model]||[]),...choices('trims')])];
const timingField=(p={})=>field('구매예정시기','purchase_timing',p.purchase_timing||'','text','maxlength="100" placeholder="예: 11월 중순, 내년 상반기, 미정"')+(p.purchase_date&&!p.purchase_timing?`<small class="muted">기존 구매예정일 ${date(p.purchase_date)}</small>`:'');
const purchaseMethods=['현금','할부','리스','렌트','카드','카드/현금'];
const purchaseField=p=>select('구매방법','purchase_method',purchaseMethods,p?.purchase_method);
const listHeads=['고객명','휴대폰','관심차종(상세)','색상','상태','시승','견적','구매방법','유입경로','등록일'];
let lightningOnly=false;
function lightningButton(c){const on=!!c.hot_customer,g='bolt-'+c.id;return `<button type="button" class="customer-lightning ${on?'selected':''}" data-action="toggle-lightning" data-id="${c.id}" aria-pressed="${on}" aria-label="${esc(c.name)} 번개 ${on?'해제':'지정'}" title="번개 ${on?'해제':'지정'}"><svg viewBox="0 0 32 40" aria-hidden="true"><defs><linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${on?'#ff7772':'#d4d8df'}"/><stop offset=".5" stop-color="${on?'#ff211d':'#9ba4b2'}"/><stop offset="1" stop-color="${on?'#a40000':'#717b89'}"/></linearGradient></defs><path d="M14 3h13L19 16h10L7 37l6-17H4z" fill="url(#${g})" stroke="${on?'#310000':'#59616d'}" stroke-width="2.1" stroke-linejoin="round"/><path d="M15 5h9l-8 13H7z" fill="white" opacity=".17"/></svg></button>`;}
function customerCells(c,p,page){const status=caseDisplayStatus(S.records,p),cancelled=status==='해약';
 const nameBadges=new Set(cancelled?['해약']:[]);
 if(page==='customers'){
  for(const t of all('contract'))if(t.customer_id===c.id&&!t.deleted_at){
   if(t.status==='active')nameBadges.add('계약');
   if(t.status==='delivered')nameBadges.add('출고');
  }
 }
 if(c.insurance)nameBadges.add('보험가입');
 if(page==='customers'?cases(c.id).some(x=>x.competitor_purchase_date):p?.competitor_purchase_date)nameBadges.add('타사차량 구매');
 if(page==='customers'?cases(c.id).some(x=>x.other_dealer_purchase_date):p?.other_dealer_purchase_date)nameBadges.add('타딜러 구매');
 return `<td><a href="#${page}/${page==='customers'?c.id:p.id}"><b>${esc(c.name)}</b></a>${[...nameBadges].map(label=>`<span class="list-name-badge">${badge(label)}</span>`).join('')}${lightningButton(c)}${pending(p)}</td><td>${formatPhone(c.phone)}</td><td>${esc(detailModel(p))}</td><td>${esc(p?.color||'—')}</td><td>${badge(cancelled?(p.status||'상담중'):status)}</td><td>${badge(customerCheck(c,'test_drive').done?'시승완료':'미진행')}</td><td>${badge(customerCheck(c,'quote').done?'견적완료':'미진행')}</td><td>${badge(p?.purchase_method||'미정')}</td><td>${esc(source(c))}</td>${page==='consultations'?`<td>${esc(p?.purchase_timing||p?.purchase_date||'—')}</td>`:''}<td>${date(page==='customers'?registrationDay(c):(p?.created_at||c.created_at))}</td>`;}
const vehicleFields=(p={})=>select('관심차종','model',choices('models'),p.model)+select('세부차종','trim',trimsFor(p.model),p.trim)+field('색상','color',p.color,'text','maxlength=100 placeholder="예: 아틀란티스 그레이"');
const interestFields=(p={})=>vehicleFields(p)+select('추가 관심차종 (선택)','model2',choices('models'),p.model2)+select('추가 세부차종','trim2',trimsFor(p.model2),p.trim2)+'<small class="muted span2">최대 2개 선택 · 계약 시 첫 번째 관심차종이 적용됩니다.</small>';
const empty=(title,body='')=>`<div class="empty"><strong>${title}</strong><p>${body}</p></div>`;
const table=(heads,rows)=>rows.length?`<div class="table-wrap"><table><thead><tr>${heads.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`:empty('표시할 내역이 없습니다.');
const go=hash=>{location.hash=hash};
let calendarMonth=S.today().slice(0,7),calendarSelected=S.today();
let consultationSort='고객상태순';
let composingSearch=false;
let search='',statusFilter='전체',modelFilter='',sourceFilter='',settingTab='기본 설정',dirtyPage=false,googleState=null;
let mobileShowAll=false,mobileState=null,mobileCode=null,mobileError='';const commCache={};
const navs=[['dashboard','대시보드','M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'],['customers','고객관리','M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M17 4a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-4'],['consultations','상담관리','M21 11a8 8 0 0 1-8 8H5l-4 3 2-6a8 8 0 0 1 0-10 9 9 0 0 1 18 5 M7 9h9 M7 13h6'],['contracts','계약관리','M6 3h9l4 4v14H6z M14 3v5h5 M9 12h7 M9 16h7'],['deliveries','출고관리','M3 12l2-7h14l2 7v7H3z M3 12h18 M6 16h2 M16 16h2 M5 19v2 M19 19v2'],['calls','통화 요약','M5 4h4l2 5-3 2a11 11 0 0 0 5 5l2-3 5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z'],['statistics','통계','M4 20h16 M6 17V11 M12 17V4 M18 17V8'],['settings','설정','M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z']];
function route(){const [page='dashboard',id]=location.hash.slice(1).split('?')[0].split('/');if(page==='management')return {page:'customers'};return {page:navs.some(n=>n[0]===page)?page:'dashboard',id}}
let googleFetchError=false;
function googleIndicator(){if(S.generationBlocked)return {state:'error',label:'복원 데이터 확인 필요'};if(S.conflict)return {state:'error',label:'입력 확인 필요'};let state=googleState?.sync_status||'syncing';if(googleState?.needs_reconnect||googleState?.connected===false)state='disconnected';else if(googleFetchError||!S.online)state='error';else if(state==='complete'&&(S.queue.length||S.attachments.length))state='pending';const labels={complete:'Google 동기화 완료',pending:'Google 동기화 대기중',syncing:'Google 동기화 중',disconnected:'Google 연동 해제 · 재연결 필요',error:'Google 동기화 오류'};return {state,label:labels[state]};}
function syncLabel(){return googleIndicator().label;}
function paintGoogleIndicator(){const label=$('#sync-label'),wrap=label?.closest('.sync');if(!wrap)return;const info=googleIndicator();label.textContent=info.label;wrap.dataset.googleState=info.state;label.title=info.state==='disconnected'?'클릭하여 기존 Google 계정을 다시 연결하세요.':info.state==='error'?'인터넷 연결 또는 일시적인 전송 오류입니다. 계정 연결은 유지됩니다.':info.label;}

let scheduleResize;
function sizeScheduleScroll(){
 scheduleResize?.disconnect();
 const box=document.querySelector('.upcoming-scroll');if(!box)return;
 const rows=[...box.querySelectorAll('.schedule-item')];
 if(rows.length<=6){box.style.maxHeight='none';return;}
 const resize=()=>{box.style.maxHeight=Math.ceil(rows.slice(0,6).reduce((height,row)=>{const css=getComputedStyle(row);return height+row.getBoundingClientRect().height+parseFloat(css.marginTop||0)+parseFloat(css.marginBottom||0)},0))+'px';};
 resize();scheduleResize=new ResizeObserver(resize);rows.slice(0,6).forEach(row=>scheduleResize.observe(row));
}
let sidebarCollapsed=false,mobileMenuOpen=false;
try{sidebarCollapsed=localStorage.getItem('byd-sidebar-collapsed')==='1';}catch{}
function paintMainMenu(){const mobile=window.matchMedia('(max-width:720px)').matches,expanded=mobile?mobileMenuOpen:!sidebarCollapsed;$('.layout')?.classList.toggle('sidebar-collapsed',sidebarCollapsed);$('.sidebar')?.classList.toggle('open',mobileMenuOpen);const button=$('[data-action="menu"]');if(button){button.setAttribute('aria-expanded',String(expanded));button.setAttribute('aria-label',expanded?'메인메뉴 접기':'메인메뉴 펼치기');button.title=expanded?'메인메뉴 접기':'메인메뉴 펼치기';}}
window.matchMedia('(max-width:720px)').addEventListener('change',paintMainMenu);
function fullscreenIcon(){
 if(!window.webkit?.messageHandlers?.bydFullscreen)return '';
 const full=window.bydFullscreen===true;
 const label=full?'전체 화면 해제':'전체 화면';
 const path=full?'M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5':'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5';
 return `<button type="button" data-action="toggle-fullscreen" class="fullscreen-toggle" aria-label="${label}" title="${label} (⌃⌘F)" aria-pressed="${full}">
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>
 </button>`;
}
window.addEventListener('byd-fullscreen-change',()=>{
 document.documentElement.classList.toggle('crm-fullscreen',window.bydFullscreen===true);
 const current=$('.fullscreen-toggle');
 if(!current)return;
 const focused=document.activeElement===current;
 current.outerHTML=fullscreenIcon();
 if(focused)$('.fullscreen-toggle')?.focus({preventScroll:true});
});
document.documentElement.classList.toggle('crm-fullscreen',window.bydFullscreen===true);
function render(force=false){
 if(composingSearch)return;
 if((dirtyPage||document.activeElement?.closest('#contract-form'))&&!force){const x=$('#sync-label');if(x)paintGoogleIndicator();return}
 const {page,id}=route(),title=page==='consultations'?'상담':navs.find(n=>n[0]===page)[1];
 const content=page==='dashboard'?dashboard():page==='customers'?(id?customerDetail(id):customerList()):page==='consultations'?(id&&rec(id)?.customer_id?customerDetail(rec(id).customer_id):consultationList()):page==='contracts'?(id?contractDetail(id):contractList()):page==='deliveries'?(id?deliveryDetail(id):deliveryList()):page==='statistics'?statisticsView():page==='calls'?callsView():settingsPage();
 $('#app').innerHTML=`<div class="layout ${sidebarCollapsed?'sidebar-collapsed':''}"><aside id="main-sidebar" class="sidebar ${mobileMenuOpen?'open':''}"><a href="#dashboard" class="brand" aria-label="BYD CRM 대시보드"><span class="brand-full">BYD CRM<small>MY SALES WORKSPACE</small></span><span class="brand-compact" aria-hidden="true">BYD</span></a><button type="button" class="sidebar-mobile-close" data-action="menu" aria-label="메인메뉴 닫기">×</button><nav class="nav" aria-label="주요 메뉴">${navs.filter(n=>n[0]!=='consultations').map(([key,label,path])=>`<a href="#${key}" title="${label}" aria-label="${label}" class="${key===page?'active':''}" ${key===page?'aria-current="page"':''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg><span class="sidebar-label">${label}</span></a>`).join('')}</nav><div class="side-foot">나의 고객, 하나의 기록<br>MacBook에 저장됩니다.</div></aside><div class="content"><header class="topbar"><button type="button" class="main-menu-toggle" data-action="menu" aria-controls="main-sidebar" aria-expanded="true" aria-label="메인메뉴 접기">☰</button><b>${title}</b><div class="sync" data-google-state="${googleIndicator().state}"><span class="dot"></span><button type="button" class="google-status-label" data-action="google-status" id="sync-label" aria-live="polite">${syncLabel()}</button>${btn('↻','sync','','muted-button')}</div>${fullscreenIcon()}</header><main class="main">${S.conflict?`<div class="notice">${esc(S.conflict.error)} ${btn('내용 확인','conflict','','text-button')}</div>`:''}${!S.online&&(S.queue.length||S.attachments.length)?`<div class="notice">이 기기에 ${S.queue.length+S.attachments.length}건을 보관 중입니다. 서버에 다시 연결되면 자동으로 전송합니다.</div>`:''}${S.syncError?`<div class="notice" role="status">${esc(S.syncError)}</div>`:''}${content}</main></div></div>`;
 sizeScheduleScroll();paintMainMenu();paintComms();
}
function heading(title,sub='',actions=''){return `<div class="heading"><div><h1>${title}</h1>${sub?`<p>${sub}</p>`:''}</div><div class="actions">${actions}</div></div>`}
let statisticsMode='이번 달',statisticsStart='',statisticsEnd='',statisticsMonth='',statisticsCache;
function statisticsView(){
 let p;try{p=statsPeriod(statisticsMode,S.today(),statisticsStart,statisticsEnd)}catch(e){p=null;}
 const modes=['이번 달','지난 달','최근 3개월','올해','직접 설정'];
 const controls=`<section class="card"><h2>기간 선택</h2><div class="actions">${modes.map(m=>btn(m,'stats-period',m,m===statisticsMode?'primary':'')).join('')}</div>${statisticsMode==='직접 설정'?`<form id="statistics-dates" class="stats-dates"><label>시작일<input type="date" name="start" required value="${esc(statisticsStart)}"></label><label>종료일<input type="date" name="end" required value="${esc(statisticsEnd)}"></label><button class="primary" type="submit">조회</button></form>`:''}<p class="small muted">${p?`${p.start} ~ ${p.end} · 비교 ${p.previousStart} ~ ${p.previousEnd}`:'시작일과 종료일을 확인하세요.'}</p></section>`;
 if(!p)return heading('통계','기존 영업 기록에서 자동으로 계산합니다.')+controls;
 const key=JSON.stringify(p)+S.today();
 if(!statisticsCache||statisticsCache.records!==S.records||statisticsCache.settings!==S.settings||statisticsCache.key!==key)statisticsCache={records:S.records,settings:S.settings,key,result:calculateStatistics(S.records,S.settings,p,S.today())};
 const v=statisticsCache.result,labels=['신규고객','상담건수','시승완료','견적완료','계약','출고'],units=['명','건','건','건','건','대'];
 const percent=(n,d)=>d?Math.round(n/d*100)+'%':'—';
 const kpis=`<section aria-label="핵심 실적" class="stats-kpis">${labels.map((label,i)=>{const old=v.previous[i],diff=old?(v.current[i]-old)/old*100:null;return `<article class="kpi"><p>${label}</p><strong>${v.current[i]}<small>${units[i]}</small></strong><p class="stats-change">${diff===null?'—':diff===0?'변동 없음':`${diff>0?'▲':'▼'} ${Math.abs(diff).toFixed(0)}%`}</p><small class="muted">${p.label} ${old}${units[i]}</small></article>`}).join('')}</section>`;
 const maximum=Math.max(1,...v.months.flatMap(m=>m.values));const chosen=v.months.find(m=>m.month===statisticsMonth)||v.months[v.months.length-1];
 const chart=`<section class="card"><h2>월별 추이</h2><p class="stats-legend"><span>● 신규고객</span><span>● 계약</span><span>● 출고</span></p><p class="small muted">세로축: 건수 · 0~${maximum} / 가로축: 월 · 월을 누르면 정확한 수치를 확인할 수 있습니다.</p><div class="stats-chart" role="group" aria-label="월별 신규고객 계약 출고 그래프">${v.months.map(m=>`<button class="stats-month ${chosen?.month===m.month?'active':''}" data-action="stats-month" data-id="${m.month}" aria-pressed="${chosen?.month===m.month}" title="${m.month}: 신규고객 ${m.values[0]}, 계약 ${m.values[1]}, 출고 ${m.values[2]}" aria-label="${m.month} 신규고객 ${m.values[0]}명 계약 ${m.values[1]}건 출고 ${m.values[2]}대"><svg viewBox="0 0 100 160" aria-hidden="true"><path d="M0 155H100 M0 80H100 M0 5H100" stroke="#e2e8f0"/>${m.values.map((n,i)=>`<rect x="${12+i*27}" y="${155-150*n/maximum}" width="20" height="${150*n/maximum}" rx="3" fill="${['#2563eb','#142a45','#6d9f95'][i]}"/>`).join('')}</svg><span>${m.month}</span></button>`).join('')}</div><p class="notice" aria-live="polite">${chosen?`${chosen.month} · 신규고객 ${chosen.values[0]}명 · 계약 ${chosen.values[1]}건 · 출고 ${chosen.values[2]}대`:'표시할 데이터가 없습니다.'}</p></section>`;
 const conversion=`<section class="card"><h2>단계별 전환율</h2><p class="small muted">선택 기간에 해당 단계를 거친 고객·구매 건의 후속 계약을 ${S.today()}까지 추적합니다. 기간 밖 계약 포함, 현재 해약 계약 제외, 구매 건 중복 제외.</p><div class="stats-conversions">${v.stages.map(x=>`<article><h3>${x.label}</h3><strong>${percent(x.converted,x.total)}</strong><progress max="${Math.max(1,x.total)}" value="${x.converted}" aria-label="${x.label} ${percent(x.converted,x.total)}"></progress><p class="small">${x.total}${x.unit} 중 ${x.converted}${x.unit} 계약</p></article>`).join('')}</div></section>`;
 const tables=`<section class="stats-tables"><div class="card"><h2>차종별 실적</h2><p class="small muted">관심: 기간 내 생성 구매 건의 현재 차종(복수 관심 각각 집계). 견적 당시 차종이 없는 기록은 ‘차종 미기록’으로 표시합니다.</p>${table(['차종','관심','시승','견적','계약','출고'],v.models.map(([name,counts])=>`<tr><td>${esc(name)}</td>${counts.map(n=>`<td>${n}</td>`).join('')}</tr>`))}</div><div class="card"><h2>유입경로별 성과</h2><p class="small muted">기간 내 신규 고객의 후속 성과를 고객별 1회 집계합니다. 계약·출고는 기간 밖 성과 포함. 현재 유입경로 기준입니다.</p>${table(['유입경로','유입고객수','계약 고객','출고 고객','계약 전환율'],v.sources.map(([name,c])=>`<tr><td>${esc(name)}</td>${c.map(n=>`<td>${n}</td>`).join('')}<td>${percent(c[1],c[0])}</td></tr>`))}</div></section>`;
 return heading('통계','영업 기록으로 확인하는 나의 실적')+`<div class="stats-stack">${controls}${v.pending?'<p class="notice">이 기기의 동기화 대기 기록을 포함합니다. 다른 기기 실적은 동기화 후 반영됩니다.</p>':''}${kpis}${chart}${conversion}${tables}<p class="small muted">상담은 등록일, 시승·견적은 상담일, 계약·출고는 처리일 기준입니다. 휴지통 고객 제외. 계약은 현재 유효한 계약만 집계하며 해약·정보 수정에 따라 과거 통계가 달라질 수 있습니다.</p></div>`;
}

function dashboard(){
 const today=S.today(),counts=monthlySalesSummary(S.records,today);
 const selectedDay=calendarSelected||today,customers=registrations(S.records,selectedDay).sort(byNewest),tasks=dashboardTasks(S.records,today);
 return `<div class="dashboard-page">`+heading('대시보드','',btn('+ 일정 등록','new-schedule','','primary')+btn('+ 업무일정 등록','new-work','','primary')+btn('+ 신규상담','new-customer-intake','','primary'))+`<section class="sales-summary" aria-label="이번 달 영업 현황">${['신규고객','상담','계약','출고'].map((label,i)=>`<div title="${['이번 달 고객등록일 기준','이번 달 상담일 기준','이번 달 계약일 기준 · 해약 제외','이번 달 실제 출고일 기준'][i]}"><span>${label}</span><strong>${counts[i]}<small>${i===0?'명':'건'}</small></strong></div>`).join('')}</section>${registrationCalendar()}${dashboardToday()}<div class="dashboard-bottom"><section class="card"><div class="card-head"><h2>${selectedDay===today?'오늘 등록된 고객':'선택일 등록 고객'} <small>${date(selectedDay)} · ${customers.length}명</small></h2></div><div class="dashboard-customer-list" role="region" aria-label="${date(selectedDay)} 등록 고객 목록" tabindex="0">${table(['고객명','휴대폰','관심차종','상태'],customers.map(c=>{const p=firstCase(c.id);return `<tr><td><a href="#customers/${c.id}">${esc(c.name)}</a></td><td>${formatPhone(c.phone)}</td><td>${esc(detailModel(p))}</td><td>${badge(caseDisplayStatus(S.records,p))}</td></tr>`}))}</div></section><section class="card"><div class="card-head"><h2>예정 및 미완료 할 일 <small>${tasks.length}건</small></h2></div><div class="dashboard-tasks">${tasks.length?tasks.map(taskRow).join(''):empty('미완료 할 일이 없습니다.')}</div></section></div></div>`;
}
function dashboardToday(){const day=calendarSelected||S.today(),list=todayAgenda(S.records,day);return `<section class="card dashboard-today"><div class="card-head"><h2>${day===S.today()?'오늘의 일정':'선택일 일정'} <small>${date(day)} · ${list.length}건</small></h2></div><div class="today-agenda-strip" role="region" aria-label="선택한 날짜의 캘린더 일정과 할 일" tabindex="0">${list.length?list.map(s=>{const done=s.completed||s.google_completion==='completed',deletable=s.target==='calendar'&&!s.contract_milestone;return `<div class="today-agenda-item ${done?'done':''} ${deletable?'has-calendar-delete':''}">${deletable?`<button type="button" class="today-calendar-delete" data-action="delete-schedule" data-id="${s.id}" aria-label="일정 삭제: ${esc(scheduleDisplayTitle(s))}">삭제</button>`:''}<div class="today-agenda-meta"><span class="today-agenda-kind ${s.target==='tasks'?'task':''}">${s.work_type?'업무일정':s.target==='tasks'?'할 일':'캘린더'}</span><time>${esc(s.time||'종일')}</time>${done?'<small>완료</small>':''}</div>${btn(esc(scheduleDisplayTitle(s)),s.contract_milestone==='cancel_date'?'view-cancellation':'view-schedule',s.contract_milestone==='cancel_date'?s.contract_id:s.id,'text-button today-agenda-title')}${s.target==='tasks'&&!done?btn('완료','complete-schedule',s.id,'task-complete'):''}</div>`;}).join(''):'<p class="muted today-agenda-empty">해당 날짜에 예정된 일정과 할 일이 없습니다.</p>'}</div></section>`;}
function taskRow(s){const d=dayCountdown(s.date,S.today());return `<div class="task-row ${isOverdueTask(s,S.today())?'task-overdue':''}"><span class="day-countdown ${d.tone}">${d.label}</span><div class="task-summary">${btn(esc(s.google_title||s.content),'view-schedule',s.id,'text-button task-title')}<small>${date(s.date)}${s.customer_id?' · '+esc(customer(s.customer_id)?.name||''):''}</small></div>${btn('완료','complete-schedule',s.id,'task-complete')}</div>`;}
function showTasks(){const tasks=dashboardTasks(S.records,S.today());modal('예정 및 미완료 할 일',tasks.length?tasks.map(taskRow).join(''):empty('미완료 할 일이 없습니다.'),()=>close(),'닫기');$('#modal-form .dialog-actions').innerHTML=btn('닫기','close');}
function viewSchedule(id){const s=rec(id);if(!s)return;modal(s.work_type?'업무일정 상세':s.target==='tasks'?'할 일 상세':'일정 상세',scheduleCard(s),()=>close(),'닫기');$('#modal-form .dialog-actions').innerHTML=btn('닫기','close');}
function scheduleDisplayTitle(s){
 const detail=s.work_type==='기타'?String(s.content||'').trim():'';
 return detail&&detail!=='기타'?(detail.startsWith('기타-')?detail:'기타-'+detail):s.calendar_title||s.google_title||s.content||s.work_type||'';
}
const workBadgeClass=s=>s.work_type?'work-schedule-badge work-'+({'동대문전시장근무':'dongdaemun','월계전시장근무':'wolgye','휴가':'vacation','연차':'vacation','기타':'other'}[s.work_type]||'other'):'';
function scheduleKindBadge(s){return s.work_type?`<span class="badge ${workBadgeClass(s)}">업무일정</span>`:s.target==='tasks'?'<span class="badge task-kind-label">할 일</span>':'<span class="badge calendar-kind-label">캘린더 일정</span>';}
function scheduleCard(s){const managed=!!s.contract_milestone,done=!managed&&(s.completed||s.google_completion==='completed');return `<div class="schedule-item"><div class="schedule-date"><time>${date(taskCompletionDay(s)||s.date)}<br>${esc(s.time||'종일')}</time><div class="schedule-date-actions">${managed?'':btn('수정','edit-schedule',s.id,'text-button')+btn('삭제','delete-schedule',s.id,'text-button danger')}</div></div><div class="schedule-body">${s.customer_id?`<a href="#customers/${s.customer_id}">${esc(customer(s.customer_id)?.name||'고객 없는 일정')}</a>`:''}${scheduleKindBadge(s)}<p class="${isOverdueTask(s,S.today())?'task-overdue':''}">${esc(scheduleDisplayTitle(s))}</p>${taskCompletionDay(s)&&taskCompletionDay(s)!==(s.scheduled_date||s.date)?`<small class="muted">원래 예정일 ${date(s.scheduled_date||s.date)} · 완료일 ${date(taskCompletionDay(s))}</small>`:''}<small class="muted">${s.google_error?esc(s.google_error):s.pending||s.google_status==='pending'?'Google 동기화 대기':'Google 동기화 완료'}</small><div class="actions">${s.work_type||managed?'':done?badge('완료'):btn('완료예정','complete-schedule',s.id,'badge 완료예정')}${s.date<S.today()&&!done&&!s.work_type&&!managed?'<small class="muted">기한 지남</small>':''}</div></div></div>`;}
function registrationCalendar(){
 const today=S.today(),schedules=calendarSchedules(S.records,today);
 const registrationCounts={};for(const c of all('customer').filter(c=>!c.deleted_at)){const day=registrationDay(c);registrationCounts[day]=(registrationCounts[day]||0)+1;}
 const cells=calendarDays(calendarMonth);while(cells.length%7)cells.push(null);
 return `<section class="card registration-calendar dashboard-calendar"><div class="card-head"><h2>${Number(calendarMonth.slice(0,4))}년 ${Number(calendarMonth.slice(5))}월</h2><div class="actions">${btn('◀','calendar-month','-1')}${btn('오늘','calendar-today')}${btn('▶','calendar-month','1')}</div></div><div class="calendar-grid">${['일','월','화','수','목','금','토'].map(x=>`<div class="weekday">${x}</div>`).join('')}${cells.map(day=>{if(!day)return '<div class="calendar-blank"></div>';const {work,visible,remaining,total}=calendarItems(schedules,day);return `<button type="button" data-action="calendar-day" data-id="${day}" class="calendar-day ${day===today?'is-today':''} ${day===calendarSelected?'selected':''}" aria-pressed="${day===calendarSelected}" aria-label="${day} 신규고객 ${registrationCounts[day]||0}명 일정 ${total}개"><span class="calendar-date-line"><span class="calendar-number">${Number(day.slice(-2))}</span>${work.map(s=>`<span class="calendar-work-badge ${workBadgeClass(s)}" title="${esc(scheduleDisplayTitle(s)||s.work_type)}">${esc(s.work_type==='기타'?scheduleDisplayTitle(s):s.work_type)}</span>`).join('')}${registrationCounts[day]?`<span class="calendar-customer-count" title="고객등록일 기준 신규고객 ${registrationCounts[day]}명">${registrationCounts[day]}명</span>`:''}</span>${visible.map(s=>`<span class="calendar-event ${['contract_date','expected_transport','expected_registration','expected_delivery','cancel_date'].includes(s.contract_milestone)?'calendar-contract-badge milestone-'+s.contract_milestone:''} ${s.target==='tasks'?'task-event':''} ${isOverdueTask(s,today)?'task-overdue':''} ${!s.contract_milestone&&(s.completed||s.google_completion==='completed')?'event-completed':''}" title="${esc((s.time||'종일')+' '+(s.google_title||s.content))}">${s.contract_milestone?`<span class="calendar-contract-text">${esc((s.calendar_title||s.content).replace(/ · (계약|탁송|등록|출고|해약)$/,''))}</span><b class="calendar-contract-label">${esc(({contract_date:'계약',expected_transport:'탁송',expected_registration:'등록',expected_delivery:'출고',cancel_date:'해약'})[s.contract_milestone]||'')}</b>`:esc((s.time?s.time+' ':'')+(s.google_title||s.content))}</span>`).join('')}${remaining?`<small class="calendar-more">+${remaining}건</small>`:''}</button>`;}).join('')}</div></section>`;
}
function showCalendarDay(day){const schedules=calendarSchedules(S.records,S.today()).filter(s=>s.date===day).sort((a,b)=>Number(!a.work_type)-Number(!b.work_type)||String(a.time||'').localeCompare(String(b.time||'')));modal(`${date(day)} 일정 · ${schedules.length}건`,`${schedules.length?schedules.map(scheduleCard).join(''):empty('등록된 일정이 없습니다.')}<div class="actions">${btn('+ 일정 등록','new-schedule')}${btn('+ 업무일정 등록','new-work')}</div>`,()=>close(),'닫기');$('#modal-form .dialog-actions').innerHTML=btn('닫기','close');}
function filters(withStatus=true){return `<div class="toolbar"><input id="search" type="search" aria-label="고객 검색" placeholder="고객명, 휴대폰, 차종, 상담내용 검색" value="${esc(search)}"><select id="model-filter" aria-label="차종 필터">${option(choices('models'),modelFilter,'전체 차종')}</select><select id="source-filter" aria-label="유입경로 필터">${option(choices('sources'),sourceFilter,'전체 유입경로')}</select></div>${withStatus?`<div class="filter-row">${['전체',...statuses].map(s=>`<button type="button" data-action="filter" data-id="${s}" class="${s===statusFilter?'active':''}" aria-pressed="${s===statusFilter}" data-status-tone="${s}">${s}</button>`).join('')}</div>`:''}`}
function matches(c,purchaseCases=cases(c.id)){
 if(route().page==='customers'&&((registrationStart&&registrationDay(c)<registrationStart)||(registrationEnd&&registrationDay(c)>registrationEnd)))return false;
 if(sourceFilter&&c.source!==sourceFilter)return false;if(modelFilter&&!purchaseCases.some(p=>p.model===modelFilter||p.model2===modelFilter))return false;
 const text=[c.name,c.phone,formatPhone(c.phone),...purchaseCases.map(p=>detailModel(p)),...all('consultation').filter(n=>n.customer_id===c.id).map(n=>n.content)].join(' ').toLowerCase();
 return !search||text.includes(search.toLowerCase())||text.replaceAll('-','').includes(search.replaceAll('-','').toLowerCase());
}
let registrationStart='',registrationEnd='',purchaseTimeFilter='전체',contactDueFilter='전체';
const listPages={customers:{page:1,key:''},consultations:{page:1,key:''}};
function paginateList(list,kind){
 const state=listPages[kind],key=JSON.stringify([search,statusFilter,modelFilter,sourceFilter,registrationStart,registrationEnd,purchaseTimeFilter,contactDueFilter,kind==='consultations'?[consultationSort,consultationStatus(),lightningOnly]:'']);
 if(state.key!==key){state.page=1;state.key=key;}
 const pages=Math.max(1,Math.ceil(list.length/15));state.page=Math.min(pages,Math.max(1,state.page));
 return {items:list.slice((state.page-1)*15,state.page*15),page:state.page,pages,total:list.length};
}
function pageControls(p,kind){return `<nav class="list-pagination" aria-label="${kind==='consultations'?'상담':'고객'} 목록 페이지"><span>${p.total?`${(p.page-1)*15+1}–${Math.min(p.page*15,p.total)} / 총 ${p.total}건`:'총 0건'}</span><div class="actions"><button type="button" data-action="list-page" data-id="${kind}:${p.page-1}" ${p.page===1?'disabled':''}>이전</button><span aria-live="polite">${p.page} / ${p.pages} 페이지</span><button type="button" data-action="list-page" data-id="${kind}:${p.page+1}" ${p.page===p.pages?'disabled':''}>다음</button></div></nav>`;}
function filteredCustomers(){
 return all('customer').filter(c=>!c.deleted_at&&matches(c)&&(
  statusFilter==='전체'||cases(c.id).some(p=>p.status===statusFilter)
 )).sort(byNewest);
}

function customerDirectoryRows(items,status){
 const recent=new Map(), today=S.today();
 for(const entry of S.records){
  if(!['activity','consultation'].includes(entry.kind)||entry.deleted_at||entry.schedule_id||entry.schedule_status||!entry.date||entry.date>today)continue;
  if(entry.date>(recent.get(entry.customer_id)||''))recent.set(entry.customer_id,entry.date);
 }
 return items.map(c=>{
  const purchase=(status==='전체'?null:cases(c.id).find(p=>p.status===status))||firstCase(c.id);
  return `<tr>${customerCells(c,purchase,'customers')}<td>${date(recent.get(c.id))}</td></tr>`;
 });
}
function crmOverviewFilters(){
 const group=(name,label,items,active)=>`<div class="crm-overview-filter" role="group" aria-label="${label}"><b>${label}</b>${items.map(x=>`<button type="button" data-action="${name}" data-id="${x}" class="${x===active?'active':''}" aria-pressed="${x===active}">${x}</button>`).join('')}</div>`;
 return `<div class="crm-overview-filters">${group('overview-timing','구매시기',['전체','이번 달','다음 달','미정'],purchaseTimeFilter)}${group('overview-contact','다음 연락',['전체','오늘','기한 지남'],contactDueFilter)}</div>`;
}
function customerOverviewRows(){
 const today=S.today(),notesBy=new Map(),tasks=dashboardTasks(S.records,today);
 for(const note of all('consultation'))if(note.date&&note.date<=today)(notesBy.get(note.customer_id)||notesBy.set(note.customer_id,[]).get(note.customer_id)).push(note);
 const deliveredIds=new Set(all('contract').filter(t=>t.status==='delivered').map(t=>t.customer_id));
 return filteredCustomers().flatMap(c=>{
  if(deliveredIds.has(c.id))return [];
  const available=cases(c.id),eligible=available.filter(p=>p.status==='상담중'&&(!modelFilter||p.model===modelFilter||p.model2===modelFilter));
  if(!eligible.length||available.some(p=>p.status==='출고'))return [];
  const ids=new Set(eligible.map(p=>p.id)),n=(notesBy.get(c.id)||[]).filter(n=>ids.has(n.case_id)).sort(byNewest)[0];
  const p=(n&&eligible.find(p=>p.id===n.case_id))||eligible[0];
  const timing=n?.intake?.timing?.trim()||(!n?.intake&&(p.purchase_timing||p.purchase_date))||'', task=nextContactTask(tasks,c.id,p?.id),due=task?.date||'';
  const dueState=due===today?'오늘':due&&due<today?'기한 지남':'';
  return {c,p,n,timing,task,due,dueState,bucket:timingBucket(timing,n?.date,today)};
 }).filter(r=>(purchaseTimeFilter==='전체'||r.bucket===purchaseTimeFilter)&&(contactDueFilter==='전체'||r.dueState===contactDueFilter))
 .sort((a,b)=>compareOverviewPriority(a,b)||String(b.n?.date||'').localeCompare(String(a.n?.date||''))||(a.n&&b.n?byNewest(a.n,b.n):byNewest(a.c,b.c)));
}
function customerList(){
 const list=customerOverviewRows(),paging=paginateList(list,'customers');
 const rows=paging.items.map(({c,p,n,timing,task,due,dueState})=>{
  const href='#customers/'+encodeURIComponent(c.id),reason=n?.intake?.reason?.trim()||'',status=p?.status;
  const v=n?.intake;
  const model=detailModel(p)==='—'?(v?.model||'미등록'):detailModel(p);
  const colors=p.color||p.interior_color?`<div class="overview-colors"><span>외장 ${esc(p.color||'—')}</span><span>내장 ${esc(p.interior_color||'—')}</span></div>`:'—';
  const completed=[['test_drive','시승'],['quote','견적']].filter(([k])=>caseCompletionDate(c,p,k)).map(([,label])=>badge(label)).join('');
  const displayedTiming=timing||'미정';
  const payment=(v?paymentSummary(v):p.purchase_method)||'—';
  const progressText=overviewProgress(n);
  const progress=['견적 완료','시승 완료'].includes(progressText)&&completed?(v?.progress==='진행 중'?'진행 중':'—'):progressText;
  return `<tr data-overview-href="${href}"><td><a href="${href}"><b>${esc(c.name)}</b></a><span class="overview-name-badges">${status?customerCaseStatus(p):''}${profilePurchaseBadges(cases(c.id))}${c.insurance?badge('보험가입'):''}${lightningButton(c)}</span></td><td>${esc(model)}</td><td>${colors}</td><td><span class="overview-milestones">${completed||'—'}</span></td><td>${esc(displayedTiming)}</td><td>${esc(payment)}</td><td>${esc(progress)}</td><td><span class="${reason?'overview-reason':'muted'}" title="${esc(reason)}">${esc(reason||'미확인')}</span></td><td title="${esc(task?.content||task?.title||'')}">${due?date(due):'—'}${dueState?` <span class="overview-due ${dueState==='오늘'?'due-today':'due-over'}">${dueState}</span>`:''}</td></tr>`;
 });
 return '<div class="customer-list-page customer-overview-page">'+heading('고객관리','상담중인 고객만 표시합니다. 전체 고객은 기존 목록 보기에서 확인할 수 있습니다.',btn('기존 목록 보기','legacy-customer-directory')+btn('+ 신규상담','new-customer-intake','','primary'))+
 `<section class="card">${filters(false)}${crmOverviewFilters()}<div class="overview-count"><span class="search-count" aria-live="polite">검색 결과 ${list.length}명</span><small>⚡ 번개표시 → 다음 연락일 빠른 순</small></div>
 ${table(['고객명','관심차종','색상','시승 및 견적','구매시기','구매방법','진행상태','고민 이유','다음 연락일'],rows)}${pageControls(paging,'customers')}</section></div>`;
}
function showLegacyCustomerDirectory(){
 let page=1;
 const size=15,types=['전체',...statuses];
 modal('기존 고객관리 목록',`<div class="legacy-directory"><p class="small muted">기존 고객관리 열 구성입니다. 고객명을 누르면 상세 화면으로 이동합니다.</p><div class="legacy-directory-filters">
 ${field('고객 검색','legacy_search','','search','placeholder="고객명, 휴대폰, 차종, 상담내용"')}
 ${select('고객상태','legacy_status',types,'전체')}
 ${select('차종','legacy_model',choices('models'))}
 ${select('유입경로','legacy_source',choices('sources'))}
 ${field('등록일 시작','legacy_start','','date')}${field('등록일 종료','legacy_end','','date')}
 </div><div data-legacy-results></div></div>`,()=>{},'검색');
 const f=$('#modal-form'),results=f.querySelector('[data-legacy-results]');
 const paint=()=>{
  const d=formData(f),q=(d.legacy_search||'').trim().toLowerCase(),status=d.legacy_status||'전체';
  const list=all('customer').filter(c=>{
   if(c.deleted_at)return false;
   const ps=cases(c.id),registered=registrationDay(c);
   if(status!=='전체'&&!ps.some(p=>p.status===status))return false;
   if(d.legacy_model&&!ps.some(p=>[p.model,p.model2].includes(d.legacy_model)))return false;
   if(d.legacy_source&&c.source!==d.legacy_source)return false;
   if((d.legacy_start&&registered<d.legacy_start)||(d.legacy_end&&registered>d.legacy_end))return false;
   if(!q)return true;
   const words=[c.name,c.phone,formatPhone(c.phone),...ps.map(p=>detailModel(p)),...all('consultation').filter(n=>n.customer_id===c.id).map(n=>n.content)].join(' ').toLowerCase();
   return words.includes(q)||words.replaceAll('-','').includes(q.replaceAll('-',''));
  }).sort(byNewest);
  const pages=Math.max(1,Math.ceil(list.length/size));page=Math.min(Math.max(1,page),pages);
  results.innerHTML=`<p class="small muted" role="status">검색 결과 ${list.length}명</p>${table([...listHeads,'최근 활동일'],customerDirectoryRows(list.slice((page-1)*size,page*size),status))}<div class="list-pagination"><span>${page} / ${pages} 페이지</span><div class="actions"><button type="button" data-legacy-page="-1" ${page===1?'disabled':''}>이전</button><button type="button" data-legacy-page="1" ${page===pages?'disabled':''}>다음</button></div></div>`;
 };
 f.querySelector('.dialog-actions').innerHTML=btn('닫기','close');modalSubmit=null;
 f.addEventListener('input',e=>{if(!e.isComposing){page=1;paint();}});
 f.addEventListener('compositionend',()=>{page=1;paint();});
 f.addEventListener('change',()=>{page=1;paint();});
 results.addEventListener('click',e=>{const pager=e.target.closest('[data-legacy-page]');if(pager){page+=Number(pager.dataset.legacyPage);paint();}if(e.target.closest('a[href^="#customers/"]'))close();});
 paint();
}
function progress(casesIds){const c=customer(rec(casesIds[0])?.customer_id);if(!c)return '';return `<div class="progress-badges">${[['test_drive','시승완료'],['quote','견적완료']].map(([key,label])=>{const item=customerCheck(c,key);return item.done?`<div>${badge(label)}<time>${date(item.date)}</time></div>`:'';}).join('')}</div>`;}
function files(owner,editable=false){const deleted=new Set([...(S.settings.deleted_file_ids||[]),...S.queue.filter(op=>op.action==='file.delete').map(op=>op.data.id)]);const fs=[...S.fileList,...S.attachments].filter(f=>f.owner_id===owner&&!deleted.has(f.id));return fs.length?`<div class="file-list">${fs.map(f=>`<span class="file-entry"><a href="/api/files/${f.id}" data-file="${f.id}">▤ ${esc(f.name)}${f.blob?' · 대기':''}</a>${editable?btn('삭제','delete-case-file',f.id,'text-button danger'):''}</span>`).join('')}</div>`:''}
function customerSharedFiles(customerId,contractId,editableAll=false){const owners=new Set([customerId,...S.records.filter(r=>r.customer_id===customerId&&['case','consultation','contract','aftercare'].includes(r.kind)).map(r=>r.id)]);return [...owners].map(owner=>files(owner,editableAll||owner===contractId)).join('');}
function notesView(list,editable=false){return list.length?list.sort(byNewest).map(n=>n.cancelledHistory?`<article class="record"><div class="record-title">${badge('해약')}<time>${date(n.date)}</time></div>${btn(esc(n.content),'view-cancellation',n.id,'text-button history-summary')}</article>`:`<article class="record"><div class="record-title">${btn(`${n.number}차 상담`,'view-consultation',n.id,'text-button')}<time>${date(n.date)}</time>${!n.intake?'<span class="small muted">기존 메모</span>':''}${btn('기록지 수정','edit-consultation',n.id,'text-button')}</div><p>${esc(n.content)}</p>${consultationChecks(n,editable)}${files(n.id)}</article>`).join(''):empty('아직 상담 기록이 없습니다.');}
function customerCaseStatus(p){const status=caseDisplayStatus(S.records,p);if(status!=='해약')return badge(status);const t=all('contract').filter(t=>t.case_id===p.id&&t.status==='cancelled').sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')))[0];return `${badge('해약')}<time class="customer-cancel-date">${date(t?.cancel_date)}</time>`;}
function profileIcon(kind){const paths={phone:'M5 3h4l2 5-3 2a14 14 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2C9 21 3 15 3 5a2 2 0 0 1 2-2',mail:'M3 5h18v14H3z M3 5l9 8 9-8',date:'M4 5h16v16H4z M8 2v6 M16 2v6 M4 11h16',user:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21v-3a8 6 0 0 1 16 0v3z',tag:'M3 3h8l10 10-8 8L3 11z M7 7h.1',pin:'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0 M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0'};return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[kind]||paths.user}"/></svg>`;}
function profileInfo(label,value,icon,full=false){return `<div class="profile-info-item ${full?'profile-info-wide':''}"><span class="profile-info-icon">${profileIcon(icon)}</span><div><small>${label}</small><div class="profile-info-value">${value}</div></div></div>`;}
function caseCompletionDate(c,p,key,notes=all('consultation').filter(n=>n.case_id===p.id).sort(byNewest)){
 const entry=notes.find(n=>n[key]),legacy=customerCheck(c,key);
 if(entry)return entry.date||'';
 return legacy.done&&(legacy.case_id===p.id||(!legacy.case_id&&cases(c.id).length===1))?(legacy.date||''):'';
}
function profileVehicleRows(c,ps){
 if(!ps.length)return esc(source(c));
 return `<span class="profile-header-cases" aria-label="차종별 고객상태">${ps.map(p=>{
  const name=[...new Set([p.model,p.trim].filter(Boolean))].join(' · ')||'차종 미등록';
  const notes=all('consultation').filter(n=>n.case_id===p.id).sort(byNewest);
  const completed=[['test_drive','시승완료'],['quote','견적완료']].map(([key,label])=>{
   const when=caseCompletionDate(c,p,key,notes);
   return when?`<span class="profile-header-completion">${badge(label)}<time>${date(when)}</time></span>`:'';
  }).join('');
  return `<span class="profile-header-case"><strong class="profile-header-model">${esc(name)}</strong><span class="profile-header-source">${esc(source(c))}</span><span class="profile-header-case-status">${customerCaseStatus(p)}</span>${completed?`<span class="profile-header-milestones">${completed}</span>`:''}</span>`;
 }).join('')}</span>`;
}
function profilePurchaseBadges(ps){
 return [[ps.some(p=>p.other_dealer_purchase_date),'타딜러 구매'],[ps.some(p=>p.competitor_purchase_date),'타사차량 구매']].filter(([show])=>show).map(([,label])=>badge(label)).join('');
}
function profilePurchaseActions(p){
 if(!p||!statuses.slice(0,3).includes(p.status))return '';
 const changes=[['other_dealer_purchase_date','타딜러 구매','profile-other-purchase'],['competitor_purchase_date','타사차량 구매','profile-competitor-purchase']].filter(([key])=>!p[key]);
 return (changes.length?`<span class="profile-purchase-actions" aria-label="구매 상태 등록">${changes.map(([,label,action])=>btn(label,action,p.id,'text-button')).join('')}</span>`:'')+btn('계약 처리','convert',p.id,'primary');
}
function interestCaseBadges(customerId,ps,selected){
 if(!ps.length)return '<small class="muted">등록된 관심차종이 없습니다.</small>';
 const base='#customers/'+encodeURIComponent(customerId),pill=(title,href,active)=>`<a href="${href}" class="interest-case-badge${active?' selected':''}"${active?' aria-current="true"':''}>${esc(title)}</a>`;
 const visible=[...ps].reverse();
 return `<nav class="interest-case-badges" aria-label="관심차종과 상담이력">${pill('전체 상담이력',base,!selected)}${visible.map((p,i)=>{const name=p.trim||p.model||'차종 미등록';const repeated=visible.filter(x=>(x.trim||x.model||'차종 미등록')===name).length>1;return pill(repeated?name+' · '+(i+1):name,base+'?case='+encodeURIComponent(p.id),selected===p.id);}).join('')}</nav>`;
}
function removedInterestVehicles(cid){
 const archived=all('case').filter(p=>p.customer_id===cid&&p.interest_removed_at).sort(byNewest);
 if(!archived.length)return '';
 return `<details class="removed-interest"><summary>목록에서 삭제한 관심차종 (${archived.length})</summary>${archived.map(p=>`<div><span>${esc(p.trim||p.model||'차종 미등록')}</span>${btn('복원','restore-interest',p.id,'text-button')}</div>`).join('')}</details>`;
}
function customerDetail(id){
 const c=customer(id);if(!c||c.deleted_at)return heading('고객을 찾을 수 없습니다.','','<a href="#customers">고객 목록</a>');
 const ps=cases(id),picked=ps.find(p=>p.id===new URLSearchParams(location.hash.split('?')[1]||'').get('case')),current=picked||(route().page==='consultations'&&ps.find(p=>p.id===route().id))||firstCase(id),timeline=all('activity').filter(a=>a.customer_id===id&&(!picked||!a.case_id||a.case_id===picked.id)&&!a.deleted_at&&a.schedule_status!=='삭제'&&(!a.schedule_id||!rec(a.schedule_id)?.deleted_at&&!rec(a.schedule_id)?.google_deleted)).sort(byNewest),cs=all('consultation').filter(n=>n.customer_id===id&&(!picked||n.case_id===picked.id));
 const cancellations=all('contract').filter(n=>n.customer_id===id&&n.status==='cancelled');
 return '<div class="customer-profile-page">'+heading(esc(c.name)+profilePurchaseBadges(picked?[picked]:ps)+(isDeliveredCustomer(S.records,id)?'<span class="delivered-customer-badge">출고고객</span>':'')+(c.insurance?`<span class="insurance-customer-badge" title="${esc(c.insurance)}">보험가입</span>`:'')+`<span class="profile-header-contact"><a href="tel:${esc(c.phone)}">전화</a><a href="#" data-action="message" data-id="${id}">문자</a><a href="#" data-action="contact" data-id="${id}">연락처 저장</a></span>`,`<span class="profile-header-phone">${formatPhone(c.phone)}</span> ${profileVehicleRows(c,ps)}`,profilePurchaseActions(current)+btn('+ 상담 추가','customer-consultation',id)+btn('기본정보 수정','edit-customer',id)+btn('휴지통으로 이동','trash',id,'danger'))+`<section class="card customer-profile-card"><div class="card-head"><h2>${profileIcon('user')}고객 기본정보</h2>${canChooseGrade(c.id)?select('고객등급','customer_grade',['일반','우수','VIP'],c.customer_grade||'일반','data-customer-grade="'+id+'"'):''}</div><div class="customer-basic-grid">${profileInfo('전화번호',esc(c.phone?formatPhone(c.phone):'미등록'),'phone')}${profileInfo('이메일',esc(c.email||'미등록'),'mail')}${profileInfo('생년월일',esc(c.birth_date?date(c.birth_date):'미등록'),'date')}${profileInfo('성별',esc(c.gender||'미등록'),'user')}${profileInfo('고객등록일',esc(registrationDay(c)?date(registrationDay(c)):'미등록'),'date')}${profileInfo('고객메모',`<span class="profile-memo-scroll" role="region" aria-label="고객메모" tabindex="0">${esc(c.memo||'미등록')}</span>`,'tag')}${c.insurance?profileInfo('보험가입',esc(c.insurance),'tag'):''}${profileInfo('주소',esc(customerAddress(c)),'pin',true)}</div></section><div class="detail-grid customer-unified-detail"><div class="stack"><section class="card compact-interest"><div class="card-head compact-interest-head"><h2>관심차종</h2>${btn('+ 추가','new-case',id,'text-button')}${interestCaseBadges(id,ps,picked?.id)}</div>${current?unifiedPurchaseCards(current,c,!!picked):''}${removedInterestVehicles(id)}</section><section class="card"><div class="card-head"><h2>상담 내용</h2>${cs.length?btn('고객 상담기록지','customer-sheet-view',id,'text-button'):''}</div>${notesView([...cs,...cancellationHistory(S.records,picked?.id||null,id)])}</section>${detailUtilities(c,cs,ps,current,picked?.id)}${cancellations.length?`<section class="card"><h2>해약 이력 · 누적 ${cancellations.length}회</h2>${cancellations.map(t=>`<div class="record"><time>${date(t.cancel_date)}</time><p>${esc(t.model)} · ${esc(t.cancel_reason)}</p></div>`).join('')}</section>`:''}</div><section class="card"><h2>고객 타임라인</h2><div class="timeline">${unifiedTimeline(timeline)}</div></section></div></div>`;
}
function unifiedChecklist(c,list){return `<div class="compact-check-content"><div class="card-head"><div class="actions">${btn('설정','consult-check-settings',c.id,'text-button')}${btn('초기화','reset-custom-checks',c.id,'text-button')}</div></div><div class="contract-check-strip">${(c.custom_consultation_checks||[]).map((item,i)=>item.text.trim()?`<label class="contract-check-tile ${item.done?'done':''}"><input type="checkbox" data-consult-check="${c.id}:${i}" ${item.done?'checked':''}><span>${esc(item.text)}<small>${item.done&&item.date?date(item.date):'미완료'}</small></span></label>`:'').join('')||'<p class="muted">체크 항목 설정에서 항목을 입력하세요.</p>'}</div>${Object.keys(c.consultation_checklist||{}).length?`<details class="legacy-checks"><summary>기존 체크 상태</summary>${checklistItems.filter(([key])=>c.consultation_checklist[key]).map(([key,label])=>`<span class="small">${esc(label)} · ${customerCheck(c,key).done?date(customerCheck(c,key).date):'미완료'} </span>`).join('')}</details>`:''}${list.some(n=>n.consultation_checks?.length)?`<details class="legacy-checks"><summary>기존 상담 체크항목</summary>${list.filter(n=>n.consultation_checks?.length).map(n=>`<div><small>${date(n.date)}</small>${consultationChecks(n,true)}</div>`).join('')}</details>`:''}</div>`; }
function detailUtilities(c,cs,ps,current,onlyCase=''){
 const forCase=n=>n.customer_id===c.id&&(!onlyCase||n.case_id===onlyCase),id=c.id,owners=[...(onlyCase?ps.filter(p=>p.id===onlyCase):ps),...all('consultation').filter(forCase),...all('contract').filter(forCase),...all('aftercare').filter(forCase)];
 const attachments=owners.map(n=>files(n.id)).join(''),checks=(c.custom_consultation_checks||[]).filter(x=>x.text?.trim());
 return `<section class="card customer-detail-utilities" aria-label="체크리스트 및 첨부파일"><details><summary>체크리스트<span>${checks.length?`${checks.filter(x=>x.done).length}/${checks.length} 완료`:'항목 보기'}</span></summary>${unifiedChecklist(c,cs)}</details><div class="detail-file-utility"><details><summary>첨부파일<span>${attachments?'파일 보기':'파일 없음'}</span></summary><div class="detail-utility-content">${attachments||'<p>첨부파일이 없습니다.</p>'}</div></details>${current?btn('+ 파일 첨부','attach-customer-detail',id,'text-button'):''}</div></section>`;
}
function unifiedTimeline(items){
 const grouped=new Map();for(const a of items){const k=String(a.date||a.created_at||'').slice(0,10);if(!grouped.has(k))grouped.set(k,[]);grouped.get(k).push(a);}
 return [...grouped].map(([day,rows])=>`<article class="record"><time>${date(day)}</time><p>${rows.map(a=>(a.activity_type?badge(a.activity_type)+' ':'')+esc(String(a.content||'').replace(/\s+/g,' '))+pending(a)).join(' · ')}</p></article>`).join('');
}
function unifiedPurchaseCards(p,c,selected=false){
 const id=p.id,active=statuses.slice(0,3).includes(p.status),ns=all('consultation').filter(n=>n.case_id===id).sort(byNewest),latest=ns[0],last=latest?.intake||{};
 const state=(k,t)=>{const when=caseCompletionDate(c,p,k,ns);return `<div>${badge(when?t:'미진행')} <small>${when?date(when):''}</small></div>`;};
 const contract=all('contract').find(t=>t.case_id===id&&t.status!=='cancelled');
 return `<div class="unified-purchase-grid">
 <article class="card vehicle-info-card compact-vehicle"><div class="card-head"><h3>관심차량</h3>${active?`<div class="actions">${btn('차량변경','unified-vehicle',id,'text-button')}${selected&&cases(c.id).length>1&&!all('contract').some(t=>t.case_id===id)?btn('삭제','remove-interest',id,'text-button danger'):''}</div>`:''}</div><div class="compact-vehicle-body"><img class="consultation-car" src="${vehiclePhotos[p.model]?'/vehicles/'+vehiclePhotos[p.model]+'.png':'/vehicle-default.svg'}" alt=""><div class="compact-vehicle-text"><b>${esc(p.model||'차종 미정')}</b>${p.trim&&p.trim!==p.model?`<p>${esc(p.trim)}</p>`:''}<dl class="detail-vehicle-colors"><div><dt>외장색상</dt><dd>${esc(p.color||'미정')}</dd></div><div><dt>내장색상</dt><dd>${esc(p.interior_color||'미정')}</dd></div></dl></div></div></article>
 <article class="card detail-intake-card"><div class="card-head"><h3>구매정보</h3>${latest?btn('기록지 수정','edit-consultation',latest.id,'text-button'):''}</div>${intakePurchaseSummary(latest,p,c)}</article>
 <article class="card"><h3>진행상태</h3>${state('test_drive','시승완료')}${state('quote','견적완료')}<div class="detail-customer-status"><span>고객상태</span>${active?`<button type="button" class="overview-manual-status" data-action="manual-customer-status" data-id="${esc(id)}" aria-label="고객상태 선택: ${esc(p.status)}">${customerCaseStatus(p)}<span aria-hidden="true">▾</span></button>`:customerCaseStatus(p)}</div>${!active&&contract?`<a href="#${p.status==='출고'?'deliveries':'contracts'}/${esc(contract.id)}">${p.status==='출고'?'출고':'계약'} 상세</a>`:''}</article>${unifiedTaskCard(c,p)}</div>`;
}

function purchaseSpecialMemo(p){
 const editable=statuses.slice(0,3).includes(p.status);
 return editable?`<form class="purchase-special-form" id="purchase-special-form" data-id="${esc(p.id)}"><label><span>특이사항</span><textarea name="special_note" rows="1" maxlength="1000" placeholder="직접 입력">${esc(p.special_note||'')}</textarea></label><button type="submit">저장</button></form>`:`<div class="purchase-special-read"><b>특이사항</b><span>${esc(p.special_note||'미기록')}</span></div>`;
}
function intakePurchaseSummary(note,p,c){
 const v=note?.intake,rows=v?[
 ['구매시기',v.timing],['결제 방식',paymentSummary(v)],['구매 유형',v.purchase_types?.length?v.purchase_types.join(' · '):v.purchase],
 ['상담 경로',[v.channel,...(v.online_sources||[])].filter(Boolean).join(' · ')]
 ]:[['구매시기',p.purchase_timing||p.purchase_date],['결제 방식',p.purchase_method],['상담 경로',c.source?source(c):'']];
 return `<p class="detail-intake-caption">${v?'최근 상담일지 · '+date(note.date):'상담일지 항목 미기록 · 기존 등록 정보'}</p><dl class="detail-intake-values">${rows.map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value||'미기록')}</dd></div>`).join('')}</dl><div class="purchase-owned-note"><dl><div><dt>현재 보유차종</dt><dd>${esc(v?.owned||'미기록')}</dd></div></dl>${purchaseSpecialMemo(p)}</div>`;
}
function unifiedTaskCard(c,p){
 const tasks=dashboardTasks(S.records,S.today()).filter(t=>t.customer_id===c.id&&(!t.case_id||t.case_id===p.id));
 return `<article class="card compact-task-card"><h3>할 일 추가</h3>${btn('+ 할 일','customer-detail-task',p.id,'primary')}${tasks.length?`<ul>${tasks.slice(0,3).map(t=>`<li><time>${date(t.date)}</time> · ${esc(t.content||t.title||'할 일')}</li>`).join('')}</ul>${tasks.length>3?`<small>외 ${tasks.length-3}건</small>`:''}`:'<p class="small muted">예정된 할 일 없음</p>'}</article>`;
}
function crmVehicleSelect(p={}){
 const combinations=exteriorCombinations(p.model,p.trim),exteriors=Object.keys(combinations);
 return select('관심 차종','model',choices('models'),p.model)+select('트림','trim',S.settings.model_trims?.[p.model]||[],p.trim)+
 select('외장색상','color',exteriors,p.color)+select('내장색상','interior_color',interiorOptions(combinations,p.color),p.interior_color)+
 '<small class="muted span2" data-color-note>홈페이지에 등록된 차종·트림별 색상 기준입니다.</small>';
}
function bindCrmVehicle(f){
 const model=f.elements.model,trim=f.elements.trim,ext=f.elements.color,seat=f.elements.interior_color,note=f.querySelector('[data-color-note]');
 const update=(name)=>{
  if(name==='model')trim.innerHTML=option(S.settings.model_trims?.[model.value]||[],'','트림 선택');
  const combinations=exteriorCombinations(model.value,trim.value),exteriors=Object.keys(combinations);
  const reset=['model','trim'].includes(name),extValue=reset&&!exteriors.includes(ext.value)?'':ext.value;
  ext.innerHTML=option(exteriors,extValue,'미정');
  const seats=interiorOptions(combinations,extValue);
  seat.innerHTML=option(seats,(reset||name==='color')&&!seats.includes(seat.value)?'':seat.value,'미정');
  note.textContent=exteriors.length?'홈페이지 기준이며, 내장색상은 외장 조합에 따라 달라집니다.':trim.value?'홈페이지에 등록된 색상이 없습니다.':'차종과 트림을 선택하면 홈페이지 색상이 표시됩니다.';
 };
 update('');
 f.addEventListener('change',e=>{if(['model','trim','color'].includes(e.target.name))update(e.target.name);});
}
function consultationStatus(){const value=new URLSearchParams(location.hash.split('?')[1]||'').get('status');return statuses.slice(0,3).includes(value)?value:'전체';}
function consultationList(){
 const filter=consultationStatus();
 const list=all('case').filter(p=>statuses.slice(0,3).includes(p.status)&&(filter==='전체'||p.status===filter)&&activeCustomer(p.customer_id)&&matches(customer(p.customer_id),[p])&&(!lightningOnly||customer(p.customer_id).hot_customer)).sort((a,b)=>consultationSort==='고객상태순'?statuses.indexOf(a.status)-statuses.indexOf(b.status)||byNewest(a,b):byNewest(a,b));
 const paging=paginateList(list,'consultations');
 return heading('상담','계약 전환 전까지의 구매 건을 관리합니다.',btn('+ 고객 등록','new-customer','','primary'))+`<section class="card">${filters(false)}<div class="filter-row"><button type="button" data-action="lightning-filter" class="lightning-filter ${lightningOnly?'active':''}" aria-pressed="${lightningOnly}">⚡ 번개 지정 고객만</button>${['전체',...statuses.slice(0,3)].map(x=>`<a class="consultation-status ${filter===x?'active':''}" data-status-tone="${x}" href="#consultations${x==='전체'?'':'?status='+encodeURIComponent(x)}" ${filter===x?'aria-current="true"':''}>${x}</a>`).join('')}</div><div class="consultation-sort"><label>정렬<select id="consultation-sort">${['고객상태순','등록일 최신순'].map(x=>`<option ${x===consultationSort?'selected':''}>${x}</option>`).join('')}</select></label><small class="muted">고객상태순: 상담중 → 가망고객 → 잠재고객</small></div>${table([...listHeads.slice(0,-1),'구매예정',listHeads.at(-1)],paging.items.map(p=>`<tr>${customerCells(customer(p.customer_id),p,'consultations')}</tr>`))}${pageControls(paging,'consultations')}</section>`;
}
let purchaseMethodSave=Promise.resolve();
const consultationDrafts=new Map(),purchaseDrafts=new Map(),checklistDrafts=new Map(),historyLimits=new Map();
const vehiclePhotos={'DOLPHIN':'dolphin','ATTO 3':'atto3','SEAL':'seal','SEALION 7':'sealion7','SEALION 6 DM-i':'sealion6'};
const checklistItems=[['vehicle','차량 설명'],['options','옵션 설명'],['price','가격 안내'],['promotion','프로모션 안내'],['subsidy','보조금 안내'],['finance','금융·할부 안내'],['test_drive','시승 완료'],['quote','견적 안내']];
function customerCheck(c,key){if(c.consultation_checklist&&key in c.consultation_checklist)return c.consultation_checklist[key];if(['test_drive','quote'].includes(key)){const n=all('consultation').filter(n=>n.customer_id===c.id&&n[key]).sort(byNewest)[0];if(n)return {done:true,date:n.date,legacy:true};}return {done:false,date:''};}
function progressButton(c,p,key,label){const state=customerCheck(c,key);return `<div>${btn(label,'toggle-progress',p.id+':'+key,'progress-toggle '+(state.done?'is-complete':''))}<small>${state.done?date(state.date):'미완료'}</small></div>`;}
function consultationAttachments(p){const owners=[p.id,...S.records.filter(n=>n.kind==='consultation'&&n.case_id===p.id).map(n=>n.id)];return owners.map(id=>files(id,true)).join('')||'<span class="small muted">첨부파일이 없습니다.</span>';}
function consultationDetail(id){
 const p=rec(id),c=p&&customer(p.customer_id);if(!p||!c||c.deleted_at)return heading('상담을 찾을 수 없습니다.');
 const list=all('consultation').filter(n=>n.case_id===id).sort(byNewest),active=statuses.slice(0,3).includes(p.status),limit=historyLimits.get(id)||5;
 const history=[...list,...cancellationHistory(S.records,id)].sort(byNewest);
 if(!consultationDrafts.has(id))consultationDrafts.set(id,{date:S.today(),id:S.id(),schedule_id:S.id(),task_id:S.id(),followup_date:S.today(),followup_time:'',content:'',followup_content:''});
 if(!consultationDrafts.get(id).date_changed)consultationDrafts.get(id).date=S.today();
 const d=consultationDrafts.get(id),purchase=purchaseDrafts.get(id)||{purchase_method:p.purchase_method,purchase_timing:p.purchase_timing,source:c.source,sns:c.sns};
 return `<div class="consultation-page">`+heading('상담','',`<a href="#consultations" class="small">상담 목록</a>${active?(p.competitor_purchase_date?'':btn('타사차량 구매','competitor-purchase',id,'competitor-purchase-button'))+(p.other_dealer_purchase_date?'':btn('타딜러 구매','other-dealer-purchase',id,'other-dealer-purchase-button'))+btn('계약 처리','convert',id,'primary'):''}`)+`<div id="page-error" class="error"></div><section class="consultation-top">
 <article class="card customer-info-card"><div class="card-head"><h2>고객정보</h2>${btn('고객정보 수정','edit-customer',c.id,'text-button')}</div><div class="consultation-customer-name"><strong class="consultation-name">${esc(c.name)}</strong>${lightningButton(c)}${p.competitor_purchase_date?badge('타사차량 구매') : ''}${p.other_dealer_purchase_date?badge('타딜러 구매'):''}</div><div class="customer-phone"><a href="tel:${esc(c.phone)}">${formatPhone(c.phone)}</a>${btn('복사','copy-phone',c.id,'text-button')}</div><p class="small muted">등록일 ${date(registrationDay(c))}</p>${caseDisplayStatus(S.records,p)==='해약'?`<div class="consultation-cancel-status">${badge('해약')}<time>${date(all('contract').filter(t=>t.case_id===p.id&&t.status==='cancelled').sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')))[0]?.cancel_date)}</time></div>`:''}${active?select('고객상태','consultation_status',statuses.slice(0,3),p.status,'data-case="'+id+'"'):badge(caseDisplayStatus(S.records,p))}${btn(esc(c.memo||'메모 입력'),'edit-customer-memo',c.id,'customer-memo text-button')}</article>
 <article class="card vehicle-info-card"><div class="card-head"><h2>관심차량</h2>${active?btn('차량변경','change-vehicle',id,'text-button'):''}</div><img class="consultation-car" src="${vehiclePhotos[p.model]?'/vehicles/'+vehiclePhotos[p.model]+'.png':'/vehicle-default.svg'}" alt="${esc(vehiclePhotos[p.model]?'BYD '+p.model+' 차량 사진':'차량 기본 이미지')}"><strong>${esc(p.model||'차종 미정')}</strong><p class="small">${esc(p.trim||'트림 미정')} · ${esc(p.color||'색상 미정')}</p>${p.model2?`<small>추가 관심 ${esc(p.trim2||p.model2)}</small>`:''}</article>
 <article class="card purchase-info-card"><div class="card-head"><h2>구매정보</h2></div>${active?`<form id="purchase-info-form" data-id="${id}">${purchaseField(purchase)}${select('유입경로','source',[...new Set([...choices('sources'),'기타'])],purchase.source&&!choices('sources').includes(purchase.source)?'기타':purchase.source)}<div id="purchase-source-other" class="${purchase.source==='기타'||purchase.source&&!choices('sources').includes(purchase.source)?'':'hidden'}">${field('유입경로 직접입력','source_other',purchase.source_other??(purchase.source&&!choices('sources').includes(purchase.source)?purchase.source:''),'text','maxlength="100" placeholder="유입경로를 입력하세요"')}</div><div id="purchase-sns" class="${purchase.source==='SNS'?'':'hidden'}">${select('SNS 세부항목','sns',choices('sns'),purchase.sns)}</div>${timingField({...p,...purchase})}<small class="muted">선택 즉시 저장 · 직접입력은 입력 후 다른 곳을 누르면 저장됩니다.</small></form>`:`<p>${esc(p.purchase_method||'미정')}</p><p>${esc(source(c))}</p><p>${esc(p.purchase_timing||p.purchase_date||'미정')}</p>`}</article>
 <article class="card progress-info-card"><div class="card-head"><h2>진행상태</h2></div>${progressButton(c,p,'test_drive','시승완료')}${progressButton(c,p,'quote','견적완료')}</article></section>
 <section class="consultation-middle"><article class="card consultation-history"><div class="card-head"><h2>상담이력</h2><small class="muted">최신순 · ${list.length}회</small></div>${table(['상담일','상담내용'],history.slice(0,limit).map(n=>`<tr><td>${btn(date(n.date),n.cancelledHistory?'view-cancellation':'view-consultation',n.id,'text-button')}</td><td>${n.cancelledHistory?badge('해약'):''}${btn(esc(n.content.replace(/\s+/g,' ')),n.cancelledHistory?'view-cancellation':'view-consultation',n.id,'text-button history-summary')}</td></tr>`))}${history.length>limit?btn('이전 상담 더 보기','more-consultations',id,'text-button'):''}</article>
 <article class="card inline-consultation"><div class="card-head"><h2>신규 상담등록</h2></div>${active?btn(list.length?'추가 상담':'상담입력','open-intake',id,'primary'):'<p class="muted">계약·출고 단계의 상담입니다.</p>'}</article></section>
 <section class="card consultation-checklist contract-check-card"><div class="card-head"><h2>상담 체크리스트</h2><div class="actions">${btn('체크 항목 설정','consult-check-settings',c.id,'text-button')}${btn('전체 초기화','reset-custom-checks',c.id,'text-button')}</div></div><div class="contract-check-strip">${(c.custom_consultation_checks||[]).map((item,i)=>item.text.trim()?`<label class="contract-check-tile ${item.done?'done':''}"><input type="checkbox" data-consult-check="${c.id}:${i}" ${item.done?'checked':''}><span>${esc(item.text)}<small>${item.done&&item.date?date(item.date):'미완료'}</small></span></label>`:'').join('')||'<p class="muted">체크 항목 설정에서 항목을 입력하세요.</p>'}</div>${Object.keys(c.consultation_checklist||{}).length?`<details class="legacy-checks"><summary>기존 체크 상태</summary>${checklistItems.filter(([key])=>c.consultation_checklist[key]).map(([key,label])=>`<span class="small">${esc(label)} · ${customerCheck(c,key).done?date(customerCheck(c,key).date):'미완료'} </span>`).join('')}</details>`:''}${list.some(n=>n.consultation_checks?.length)?`<details class="legacy-checks"><summary>기존 상담 체크항목</summary>${list.filter(n=>n.consultation_checks?.length).map(n=>`<div><small>${date(n.date)}</small>${consultationChecks(n,true)}</div>`).join('')}</details>`:''}</section>
 <section class="card consultation-files"><div class="card-head"><h2>첨부파일</h2>${btn('+ 파일 첨부','attach-case-files',id,'text-button')}</div><div class="attachment-strip">${consultationAttachments(p)}</div></section></div>`;
}
function contractListStatus(day,tone){return `<span class="contract-list-status ${day?tone:'incomplete'}" title="${day?date(day):'미완료'}">${day?'완료':'미완료'}</span>`;}
function contractListDay(day){return day?`<time datetime="${esc(day)}" title="${date(day)}">${esc(day.slice(5).replace('-','.'))}</time>`:'미정';}
let contractCalendarMonth='',contractCalendarSelected='',contractCalendarCollapsed=false;
function contractCalendarEntry(e,card=false){const content=`<span class="contract-event-name">${esc([e.name,e.model].filter(Boolean).join(' · '))}</span><span>· ${esc(e.label)}</span>${card?`<small>${esc([e.trim!==e.model?e.trim:'',e.time,e.memo].filter(Boolean).join(' · '))}</small>`:''}`,title=esc([e.name,e.model,e.label,e.time,e.memo].filter(Boolean).join(' · '));return card?`<a class="contract-agenda-item" href="#contracts/${e.contractId}" title="${title}">${content}</a>`:`<button type="button" class="contract-calendar-event" data-action="contract-calendar-day" data-id="${e.date}" title="${title}">${content}</button>`;}
function contractCalendar(){
 const today=S.today(),allowedMonths=contractCalendarMonths(today);contractCalendarMonth=contractCalendarVisibleMonth(contractCalendarMonth,today);if(contractCalendarSelected&&!allowedMonths.includes(contractCalendarSelected.slice(0,7)))contractCalendarSelected='';
 const events=groupedContractCalendarEvents(S.records),cells=calendarDays(contractCalendarMonth);while(cells.length%7)cells.push(null);
 const agendaDay=contractCalendarSelected||today,todays=events.filter(e=>e.date===agendaDay);
 return `<section class="card contract-month-calendar"><div class="card-head"><h2>계약관리 캘린더 <small>${contractCalendarMonth.replace('-','년 ')}월</small></h2><div class="actions">${allowedMonths.map((month,i)=>`<button type="button" data-action="contract-calendar-select-month" data-id="${month}" aria-pressed="${contractCalendarMonth===month}">${i?'다음 달':'이번 달'}</button>`).join('')}${btn(contractCalendarCollapsed?'펼치기':'접기','contract-calendar-collapse')}</div></div>${contractCalendarCollapsed?'':`<div class="contract-month-scroll"><div class="contract-month-grid">${['일','월','화','수','목','금','토'].map(d=>`<div class="weekday">${d}</div>`).join('')}${cells.map(day=>day?`<div data-action="contract-calendar-day" data-id="${day}" class="contract-calendar-cell ${day===today?'is-today':''} ${day===contractCalendarSelected?'selected':''}"><button type="button" class="contract-calendar-date" data-action="contract-calendar-day" data-id="${day}" aria-label="${day} 계약 일정 보기" aria-pressed="${day===contractCalendarSelected}">${Number(day.slice(-2))}</button>${events.filter(e=>e.date===day).map(e=>contractCalendarEntry(e)).join('')}</div>`:'<div class="contract-calendar-cell blank"></div>').join('')}</div></div>`}</section><section class="card contract-today"><div class="card-head"><h2>${agendaDay===today?'금일 계약 일정':'선택일 계약 일정'} <small>${date(agendaDay)} · ${todays.length}건</small></h2></div><div class="today-agenda-strip">${todays.length?todays.map(e=>contractCalendarEntry(e,true)).join(''):`<p class="muted">${agendaDay===today?'오늘 예정된 계약 일정이 없습니다':'해당 날짜에 예정된 계약 일정이 없습니다'}</p>`}</div></section>`;
}
function contractList(){
 const list=all('contract').filter(t=>t.status==='active'&&activeCustomer(t.customer_id)).sort((a,b)=>String(b.contract_date||'').localeCompare(String(a.contract_date||''))||byNewest(a,b));
 return contractCalendar()+'<div class="contract-list-heading">'+heading('계약목록','출고가 완료되지 않은 계약입니다.')+'</div>'+`<section class="card contract-list-card">${table(['계약일','고객명','계약차량','계약완료','차량배정','대금입금','등록예정일','출고예정일'],list.map(t=>{const vehicle=[t.model,t.trim&&t.trim!==t.model?t.trim:''].filter(Boolean).join(' · ');return `<tr data-contract-row="${t.id}"><td>${date(t.contract_date)}</td><td><a href="#contracts/${t.id}"><b>${esc(customer(t.customer_id).name)}</b></a></td><td title="${esc(vehicle)}">${esc(vehicle||'—')}</td><td>${contractListStatus(t.contract_date,'complete')}</td><td>${contractListStatus(S.contractProgress(t,'allocation'),'allocation')}</td><td>${contractListStatus(S.contractProgress(t,'payment'),'payment')}</td><td>${contractListDay(t.expected_registration)}</td><td>${contractListDay(t.expected_delivery)}</td></tr>`;}))}</section>`;
}
const contractSettingsOpen=new Set();
const checklist=['품의서 작성','보험가입여부','인도금 입금','차량배정'];
function contractDetail(id){
 const t=rec(id),c=t&&customer(t.customer_id);if(!t||!c||c.deleted_at)return heading('계약을 찾을 수 없습니다.');
 if(t.status==='cancelled')return heading('해약된 계약',esc(t.cancel_reason||''))+`<a href="#customers/${c.id}">고객 이력</a><section class="card"><h2>계약 첨부파일</h2>${files(id)}</section>`;
 const items=S.contractChecks(t),kind=t.registrant_type||'개인',memos=S.contractMemos(t,c.memo||'');
 return heading('계약',`${esc(c.name)} · ${formatPhone(c.phone)}`,`<a href="#consultations/${esc(t.case_id)}" class="button">상담내역</a>`+(t.status==='delivered'?`<a href="#deliveries/${id}">출고 상세</a>`:btn('계약 취소','cancel-contract',id,'danger')+btn('출고','deliver',id,'primary')))+`<form id="contract-form" data-id="${id}" data-version="${t.version}" class="consultation-page contract-page"><fieldset class="contract-editable" ${!['active','delivered'].includes(t.status)?'disabled':''}><section class="consultation-top">
 <article class="card customer-info-card"><div class="card-head"><h2>고객정보</h2>${btn('수정','contract-customer-edit',c.id,'text-button')}</div><h3 class="contract-customer-name"><a href="#customers/${c.id}">${esc(c.name)}</a>${badge(rec(t.case_id)?.status||'계약')}</h3><p>${formatPhone(c.phone)} ${btn('복사','copy-contract-phone',c.id,'text-button')}</p><p class="small muted">고객등록일 ${date(registrationDay(c))}</p><div class="contract-customer-memo"><b>메모</b><div class="contract-memo-list">${memos.length?memos.map(m=>`<div class="contract-memo-entry"><time>${m.date?date(m.date):'기존 메모 · 작성일 미기록'}</time>${btn(esc(m.content.replace(/\s+/g,' ').trim()),'view-contract-memo',id+':'+m.id,'contract-memo-preview text-button')}</div>`).join(''):'<p>등록된 메모가 없습니다.</p>'}</div></div></article>
 <article class="card"><div class="card-head"><h2>계약차량</h2></div><img id="contract-photo" class="consultation-car" src="${vehiclePhotos[t.model]?'/vehicles/'+vehiclePhotos[t.model]+'.png':'/vehicle-default.svg'}" alt="${esc(t.model||'계약차량')}"><div class="contract-fields">${vehicleFields(t).replace('관심차종','차종').replace('세부차종','트림')}${field('차대번호 (VIN)','vin',t.vin,'text','maxlength="17" pattern="[A-Za-z0-9]{0,17}"')}${field('차량번호','plate',t.plate,'text','maxlength="100"')}</div></article>
 <article class="card"><div class="card-head"><h2>계약정보</h2></div><div class="contract-fields">${field('계약일 *','contract_date',t.contract_date,'date','required')}${field('탁송예정일','expected_transport',t.expected_transport,'date')}${field('차량배정 예정일','expected_allocation',t.expected_allocation,'date')}${field('대금입금 예정일','expected_payment',t.expected_payment,'date')}${field('등록예정일','expected_registration',t.expected_registration,'date')}${field('출고예정일','expected_delivery',t.expected_delivery,'date')}${field('차량가격 (원)','price',money(t.price),'text','inputmode="numeric" data-money')}${field('할인 (원)','discount',money(t.discount),'text','inputmode="numeric" data-money')}${field('실구매가격 (원)','net_price',t.price===''||t.price==null?'':money(Number(t.price)-Number(t.discount||0)),'text','readonly')}${purchaseField(t)}</div></article>
 <article class="card contract-progress-card"><div class="card-head"><h2>진행상태</h2></div><div class="contract-progress-list">${contractProgressBadge('계약완료',t.contract_date,'complete',id,'',true)}${contractProgressBadge('차량배정',S.contractProgress(t,'allocation'),'allocation',id,'allocation')}${contractProgressBadge('대금입금',S.contractProgress(t,'payment'),'payment',id,'payment')}${contractProgressBadge('차량등록',S.contractProgress(t,'registration'),'delivery',id,'registration')}</div></article></section>
 <section class="consultation-middle contract-middle"><article class="card"><div class="card-head"><h2>등록자 정보</h2><label class="check"><input type="checkbox" data-registrant-same ${registrantMatchesCustomer(t,c)?'checked':''}>계약자와 동일</label></div><div class="registrant-options">${['개인','개인사업자','법인'].map(x=>`<label class="check"><input type="radio" name="registrant_type" value="${x}" ${kind===x?'checked':''}>${x}</label>`).join('')}</div><div class="contract-registrant-fields">${field('이름','registrant_name',t.registrant_name,'text','maxlength="500"')}${field('연락처','registrant_phone',t.registrant_phone,'tel','maxlength="500"')}${field('이메일','registrant_email',t.registrant_email,'email','maxlength="500"')}${field('주소','registrant_address',t.registrant_address,'text','maxlength="500"')}<div data-business ${kind==='개인'?'hidden':''}>${field('사업자등록번호','business_number',t.business_number,'text','maxlength="500"')}</div><div data-corporation ${kind!=='법인'?'hidden':''}>${field('법인등록번호','corporation_number',t.corporation_number,'text','maxlength="500"')}</div></div></article>
 <article class="card contract-work-card"><div class="card-head"><h2>메모</h2></div><label class="contract-work-label"><textarea name="contract_memo" maxlength="1000" aria-label="메모" placeholder="계약 관련 메모를 기록하세요."></textarea></label><div class="contract-work-footer"><small id="contract-memo-count">0 / 1,000자</small><small class="muted">입력 후 다른 곳을 누르면 자동 저장됩니다.</small></div></article></section>
 ${partiesCard(t)}<section class="card contract-check-card"><div class="card-head"><h2>계약 체크리스트</h2><div class="actions">${btn('체크 항목 설정','contract-check-settings',id,'text-button')}${btn('전체 초기화','contract-check-reset',id,'text-button')}</div></div><div class="contract-check-strip">${[...items].sort((a,b)=>Number(Boolean(a.completed_date))-Number(Boolean(b.completed_date))).map(x=>`<label class="contract-check-tile ${x.completed_date?'done':''}"><input type="checkbox" data-contract-check="${id}:${x.id}" ${x.completed_date?'checked':''}><span>${esc(x.label)}<small>${x.completed_date?date(x.completed_date):'미완료'}</small></span></label>`).join('')||'<p class="muted">체크 항목 설정에서 항목을 추가하세요.</p>'}</div><div id="contract-check-settings" ${contractSettingsOpen.has(id)?'':'hidden'}><p class="small muted">항목명을 바꿔도 기존 완료일은 유지됩니다. 항목 입력·수정 후 다른 곳을 누르면 자동 저장됩니다.</p><div id="contract-check-rows">${items.map(contractCheckRow).join('')}</div><div class="actions">${btn('+ 항목 추가','contract-check-add',id)}</div></div></section>
 </fieldset><section class="card consultation-files"><div class="card-head"><h2>첨부파일</h2>${btn('+ 파일 첨부','attach-case-files',id,'text-button')}</div><div class="attachment-strip">${customerSharedFiles(c.id,id)||'<p class="muted">첨부파일이 없습니다.</p>'}</div></section><div id="page-error" class="error"></div>${pending(t)}</form>`;
}
const money=v=>v===''||v==null?'':Number(v).toLocaleString('ko-KR',{maximumFractionDigits:2});
function contractProgressBadge(label,day,style,id,key,locked=false){return `<button type="button" class="contract-progress-badge ${style} ${day?'done':''}" ${locked||rec(id)?.status==='delivered'?'disabled aria-disabled="true"':`data-action="contract-progress" data-id="${id}:${key}"`}><span class="progress-icon" aria-hidden="true">${day?'✓':'○'}</span><span>${label}<small>${day?date(day):'미완료'}</small></span></button>`;}
function contractCheckRow(x){return `<div class="contract-check-row" data-check-id="${esc(x.id)}"><input type="text" data-check-label aria-label="체크 항목명" value="${esc(x.label)}" maxlength="200" required>${btn('삭제','contract-check-remove',x.id,'text-button danger')}</div>`;}
function updateRegistrant(f){const kind=f.elements.registrant_type.value;f.querySelector('[data-business]').hidden=kind==='개인';f.querySelector('[data-corporation]').hidden=kind!=='법인';}

let deliveryFilters={q:'',model:'',grade:'',type:'',method:'',start:'',end:''},deliveryPage=1;
const deliverySelect=(...args)=>select(...args).replace('>선택</option>','>전체</option>');
function deliveryList(){
 const f=deliveryFilters,q=f.q.toLowerCase().replace(/[-.\s]/g,'');const list=all('contract').filter(t=>{const c=customer(t.customer_id);return t.status==='delivered'&&activeCustomer(t.customer_id)&&(!q||[c.name,t.plate,t.model].join(' ').toLowerCase().replace(/[-.\s]/g,'').includes(q))&&(!f.model||t.model===f.model)&&(!f.grade||(c.customer_grade||'일반')===f.grade)&&(!f.type||(t.registrant_type||'개인')===f.type)&&(!f.method||t.purchase_method===f.method)&&(!f.start||t.delivery_date>=f.start)&&(!f.end||t.delivery_date<=f.end);}).sort((a,b)=>String(b.delivery_date||'').localeCompare(String(a.delivery_date||''))||String(b.updated_at||b.created_at).localeCompare(String(a.updated_at||a.created_at)));
 const pages=Math.max(1,Math.ceil(list.length/15));deliveryPage=Math.min(deliveryPage,pages);const methods=[...new Set([...purchaseMethods,...all('contract').map(t=>t.purchase_method).filter(Boolean)])];
 return heading('출고관리','실제 출고가 완료된 차량을 조회하고 관리합니다.')+`<section class="card delivery-list-card"><form id="delivery-filter-form" class="delivery-filters"><label>검색<input name="q" type="search" value="${esc(f.q)}" placeholder="고객명 · 차량번호 · 차종" aria-label="출고 검색"></label>${deliverySelect('차종','model',choices('models'),f.model)}${deliverySelect('고객등급','grade',['일반','우수','VIP'],f.grade)}${deliverySelect('출고유형','type',['개인','개인사업자','법인'],f.type)}${deliverySelect('구매방법','method',methods,f.method)}${field('출고일 시작','start',f.start,'date')}${field('출고일 종료','end',f.end,'date')}<div class="actions"><button type="submit" class="primary">검색</button>${btn('초기화','delivery-filter-reset')}</div></form>${table(['출고일','고객명','고객등급','차량정보','차량번호','차대번호(VIN)','출고유형','구매방법','비고',''],list.slice((deliveryPage-1)*15,deliveryPage*15).map(t=>{const c=customer(t.customer_id),grade=c.customer_grade||'일반';return `<tr data-delivery-row="${t.id}"><td><time title="${date(t.delivery_date)}">${date(t.delivery_date)}</time></td><td><a href="#deliveries/${t.id}"><b>${esc(c.name)}</b></a></td><td><span class="delivery-grade ${grade==='VIP'?'vip':grade==='우수'?'good':'normal'}">${grade}</span></td><td><div class="delivery-vehicle"><img src="${vehiclePhotos[t.model]?'/vehicles/'+vehiclePhotos[t.model]+'.png':'/vehicle-default.svg'}" alt="${esc(t.model)}"><span><b>${esc(t.model)}</b><small>${esc([t.trim,t.color].filter(Boolean).join(' / ')||'—')}</small></span></div></td><td>${esc(t.plate||'—')}</td><td class="delivery-vin">${esc(t.vin||'—')}</td><td>${badge(t.registrant_type||'개인')}</td><td><span class="delivery-method">${esc(t.purchase_method||'—')}</span></td><td title="${esc(t.delivery_note||'')}"><span class="delivery-note">${esc(t.delivery_note||'—')}</span></td><td>${btn('···','delivery-manage',t.id,'text-button')}</td></tr>`;}))}<nav class="list-pagination" aria-label="출고 목록 페이지"><span>총 ${list.length}건</span><div class="actions"><button type="button" data-action="delivery-page" data-id="${deliveryPage-1}" ${deliveryPage===1?'disabled':''}>이전</button><span>${deliveryPage} / ${pages}</span><button type="button" data-action="delivery-page" data-id="${deliveryPage+1}" ${deliveryPage===pages?'disabled':''}>다음</button></div></nav></section>`;
}
function deliveryFileCards(customerId){const owners=new Set([customerId,...S.records.filter(r=>r.customer_id===customerId&&['case','consultation','contract','aftercare'].includes(r.kind)).map(r=>r.id)]),deleted=new Set([...(S.settings.deleted_file_ids||[]),...S.queue.filter(op=>op.action==='file.delete').map(op=>op.data.id)]);const list=[...new Map([...S.fileList,...S.attachments].filter(f=>owners.has(f.owner_id)&&!deleted.has(f.id)).map(f=>[f.id,f])).values()];return list.map(f=>{const ext=f.name.split('.').pop().toUpperCase();return `<div class="delivery-file-card"><span class="delivery-file-icon ${ext==='PDF'?'pdf':''}">${esc(ext.slice(0,4))}</span><a href="/api/files/${f.id}" data-file="${f.id}"><b>${esc(f.name)}</b><small>${f.created_at?date(f.created_at):''}${f.size?' · '+(f.size/1048576).toFixed(1)+'MB':''}${f.blob?' · 대기':''}</small></a>${btn('···','delivery-file-menu',f.id,'text-button')}</div>`;}).join('');}
let deliveryConsultSort='newest';
function deliveryDetail(id){
 const t=rec(id),c=t&&customer(t.customer_id);if(!t||!c||c.deleted_at||t.status!=='delivered')return heading('출고 차량을 찾을 수 없습니다.');
 const memos=S.contractMemos(t,c.memo||'');
 const notes=all('consultation').filter(n=>n.customer_id===c.id).sort((a,b)=>deliveryConsultSort==='oldest'?-byNewest(a,b):byNewest(a,b));
 const tasks=all('schedule').filter(x=>x.contract_id===id&&!x.contract_milestone&&!x.deleted_at&&!x.google_deleted).sort((a,b)=>String(b.date).localeCompare(String(a.date))||String(b.time||'').localeCompare(String(a.time||'')));
 const method=String(t.purchase_method||'').includes('리스')?'리스':String(t.purchase_method||'').includes('렌트')?'렌트':t.purchase_method||'미정';
 return heading('출고관리 › 출고 상세','',`<a href="#consultations/${esc(t.case_id)}" class="button">상담내역</a>`+`<a href="#deliveries" class="button">목록으로</a><a href="#contracts/${id}" class="button">계약 상세보기</a>`)+`<div class="delivery-detail-page"><section class="delivery-detail-top"><article class="card customer-info-card"><div class="card-head"><h2>고객정보</h2>${btn('수정','delivery-customer-edit',c.id,'text-button')}</div><div class="delivery-customer-name"><a href="#customers/${c.id}"><b>${esc(c.name)}</b></a>${badge(t.registrant_type||'개인')}${badge(method)}</div><p class="delivery-phone">${btn(formatPhone(c.phone),'copy-contract-phone',c.id,'text-button')}${btn('복사','copy-contract-phone',c.id,'text-button')}</p>${select('고객등급','customer_grade',['일반','우수','VIP'],c.customer_grade||'일반','data-customer-grade="'+c.id+'" class="grade-select '+(c.customer_grade==='VIP'?'vip':c.customer_grade==='우수'?'good':'normal')+'"')}<div class="delivery-info-row"><span>고객등록일</span><b>${date(registrationDay(c))}</b></div><div class="delivery-info-row"><span>고객상태</span><b>${esc(rec(t.case_id)?.status||'출고')}${t.delivery_date?' · '+date(t.delivery_date):''}</b></div><div class="contract-customer-memo"><b>메모</b><div class="contract-memo-list">${memos.length?memos.map(m=>`<div class="contract-memo-entry"><time>${m.date?date(m.date):'기존 메모 · 작성일 미기록'}</time>${btn(esc(m.content.replace(/\s+/g,' ').trim()),'view-contract-memo',id+':'+m.id,'contract-memo-preview text-button')}</div>`).join(''):'<p>등록된 메모가 없습니다.</p>'}</div></div></article><div class="delivery-top-space" aria-hidden="true"></div><article class="card delivery-vehicle-card"><div class="card-head"><h2>출고차량정보</h2><button type="submit" form="delivery-vehicle-form" class="text-button">저장</button></div><img class="consultation-car" src="${vehiclePhotos[t.model]?'/vehicles/'+vehiclePhotos[t.model]+'.png':'/vehicle-default.svg'}" alt="${esc(t.model)}"><form id="delivery-vehicle-form" data-id="${id}" data-version="${t.version}" class="delivery-vehicle-form">${vehicleFields(t).replace('관심차종','차종').replace('세부차종','트림')}${field('차대번호 (VIN)','vin',t.vin,'text','maxlength="17"')}${field('차량번호','plate',t.plate,'text','maxlength="100"')}</form></article></section>${partiesCard(t)}<section class="consultation-middle delivery-detail-middle"><article class="card"><div class="card-head"><h2>상담내용</h2><div class="actions"><select aria-label="출고 상담 정렬" id="delivery-consult-sort"><option value="newest" ${deliveryConsultSort==='newest'?'selected':''}>최신순</option><option value="oldest" ${deliveryConsultSort==='oldest'?'selected':''}>날짜순</option></select>${btn('+ 추가하기','delivery-consult-add',id,'text-button')}</div></div><div class="delivery-record-scroll">${table(['상담일','상담내용',''],notes.map(n=>`<tr><td>${date(n.date)}</td><td>${btn(esc(n.content),'view-consultation',n.id,'text-button delivery-consult-summary')}</td><td>${btn('···','delivery-consult-manage',n.id,'text-button')}</td></tr>`))}</div></article><article class="card"><div class="card-head"><h2>출고 후 업무 스케줄</h2>${btn('+ 추가하기','delivery-task-add',id,'text-button')}</div><div class="delivery-record-scroll">${table(['일시','업무 제목','진행상태',''],tasks.map(x=>`<tr class="delivery-task-row"><td><time>${date(x.date)}<br>${esc(x.time||'')}</time></td><td><b>${esc(x.google_title||x.title||x.content)}</b>${x.title?`<p>${esc(x.content)}</p>`:''}${x.delivery_auto?`<details><summary>세부정보</summary><pre class="delivery-task-notes">${esc(x.google_notes||'')}</pre></details>`:''}${x.delivery_auto?`<small class="muted">${x.google_error?esc(x.google_error):x.pending||x.google_status==='pending'||!googleState?.connected?'동기화 대기중':'Google 동기화 완료'}</small>`:''}</td><td>${x.completed||x.google_completion==='completed'?'<span class="delivery-task-state done">완료</span>':btn('진행중','complete-schedule',x.id,'delivery-task-state')}</td><td>${btn('···',x.target==='local'?'delivery-task-edit':'edit-schedule',x.id,'text-button')}</td></tr>`))}</div></article></section><section class="card consultation-files"><div class="card-head"><h2>첨부파일</h2>${btn('+ 파일 첨부','attach-case-files',id,'text-button')}</div><div class="attachment-strip">${deliveryFileCards(c.id)||'<p class="muted">첨부파일이 없습니다.</p>'}</div></section></div>`;
}
function deliveryTaskForm(contractId,taskId){const x=taskId?rec(taskId):{};modal(taskId?'업무 수정':'업무 등록',`<div class="form-grid">${field('업무일 *','date',x.date||S.today(),'date','required')}${field('업무시간','time',x.time,'time')}${field('업무 제목 *','title',x.title,'text','required maxlength="200"')}${select('진행상태','state',['미완료','완료'],x.completed?'완료':'미완료')}</div><label>업무 내용<textarea name="content" maxlength="20000">${esc(x.content||'')}</textarea></label>${taskId?btn('업무 삭제','delete-schedule',taskId,'text-button danger'):''}`,async f=>{const d=formData(f);await S.submit('delivery.task.save',{...d,id:taskId||S.id(),contract_id:contractId,completed:d.state==='완료'},x.version);close();render(true);});}
function passwordSettings(){
 if(!window.webkit?.messageHandlers?.bydPassword)return '';
 const enabled=window.bydPasswordEnabled===true;
 const actions=enabled
  ?btn('비밀번호 변경','manage-password','change')+btn('비밀번호 해제','manage-password','remove','danger')
  :btn('비밀번호 사용 설정','manage-password','set','primary');
 return `<section class="form-section"><h3>CRM 비밀번호</h3><p>사용 여부 · <strong>${enabled?'사용함':'사용 안 함'}</strong></p><div class="actions">${actions}</div></section>`;
}
window.addEventListener('byd-password-change',()=>{if(route().page==='settings')render(true);});

function settingsPage(){
 let content='';
 if(settingTab==='기본 설정')content=`<h2>기본 설정</h2><dl class="detail-fields"><div><dt>사용 방식</dt><dd>맥북 전용</dd></div><div><dt>기준 시간대</dt><dd>대한민국 (서울)</dd></div><div><dt>데이터 저장</dt><dd>MacBook</dd></div></dl><p class="muted small">이 앱은 맥북 내부에서만 실행됩니다. 인터넷 없이 고객·상담 기록을 관리할 수 있으며 Google 연동에는 인터넷이 필요합니다.</p>${btn('오프라인 저장공간 유지 요청','persist')}${passwordSettings()}`;
 if(settingTab==='Google 연동')content=`<h2>Google Calendar · Google Tasks</h2><p>${googleState?.needs_reconnect?'Google 연결 권한이 만료되었습니다. 기존 계정으로 다시 연결해 주세요.':googleState?.connected?`연결 계정: <b>${esc(googleState.email)}</b>`:'연결된 계정이 없습니다.'}</p><p class="muted small">Google 계정은 일정과 To-do 연결에만 사용합니다. CRM 로그인에는 사용하지 않습니다.</p><div class="actions">${btn('연결','google-connect','','primary')}${btn('연결 해제','google-disconnect')}${btn('일정 동기화','google-sync')}</div><p class="small muted">Google 전송 대기 ${googleState?.pending??'—'}건</p><details class="form-section"><summary>Google 연결 정보 설정</summary><form id="google-form" class="form"><p class="small muted">기존 Google Cloud OAuth 웹 클라이언트의 정보를 입력하세요. 비밀키는 MacBook에만 저장합니다.</p>${field('클라이언트 ID','client_id','','text','required autocomplete="off"')}${field('클라이언트 보안 비밀번호','client_secret','','password','required autocomplete="off"')}${field('승인된 리디렉션 URI','redirect_uri',location.origin+'/api/google/callback','url','required')}<button type="submit" class="primary">연결 정보 저장</button></form></details><p class="small muted">Google Tasks는 날짜만 지원합니다. 입력한 시간은 할 일의 메모에 함께 보관합니다.</p>`;
 if(settingTab==='항목 관리')content=`<h2>항목 관리</h2><p class="small muted">한 줄에 한 항목씩 입력하세요. 기존 기록에 저장된 값은 유지됩니다.</p><form id="items-form" class="form"><div class="form-grid">${[['models','차종'],['trims','트림'],['colors','색상'],['consultation_routes','상담경로'],['sources','유입경로'],['sns','SNS 세부항목']].map(([k,label])=>`<label>${label}<textarea name="${k}">${esc(choices(k).join('\n'))}</textarea></label>`).join('')}</div><button type="submit" class="primary">항목 저장</button></form>`;
 if(settingTab==='데이터 관리'){
 const trash=all('customer').filter(c=>c.deleted_at);
 content=`<h2>백업과 데이터</h2><form id="backup-settings" class="form"><label class="check"><input type="checkbox" name="auto_backup" ${S.settings.auto_backup!==false?'checked':''}>MacBook 실행 중 하루 한 번 자동백업</label>${field('백업 위치','backup_path',S.settings.backup_path||'','','required')}<p class="small muted">최근 백업: ${date(S.settings.last_backup)}. 백업에는 고객정보·첨부파일·Google 연결정보가 포함됩니다.</p><div class="actions"><button type="submit">백업 설정 저장</button>${btn('지금 백업','backup','','primary')}<a href="/api/export" download>Excel 내보내기</a></div></form><div class="form-section"><h3>백업 복원</h3><p class="small muted">복원 전에 현재 데이터도 자동백업합니다. 저장 대기 중인 입력을 먼저 저장하세요.</p><label>BYD CRM 백업 파일<input type="file" id="restore-file" accept=".zip"></label>${btn('선택한 백업으로 복원','restore','','danger')}</div><div class="form-section"><h3>휴지통 · ${trash.length}명</h3><p class="small muted">고객과 연결 기록을 함께 보관합니다. 30일이 지나야 영구삭제할 수 있습니다.</p>${table(['고객명','휴대폰','삭제일',''],trash.map(c=>`<tr><td>${esc(c.name)}</td><td>${formatPhone(c.phone)}</td><td>${date(c.deleted_at)}</td><td><div class="actions">${btn('복구','restore-customer',c.id)}${Date.now()-Date.parse(c.deleted_at)>=30*86400000?btn('영구삭제','purge',c.id,'danger'):''}</div></td></tr>`))}</div>`;
 }
 if(settingTab==='휴대폰 연결')content=mobileSettings();
 if(settingTab==='시스템 관리')content=`<h2>시스템 상태</h2><dl class="detail-fields"><div><dt>서버 상태</dt><dd>${S.online?'연결됨':'연결 안 됨'}</dd></div><div><dt>동기화 상태</dt><dd>${syncLabel()}</dd></div><div><dt>데이터 상태</dt><dd>${all('customer').filter(c=>!c.deleted_at).length}명 · ${S.records.length}개 기록</dd></div></dl><p class="small muted">${offlineStatus()}</p><div class="actions">${btn('다시 동기화','sync','','primary')}${btn('대기 입력 내보내기','export-pending')}${btn('서버 내용 확인','conflict')}</div><div class="form-section"><h3>대기 입력 가져오기</h3><label>기기에서 내보낸 파일<input type="file" id="pending-file" accept=".json"></label>${btn('대기 입력 가져오기','import-pending')}</div><details class="form-section"><summary>기기 데이터 다시 연결</summary><p class="small muted">서버 백업 복원 뒤에 사용합니다. 대기 입력이나 첨부파일이 있으면 초기화가 차단됩니다. 서버 복원으로 동기화가 막힌 경우 대기 입력을 내보내 보관하고 복원 데이터와의 충돌을 먼저 해결하세요.</p>${btn('이 기기 데이터 초기화','reset-local','','danger')}</details>`;
 return heading('설정')+`<div class="settings-nav">${['기본 설정','Google 연동','휴대폰 연결','항목 관리','데이터 관리','시스템 관리'].map(t=>btn(t,'setting-tab',t,t===settingTab?'active':'')).join('')}</div><section class="card">${content}<div id="page-error" class="error"></div></section>`;
}
let modalSubmit;
let checkSaveTimer;
function modal(title,html,onSubmit,label='저장',headerActions=''){
 const d=$('#modal');d.setAttribute("aria-labelledby","dialog-title");d.innerHTML=`<div class="dialog-head"><h2 id="dialog-title">${title}</h2><div class="actions">${headerActions}${btn('✕','close','','muted-button')}</div></div><div class="dialog-body"><form id="modal-form" class="form">${html}<div class="error" id="modal-error"></div><div class="dialog-actions">${btn('취소','close')}<button type="submit" class="primary">${label}</button></div></form></div>`;modalSubmit=onSubmit;if(!d.open)d.showModal();d.scrollTop=0;d.querySelector('.dialog-body').scrollTop=0;
}
function close(){$('#modal').close();modalSubmit=null;}
function toast(text){const e=$('#toast');e.textContent=text;e.classList.add('visible');setTimeout(()=>e.classList.remove('visible'),4500)}
const formData=f=>Object.fromEntries(new FormData(f).entries());
function customerForm(id){const c=id?customer(id):{},basic=field('등록일 *','registration_date',id?registrationDay(c):S.today(),'date',`required max="${S.today()}"`)+field('고객명 *','name',c.name,'text','required maxlength="80" autocomplete="name"')+field('전화번호 *','phone',formatPhone(c.phone),'tel','required inputmode="tel" maxlength="13" autocomplete="tel"');modal(id?'고객 기본정보 수정':'신규 고객 등록',`<div class="form-grid customer-registration-grid">${basic}${!id?vehicleFields():''}</div>${id?`<details class="customer-extra" open><summary>추가정보</summary><div class="form-grid">${field('이메일','email',c.email,'email')}${field('생년월일','birth_date',c.birth_date,'date')}${select('성별','gender',['남성','여성','기타'],c.gender)}${field('거주지역','region',c.region)}${field('주소','address',c.address)}${canChooseGrade(c.id)?select('고객등급','customer_grade',['일반','우수','VIP'],c.customer_grade||'일반'):''}${field('메모','memo',c.memo)}${field('보험가입 (보험사·상품)','insurance',c.insurance,'text','maxlength="200" placeholder="예: 현대해상 자동차보험 · 비워두면 표시 안 함"')}</div><p class="small muted">추가 관심차량·유입경로·구매정보는 상담 화면에서 관리합니다.</p></details>`:''}`,async(f,submitter)=>{const data=formData(f),openConsultation=!id&&submitter?.value==='consultation';data.id=id||S.id();if(!id)data.case_id=S.id();await S.submit(id?'customer.update':'customer.create',data,c.version);close();if(id&&['customers','consultations','contracts','deliveries'].includes(route().page))render(true);else go(openConsultation?'consultations/'+data.case_id:'customers/'+data.id);toast('고객 정보를 저장했습니다.');},'저장',!id?'<button type="submit" form="modal-form" value="consultation" class="primary">상담추가</button>':'');}
function addInterestVehicle(customerId){
 const c=customer(customerId);if(!c||c.deleted_at)return;
 modal('관심차종 추가',`<div class="form-grid">${select('차종 *','model',choices('models'),'','required')}${select('트림','trim',[])}</div>`,async f=>{
  const d=formData(f),available=S.settings.model_trims?.[d.model]||[];
  if(!choices('models').includes(d.model)||(available.length&&!available.includes(d.trim)))throw new Error('차종과 트림을 선택해 주세요.');
  const id=S.id();
  await S.submit('case.create',{id,customer_id:customerId,model:d.model,trim:d.trim});
  close();go('customers/'+encodeURIComponent(customerId)+'?case='+encodeURIComponent(id));toast('관심차종을 추가했습니다.');
 },'차량 추가');
 const f=$('#modal-form'),model=f.elements.model,trim=f.elements.trim;
 const refresh=()=>{const values=S.settings.model_trims?.[model.value]||[];trim.innerHTML=option(values,values.length===1?values[0]:'','트림 선택');trim.required=values.length>0;trim.disabled=values.length===0;};
 model.addEventListener('change',refresh);refresh();
}
function caseForm(cid,edit=false){const p=edit?rec(cid):{},customerId=edit?p.customer_id:cid;modal(edit?'구매 건 변경':'추가 구매 상담',`<p>${esc(customer(customerId).name)}</p><div class="form-grid">${crmVehicleSelect(p)}${select('추가 관심차종 (선택)','model2',choices('models'),p.model2)}${select('추가 세부차종','trim2',trimsFor(p.model2),p.trim2)}${purchaseField(p)}${timingField(p)}${edit?select('고객상태','status',statuses.slice(0,3),p.status):'<label>고객상태<span class="fixed-value">상담중</span></label>'}</div>`,async f=>{const data={...formData(f),id:edit?cid:S.id(),customer_id:customerId};await S.submit(edit?'case.update':'case.create',data,p.version);close();go('consultations/'+data.id);render(true);toast('구매 건을 저장했습니다.');});bindCrmVehicle($('#modal-form'));}
function scheduleFields(){return `<section class="form-section"><h3>다음 상담 예약</h3><div class="actions"><label class="check"><input type="checkbox" name="add_calendar">일정등록</label><label class="check"><input type="checkbox" name="add_task">할일등록</label></div><div id="calendar-fields" class="hidden form-grid">${field('날짜','schedule_date',S.today(),'date')}${field('시간','schedule_time','','time')}${field('일정 내용','schedule_content')}</div><div id="task-fields" class="hidden form-grid">${field('날짜','task_date',S.today(),'date')}${field('할 일 내용','task_content')}</div></section>`}
function scheduleData(data){const items=[];for(const [checked,prefix,target] of [['add_calendar','schedule','calendar'],['add_task','task','tasks']]){if(!data[checked])continue;const date=data[prefix+'_date'],content=data[prefix+'_content'];if(!date||!content?.trim())throw new Error('선택한 예약의 날짜와 내용을 입력하세요.');items.push({id:S.id(),date,time:target==='calendar'?data.schedule_time:'',content,target});}return items;}
function consultationChecks(n,editable=false){const items=n.consultation_checks||[];return items.length?`<div class="consultation-check-results" data-check-note="${esc(n.id)}">${items.map((x,i)=>`<p>${editable&&!x.done?`<button type="button" class="badge 완료예정 check-complete" data-action="complete-check" data-id="${esc(n.id)}:${i}" aria-label="${esc(x.text)} 완료 처리">완료예정</button>`:badge(x.done?'완료':'완료예정')} ${esc(x.text)}</p>`).join('')}</div>`:'';}

function paymentSummary(v){const methods=(Array.isArray(v?.payment)?v.payment:[]).filter(Boolean).join(' · '),detail=typeof v?.payment_detail==='string'?v.payment_detail.trim():'';return [methods,detail].filter(Boolean).join(' + ');}
const chargingOptions=['집','회사','없음','기타'];
function chargingEnvironment(intake){
 const detail=intake?.charge||'';
 if(Array.isArray(intake?.charge_options))return {options:intake.charge_options,detail};
 if(chargingOptions.includes(detail))return {options:[detail],detail:''};
 return {options:detail?['기타']:[],detail};
}
function openIntake(caseId,readNote=null,editing=false){
 const viewing=!!readNote&&!editing;
 const fresh=!caseId,p=fresh?{}:rec(caseId),c=fresh?{}:p&&customer(p.customer_id);if(!p||!c||(!readNote&&!fresh&&!statuses.slice(0,3).includes(p.status)))return;
 const adding=!readNote&&!fresh;
 const caseNotes=fresh?[]:all('consultation').filter(n=>n.case_id===caseId&&n.customer_id===c.id).sort(byNewest);
 const last=caseNotes[0],prev=(readNote?readNote.intake:last?.intake)||{};
 const carry=adding&&last?.intake?last.intake:{};
 const charging=chargingEnvironment(prev);
 const purchaseTypes=Array.isArray(carry.purchase_types)&&carry.purchase_types.length?carry.purchase_types:[carry.purchase];
 const earlier=[['test_drive','시승'],['quote','견적 제공']].filter(([key])=>adding&&caseCompletionDate(c,p,key,caseNotes)).map(([,label])=>label);
 const carryNotice=adding&&last?`<aside class="sheet-carry"><div><b>${last.intake?'직전 상담 선택값 불러옴':'직전 상담 기록'}</b> <span>${date(last.date)} · ${esc(detailModel(p))}</span></div><small>${last.intake?'불러온 선택값은 이번 상담에서 수정할 수 있습니다.':'이전 메모는 기존 기록에 남아 있으며, 별도로 저장된 선택값은 없습니다.'}</small>${earlier.length?`<small>이전 완료: ${earlier.join(' · ')} (이번 상담에는 자동 체크하지 않음)</small>`:''}</aside>`:'';
 const fields=[['compare','07 비교 차종'],['timing','21 구매 시기',p.purchase_timing||p.purchase_date],['owned','22 현재 보유 차종'],['purpose','09 주 사용 목적'],['driver','10 주 운전자 / 탑승 인원'],['priority','12 가장 중요한 조건']];
 const tag=()=>'';
 const pick=(n,label,key,values,multiple=false,value='')=>`<fieldset class="sheet-choice"><legend>${tag(n)}${label}</legend><div class="actions">${values.map(v=>`<label class="check"><input type="${multiple?'checkbox':'radio'}" name="${key}" value="${esc(v)}" ${(Array.isArray(value)?value.includes(v):v===value)?'checked':''}>${esc(v)}</label>`).join('')}</div></fieldset>`;
 const direct=(n,title,key)=>`<section class="sheet-follow">${tag(n)}<h3>${title}</h3>${field(key==='send'?'보낼 자료':'연락 방법 / 확인할 내용',key+'_text')}${field('예정일시',key+'_at','','datetime-local')}<label class="check"><input type="checkbox" name="${key}_done">완료</label></section>`;
 const div=(n,title)=>`<h3 class="sheet-band">${title}</h3>`;
 const g=(cls,...elements)=>`<div class="sheet-grid ${cls}">${elements.join('')}</div>`;
 const ff=key=>{const [k,l,v]=fields.find(x=>x[0]===key);return field(tag(l.slice(0,2))+l.slice(3),k,prev[k]??v??'');};
 const cfield=(n,label,key,value,type)=>field(tag(n)+label+(fresh?' *':''),key,value,type,fresh?'required maxlength="'+(key==='name'?80:13)+'"':'readonly');
 const [savedModel,savedTrim]=(prev.model||'').split(' / '),modelValue=readNote?(savedModel||''):p.model,trimValue=readNote?(savedTrim||''):p.trim;
 const currentColors=readNote?(readNote.intake||{}):p;
 const sheetColors=exteriorCombinations(modelValue,trimValue);
 const models=[...new Set([...choices('models'),modelValue].filter(Boolean))],trims=[...new Set([...(S.settings.model_trims?.[modelValue]||[]),trimValue].filter(Boolean))];
 const linked=readNote?all('schedule').filter(s=>s.consultation_id===readNote.id&&!s.deleted_at&&!s.google_deleted):[];
 const linkedSection=linked.length?`<section class="sheet-existing-links"><h3>이 상담에 연결된 일정·할 일</h3>${linked.map(s=>`<p class="small">${date(s.date)} ${esc(s.time||'')} · ${s.target==='tasks'?'할 일':'일정'} · ${esc(s.content)}</p>`).join('')}</section>`:readNote?.followup_content?`<section class="sheet-existing-links"><h3>기존 후속 연락 메모</h3><p class="small">${esc(readNote.followup_content)}</p></section>`:'';
 const html=`<div class="intake-sheet">
 <div class="sheet-head"><b>BYD 동대문전시장</b><h3>고객 상담 기록지</h3><p>${readNote&&!readNote.intake?'기존 상담 메모는 그대로 표시됩니다. 기록하지 않았던 항목만 직접 보완해 주세요.':adding?'같은 고객·관심차종의 선택값을 이어받아 새 상담을 기록합니다.':'고객이 원하는 차와 다음에 할 일을 한 장에 기록합니다.'}</p></div>
 ${g('sheet-three',field(tag('01')+'상담일시','date',readNote?.date||S.today(),'date','required'),cfield('02','고객명','name',c.name||'','text'),cfield('03','연락처','phone',formatPhone(c.phone),'tel'))}
 ${pick('05','상담 경로','channel',['전시장','전화·문자','온라인','외부 상담'],false,carry.channel||'')}
 <div id="sheet-online-sources" hidden>${pick(null,'온라인 세부 경로','online_source',['홈페이지','블로그','광고'],true,carry.channel==='온라인'&&Array.isArray(carry.online_sources)?carry.online_sources:[])}</div>
 ${carryNotice}
 ${div('01','고객이 원하는 차')}
 ${g('sheet-two',`<div class="sheet-vehicle">${select('관심 차종','model',models,modelValue)}${select('트림','trim',trims,trimValue)}</div>`,ff('compare'))}
 ${g('sheet-two',select('외장색상','color',Object.keys(sheetColors),currentColors.color||''),select('내장색상','interior_color',interiorOptions(sheetColors,currentColors.color),currentColors.interior_color||''))}
 ${!viewing?'<small class="muted" data-color-note></small>':''}
 ${pick('08','구매 유형','purchase',['첫차','추가','교체','미정'],true,adding?purchaseTypes:(prev.purchase_types||[prev.purchase]))}
 ${g('sheet-two',ff('timing'),ff('owned'))}
 ${g('sheet-two',ff('purpose'),ff('driver'))}
 ${pick('11','충전환경','charge_option',chargingOptions,true,charging.options)}
 <div id="sheet-charge-other" ${charging.options.includes('기타')?'':'hidden'}>${field('기타 충전환경','charge',charging.detail,'text','maxlength="4000" placeholder="충전환경을 직접 입력하세요"')}</div>
 ${ff('priority')}
 ${div('02','오늘 상담')}
 <label class="sheet-memo">${tag('23')}오늘 상담 메모<textarea name="content" rows="8" maxlength="20000" required placeholder="고객 질문이나 실제로 나눈 내용을 적습니다."></textarea></label>
 ${pick('14','시승','drive',['예약','완료','보류'])}
 ${pick('15','견적','estimate',['제공','미제공'])}
 ${viewing?(paymentSummary(prev)?`<div class="sheet-payment-saved"><b>결제 방식</b><p>${esc(paymentSummary(prev))}</p></div>`:''):g('sheet-payment',pick(null,'결제 방식','payment',['일시불','할부','리스·렌트','삼성카드 할부','삼성카드 일시불'],true,Array.isArray(carry.payment)?carry.payment:[]),field('결제 상세 메모','payment_detail',carry.payment_detail??'','text','maxlength="240" placeholder="예: 60개월 / 선수금 500만 원"'))}
 ${div('03','상담이 멈춘 지점과 다음 할 일')}
 ${pick('16','마지막 완료 단계','stage',['첫 상담','시승','견적','구매 결정','계약'],true,adding?[]:(prev.stages||[prev.stage]))}
 ${pick('17','진행 상태','progress',['진행 중','고객 답변 대기','보류','종료'],false,carry.progress||'')}
 ${!viewing?`<p class="small muted sheet-progress-rule">최근 상담기록지 저장 시 고객상태 반영: 진행 중·고객 답변 대기 → 상담중 / 보류 → 가망고객 / 종료 → 잠재고객</p>`:''}
 ${field(tag('18')+'멈춘 이유 · 고객이 고민하는 점','reason',carry.reason??'')}
 ${direct('19','자료 발송','send')}${direct('20','후속 연락','follow')}
 ${readNote?linkedSection:`<details class="sheet-extra"><summary>일정 또는 할 일 등록</summary>${scheduleFields()}</details>`}
 ${adding?'<p class="small muted">저장하면 새 상담 1건이 추가되며 이전 상담은 그대로 남습니다.</p>':''}
 </div>`;
 const fillSaved=f=>{
  const v=readNote.intake||{};
  if(viewing){
   f.elements.model.innerHTML=option(savedModel?[savedModel]:[],savedModel||'','미기록');
   f.elements.trim.innerHTML=option(savedTrim?[savedTrim]:[],savedTrim||'','미기록');
  }
  if(f.elements.payment_detail)f.elements.payment_detail.value=v.payment_detail||'';
  f.elements.content.value=readNote.content||'';
  for(const k of ['compare','timing','owned','purpose','driver','priority','reason','send_text','send_at','follow_text','follow_at']){if(f.elements[k]){f.elements[k].value=v[k]||'';if(f.elements[k].type==='text'&&!v[k])f.elements[k].placeholder='미기록';}}
  const opts={charge_option:charging.options,channel:[v.channel],online_source:v.online_sources||[],purchase:v.purchase_types||[v.purchase],drive:[v.drive||(readNote.test_drive?'완료':'')],estimate:[v.estimate||(readNote.quote?'제공':'')],payment:v.payment||[],stage:v.stages||[v.stage],progress:[v.progress]};
  for(const node of f.querySelectorAll('input[type=radio],input[type=checkbox]'))node.checked=opts[node.name]?.includes(node.value)||(['send_done','follow_done'].includes(node.name)&&v[node.name]===true);
  f.querySelector('#sheet-online-sources').hidden=v.channel!=='온라인';
 };
 if(viewing){
  modal('고객 상담기록지',html,()=>close(),'닫기',btn('수정','edit-consultation',readNote.id,'primary'));
  const f=$('#modal-form');fillSaved(f);
  f.querySelector('.dialog-actions').innerHTML=btn('닫기','close')+btn('수정','edit-consultation',readNote.id,'primary');
  for(const node of f.querySelectorAll('input, textarea, select')){if(node.type==='text'||node.tagName==='TEXTAREA'||node.type==='tel')node.readOnly=true;else node.disabled=true;}
  modalSubmit=null;
  return;
 }
 modal(editing?'상담기록지 수정':adding?'추가 상담 입력':'상담입력',html,async f=>{
  const d=formData(f),fd=new FormData(f),intake={};for(const [key] of fields)intake[key]=d[key]||'';
  for(const key of ['channel','purchase','drive','estimate','stage','progress','reason','send_text','send_at','follow_text','follow_at'])intake[key]=d[key]||'';
  intake.charge_options=fd.getAll('charge_option');
  intake.charge=intake.charge_options.includes('기타')?(d.charge||''):'';
  intake.model=[d.model,d.trim].filter(Boolean).join(' / ');
  if(!editing||d.color||d.interior_color||Object.hasOwn(readNote.intake||{},'color')||Object.hasOwn(readNote.intake||{},'interior_color')){
   intake.color=d.color||'';intake.interior_color=d.interior_color||'';
  }
  intake.purchase_types=fd.getAll('purchase');intake.purchase=intake.purchase_types[0]||'';intake.stages=fd.getAll('stage');intake.stage=intake.stages.at(-1)||'';intake.online_sources=d.channel==='온라인'?fd.getAll('online_source'):[];intake.payment=fd.getAll('payment');const paymentDetail=d.payment_detail?.trim();if(paymentDetail)intake.payment_detail=paymentDetail;intake.send_done=!!d.send_done;intake.follow_done=!!d.follow_done;
  const test_drive=d.drive==='완료',test_model=(d.model||readNote?.test_model||p.model||'').trim();if(test_drive&&!test_model)throw new Error('시승 완료를 등록하려면 시승 차종을 입력하세요.');
  const values={date:d.date,content:d.content,intake,test_drive,test_model:test_drive?test_model:'',quote:d.estimate==='제공'};
  if(editing){
   const saved=await S.submit('consultation.update',{id:readNote.id,...values},readNote.version,[],true);
   close();render(true);toast(saved?'상담기록지를 수정했습니다.':'수정 내용을 이 Mac에 보관했습니다. CRM 저장 확인을 기다리는 중입니다.');return;
  }
  const entry={id:S.id(),case_id:caseId,...values,schedules:scheduleData(d)};
  if(fresh){
   const existing=all('customer').find(x=>String(x.phone||'').replace(/\D/g,'')===String(d.phone||'').replace(/\D/g,''));
   if(existing)throw new Error('이미 등록된 연락처입니다. 기존 고객 상세에서 상담을 추가해 주세요.');
   const id=S.id();await S.submit('customer.create',{id,case_id:S.id(),name:d.name,phone:d.phone,registration_date:S.today(),model:d.model,trim:d.trim,color:intake.color,interior_color:intake.interior_color,purchase_timing:d.timing,initial_consultation:entry});close();go('customers/'+id);
  }else{const saved=await S.submit('consultation.create',entry,undefined,[],true);close();render(true);toast(saved?'새 상담을 저장했습니다.':'새 상담을 이 Mac에 보관했습니다. CRM 저장 확인을 기다리는 중입니다.');return;}
  toast('상담을 저장했습니다.');
 },adding?'이번 상담 저장':'저장',editing?'<button type="submit" form="modal-form" class="primary">저장</button>':'');
 const f=$('#modal-form');if(readNote)fillSaved(f);bindCrmVehicle(f);
 const online=f.querySelector('#sheet-online-sources');
 const toggleOnline=()=>{const show=f.elements.channel.value==='온라인';online.hidden=!show;for(const item of online.querySelectorAll('input'))item.disabled=!show;};
 toggleOnline();
 const chargeChoices=[...f.querySelectorAll('[name=charge_option]')],chargeOther=f.querySelector('#sheet-charge-other');
 const toggleChargeOther=()=>{
  const show=chargeChoices.some(item=>item.value==='기타'&&item.checked);
  chargeOther.hidden=!show;
  f.elements.charge.disabled=!show;
 };
 toggleChargeOther();
 f.addEventListener('change',e=>{
  const choice=e.target;
  if(choice.name==='channel')toggleOnline();
  if(choice.name!=='charge_option')return;
  if(choice.checked){
   for(const item of chargeChoices){
    if(item!==choice&&(choice.value==='없음'||item.value==='없음'))item.checked=false;
   }
  }
  toggleChargeOther();
  if(choice.checked&&choice.value==='기타')f.elements.charge.focus();
 });
 const stageInputs=[...f.querySelectorAll('[name=stage]')],manual=new Set(stageInputs.filter(x=>x.checked).map(x=>x.value));
 f.addEventListener('change',e=>{
  if(e.target.name==='stage'){if(e.target.checked)manual.add(e.target.value);else manual.delete(e.target.value);return;}
  const v=e.target.name==='estimate'?'견적':e.target.name==='drive'?'시승':'';
  if(!v)return;
  const item=stageInputs.find(x=>x.value===v);if(item)item.checked=manual.has(v)||(v==='견적'?f.elements.estimate.value==='제공':f.elements.drive.value==='완료');
 });
}
function intakeDetails(n){const v=n.intake;if(!v)return '';const entries=[['상담 경로',[v.channel,...(v.online_sources||[])].filter(Boolean).join(' · ')],['구매 시기',v.timing],['현재 보유 차종',v.owned],['시승',v.drive],['견적',v.estimate],['결제 방식',paymentSummary(v)],['완료 단계',v.stages?.length?v.stages.join(' · '):v.stage],['진행 상태',v.progress],['고민하는 점',v.reason],['자료 발송',[v.send_text,v.send_at,v.send_done?'완료':''].filter(Boolean).join(' · ')],['후속 연락',[v.follow_text,v.follow_at,v.follow_done?'완료':''].filter(Boolean).join(' · ')]];return entries.some(([,x])=>x)?`<section class="form-section"><h3>상담 입력 항목</h3>${entries.filter(([,x])=>x).map(([l,x])=>`<p><b>${l}</b> · ${esc(x)}</p>`).join('')}</section>`:'';}
function consultationForm(caseId){go('consultations/'+caseId);}
function viewConsultation(id){const n=rec(id);if(n&&!n.deleted_at)return openIntake(n.case_id,n);}
function editConsultation(id){const n=rec(id);if(n&&!n.deleted_at)return openIntake(n.case_id,n,true);}
const workTypes=['동대문전시장근무','월계전시장근무','휴가','기타'];
function workForm(existing){
 const selected=new Set(existing?[existing.date]:[]);let month=(existing?.date||S.today()).slice(0,7);
 modal(existing?'업무일정 수정':'업무일정 등록',`<div class="work-layout"><section><div class="actions"><button type="button" id="work-prev">이전 달</button><strong id="work-month"></strong><button type="button" id="work-next">다음 달</button></div><div id="work-calendar" class="calendar-grid work-calendar"></div><p id="work-count" role="status"></p><button type="button" id="work-clear">전체 선택 해제</button><p id="work-notice" class="error" role="status"></p></section><section><h3>일정 종류</h3>${workTypes.map((t,i)=>`<label class="check work-type"><input type="radio" name="work_type" value="${t}" ${(existing?.work_type||workTypes[0])===t?'checked':''}>${t}</label>`).join('')}<div id="work-other" class="${existing?.work_type==='기타'?'':'hidden'}">${field('일정명 *','content',existing?.work_type==='기타'?existing.content:'')}</div></section></div>`,async f=>{
  if(!selected.size)throw new Error('날짜를 선택하세요.');const d=formData(f);if(d.work_type==='기타'&&!d.content.trim())throw new Error('일정명을 입력하세요.');
  const dates=[...selected].sort(),clashes=activeSchedules(S.records,true).filter(s=>s.work_type&&s.id!==existing?.id&&dates.includes(s.date));if(clashes.length)throw new Error('이미 업무일정이 있는 날짜: '+clashes.map(s=>s.date).join(', '));
  if(existing)await S.submit('schedule.update',{id:existing.id,date:dates[0],time:'',work_type:d.work_type,content:d.work_type==='기타'?d.content:d.work_type},existing.version);
  else await S.submit('work.bulk',{dates,ids:dates.map(()=>S.id()),work_type:d.work_type,content:d.content});
  close();render(true);toast('업무일정을 저장했습니다. Google 동기화 대기 중입니다.');
 },existing?'저장':'선택한 날짜에 등록');
 const draw=()=>{const conflicts=activeSchedules(S.records,true).filter(s=>s.work_type&&s.id!==existing?.id);$('#work-month').textContent=month.replace('-','년 ')+'월';$('#work-count').textContent=`선택한 날짜 ${selected.size}개 / 최대 ${existing?1:10}개`;
 $('#work-calendar').innerHTML=['일','월','화','수','목','금','토'].map(x=>`<span class="weekday">${x}</span>`).join('')+calendarDays(month).map(day=>{if(!day)return '<span></span>';const clash=conflicts.find(s=>s.date===day);return `<button type="button" class="calendar-day ${selected.has(day)?'selected':''} ${clash?'work-conflict':''}" data-work-day="${day}" aria-pressed="${selected.has(day)}" aria-label="${day}${clash?' 이미 등록: '+esc(clash.content):''}">${Number(day.slice(-2))}${clash?'<small>등록됨</small>':''}</button>`}).join('');};
 $('#work-calendar').onclick=e=>{const b=e.target.closest('[data-work-day]');if(!b)return;const day=b.dataset.workDay;$('#work-notice').textContent='';if(selected.has(day))selected.delete(day);else if(activeSchedules(S.records,true).some(s=>s.work_type&&s.id!==existing?.id&&s.date===day))$('#work-notice').textContent='이미 업무일정이 등록된 날짜입니다.';else if(existing){selected.clear();selected.add(day);}else if(selected.size===10)$('#work-notice').textContent='한 번에 최대 10개 날짜까지 선택할 수 있습니다.';else selected.add(day);draw();};
 const move=n=>{const [y,m]=month.split('-').map(Number);month=new Date(Date.UTC(y,m-1+n,1)).toISOString().slice(0,7);draw();};$('#work-prev').onclick=()=>move(-1);$('#work-next').onclick=()=>move(1);$('#work-clear').onclick=()=>{selected.clear();draw();};
 for(const radio of document.querySelectorAll('[name=work_type]'))radio.onchange=()=>{$('#work-other').classList.toggle('hidden',radio.value!=='기타');};draw();
}
function scheduleForm(initialDate=calendarSelected||S.today()){
 const cs=all('customer').filter(c=>!c.deleted_at),createdTargets=new Set(),scheduleIds={calendar:S.id(),tasks:S.id()};
 modal('일정 등록',`<label>고객 검색<input type="search" id="schedule-customer-search" placeholder="고객명 또는 휴대폰 검색" autocomplete="off"></label><div id="schedule-customer-results" class="customer-search-results" role="region" aria-label="고객 검색 결과"></div><input type="hidden" name="customer_id" id="schedule-customer-select"><div class="actions"><span id="schedule-customer-selected" role="status">고객 없이 등록</span><button type="button" id="schedule-customer-clear">고객 없이 등록</button></div><p class="small muted">검색 결과에서 고객을 누르세요. 선택하지 않으면 개인 일정으로 등록됩니다.</p><div class="form-grid">${field('날짜 *','date',initialDate,'date','required')}<div id="standalone-time">${field('시간','time','','time')}</div></div>${field('내용 *','content','','text','required')}<div class="actions"><label class="check"><input type="checkbox" name="calendar_target" checked>캘린더</label><label class="check"><input type="checkbox" name="tasks_target">할 일</label></div>`,async f=>{const d=formData(f),targets=[...(d.calendar_target?['calendar']:[]),...(d.tasks_target?['tasks']:[])];if(!targets.length)throw new Error('캘린더 또는 할 일을 선택하세요.');for(const target of targets){if(createdTargets.has(target))continue;await S.submit('schedule.create',{id:scheduleIds[target],customer_id:d.customer_id||null,date:d.date,time:target==='calendar'?d.time:'',content:d.content,target});createdTargets.add(target);}close();toast('일정을 저장했습니다. Google 연결 후 자동 전송됩니다.');render(true);});
 const input=$('#schedule-customer-search'),picker=$('#schedule-customer-select'),results=$('#schedule-customer-results'),selected=$('#schedule-customer-selected');
 const filter=()=>{const q=input.value.trim().toLowerCase().replaceAll('-','');const matches=q?cs.filter(c=>`${c.name} ${c.phone}`.toLowerCase().replaceAll('-','').includes(q)):[];results.innerHTML=q?`<p class="small muted" role="status">검색 결과 ${matches.length}명</p>${matches.map(c=>`<button type="button" class="customer-search-result" data-customer-id="${c.id}" aria-pressed="${picker.value===c.id}"><strong>${esc(c.name)}</strong><span>${formatPhone(c.phone)}</span></button>`).join('')||'<p>검색 결과가 없습니다.</p>'}`:'';};
 results.addEventListener('click',e=>{const button=e.target.closest('[data-customer-id]');if(!button)return;const c=cs.find(c=>c.id===button.dataset.customerId);picker.value=c.id;selected.textContent=`선택 고객: ${c.name} · ${formatPhone(c.phone)}`;for(const item of results.querySelectorAll('[data-customer-id]'))item.setAttribute('aria-pressed',String(item===button));});
 $('#schedule-customer-clear').addEventListener('click',()=>{picker.value='';selected.textContent='고객 없이 등록';filter();});
 input.addEventListener('input',e=>{if(!e.isComposing)filter()});input.addEventListener('compositionend',filter);

}
function customerConsultation(cid){
 const ps=cases(cid).filter(p=>statuses.slice(0,3).includes(p.status)),chosen=ps.find(p=>p.id===new URLSearchParams(location.hash.split('?')[1]||'').get('case'));
 if(chosen)return openIntake(chosen.id);
 if(ps.length===1)return openIntake(ps[0].id);
 if(!ps.length)return caseForm(cid);
 modal('상담할 구매 건 선택',`<label>구매 건<select name="case_id" required>${ps.map(p=>`<option value="${p.id}">${esc(detailModel(p))} · ${esc(p.status)}</option>`).join('')}</select></label>`,async f=>{const id=f.elements.case_id.value;close();openIntake(id);},'상담 추가');
}

function aftercareForm(id){const t=rec(id);modal('출고 후 관리 등록',`<p><b>${esc(customer(t.customer_id).name)}</b> · ${esc(t.model)}</p>${field('날짜 *','date',S.today(),'date','required')}<label>관리내용 *<textarea name="content" required></textarea></label>${scheduleFields()}<section class="form-section"><h3>첨부파일</h3><input type="file" name="attachments" multiple aria-label="사후관리 첨부파일"></section>`,async f=>{const d=formData(f);await S.submit('aftercare.create',{id:S.id(),contract_id:id,date:d.date,content:d.content,schedules:scheduleData(d)},undefined,[...f.elements.attachments.files]);close();render(true);toast('사후관리 기록을 저장했습니다.');});}
function confirm(title,body,fn,label='확인'){modal(title,`<p class="confirmation">${body}</p>`,async()=>{await fn();close();render(true)},label)}
async function saveCase(){const f=$('#case-detail-form');if(!f||!f.reportValidity())return false;await S.submit('case.update',{...formData(f),id:f.dataset.id},Number(f.dataset.version));dirtyPage=false;render(true);return true;}
let contractSaveQueue=Promise.resolve(),contractEditRevision=0;
const savedContractMemoIds=new Set();
function contractSaveStatus(text){const status=$('#contract-autosave-status');if(status)status.textContent=text;}
async function saveContract(refresh=true){
 clearTimeout(checkSaveTimer);const f=$('#contract-form');if(!f)return true;if(!f.reportValidity()){contractSaveStatus('입력 내용을 확인해 주세요');return false;}
 const revision=contractEditRevision,d=formData(f);d.id=f.dataset.id;
 for(const k of ['price','discount']){d[k]=d[k].replaceAll(',','');if(d[k]&&!/^\d+$/.test(d[k]))throw new Error('차량가격과 할인금액은 원 단위 정수로 입력하세요.');}delete d.net_price;
 const addition=d.contract_memo.trim();if(addition){if(f.dataset.memoContent!==addition){f.dataset.memoContent=addition;f.dataset.memoSaveId=S.id();}d.memo_add={id:f.dataset.memoSaveId,content:addition};}delete d.contract_memo;
 d.contract_check_items=[...f.querySelectorAll('[data-check-id]')].map(row=>({id:row.dataset.checkId,label:row.querySelector('[data-check-label]').value}));
 contractSaveStatus('자동 저장 중…');
 const job=contractSaveQueue.catch(()=>{}).then(async()=>{
  if(d.memo_add&&savedContractMemoIds.has(d.memo_add.id))delete d.memo_add;
  await S.submit('contract.update',d,rec(d.id).version);
  if(d.memo_add)savedContractMemoIds.add(d.memo_add.id);
  f.dataset.version=rec(d.id).version;
  if(addition&&f.elements.contract_memo.value.trim()===addition){f.elements.contract_memo.value='';f.dataset.memoContent='';const count=f.querySelector('#contract-memo-count');if(count)count.textContent='0 / 1,000자';}
  if(revision===contractEditRevision)dirtyPage=false;
  contractSaveStatus(S.queue.some(op=>op.data?.id===d.id)?'기기에 저장됨 · 동기화 대기':'자동 저장 완료');
  if(refresh&&revision===contractEditRevision){contractSettingsOpen.delete(d.id);render(true);}else if(d.memo_add&&$('#contract-form')===f){const c=customer(rec(d.id).customer_id);f.querySelector('.contract-memo-list').innerHTML=S.contractMemos(rec(d.id),c.memo||'').map(m=>`<div class="contract-memo-entry"><time>${m.date?date(m.date):'기존 메모 · 작성일 미기록'}</time>${btn(esc(m.content.replace(/\s+/g,' ').trim()),'view-contract-memo',d.id+':'+m.id,'contract-memo-preview text-button')}</div>`).join('');}
  return true;
 });contractSaveQueue=job;try{return await job;}catch(err){dirtyPage=true;contractSaveStatus('자동 저장 실패 · 입력 내용 유지');throw err;}
}
function autoSaveContract(){saveContract(false).catch(err=>showError(err.message));}

function saveBlob(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000)}
function contactFile(cid){const c=customer(cid),p=firstCase(cid),created=new Date(c.created_at);const ymd=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'2-digit',month:'2-digit',day:'2-digit'}).format(created).replaceAll('-','');const name=c.name+'고객 '+String(p?.model||'').replaceAll(' ','')+' '+ymd;const v=s=>String(s||'').replaceAll('\\','\\\\').replaceAll('\n','\\n').replaceAll(',','\\,').replaceAll(';','\\;');saveBlob(new Blob([`BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${v(name)}\r\nN:;${v(name)};;;\r\nTEL;TYPE=CELL:${c.phone}\r\nEMAIL:${v(c.email)}\r\nEND:VCARD\r\n`],{type:'text/vcard;charset=utf-8'}),name+'.vcf');toast('연락처 파일을 열고 휴대폰에서 최종 저장하세요.');}
async function loadGoogle(){try{const r=await fetch('/api/google/status');if(!r.ok)throw new Error('status');googleState=await r.json();googleFetchError=false;}catch{googleFetchError=true;}paintGoogleIndicator();if(route().page==='settings')render();}
function readableChange(data){const labels={name:'고객명',phone:'휴대폰',email:'이메일',birth_date:'생년월일',insurance:'보험가입',gender:'성별',region:'거주지역',address:'주소',source:'유입경로',sns:'SNS',purchase_method:'구매방법',model:'차종',trim:'세부차종',model2:'추가 관심차종',trim2:'추가 세부차종',purchase_timing:'구매예정시기',purchase_date:'기존 구매예정일',status:'상태',date:'날짜',content:'내용',color:'색상',price:'차량가격',vin:'차대번호',plate:'차량번호',expected_delivery:'출고예정일',cancel_date:'해약일',cancel_reason:'해약사유',sale_date:'판매일',sale_method:'판매방식',sale_content:'판매내용'};return Object.entries(data).filter(([k])=>labels[k]).map(([k,v])=>labels[k]+': '+String(v??'')).join('\n');}
function conflictView(){
 if(!S.conflict)return toast(S.queue.length?'대기 입력을 서버에 전송 중입니다.':'확인할 충돌이 없습니다.');
 const op=S.queue.find(x=>x.id===S.conflict.id),current=S.conflict.current;
 modal('동기화 입력 확인',`<p>${esc(S.conflict.error)}</p>${current?`<h3>서버의 최신 내용</h3><pre class="scroll-content small">${esc(readableChange(current))}</pre>`:''}${op?`<h3>이 기기에서 저장한 내용</h3><pre class="scroll-content small">${esc(readableChange(op.data))}</pre>`:''}<div class="actions">${current?btn('내 입력으로 다시 저장','conflict-retry','','primary'):''}${op?btn('이 대기 입력 취소','conflict-discard','','danger'):''}${btn('대기 입력 내보내기','export-pending')}</div>`,async()=>close(),'닫기');
}
const otherDealerSaves=new Set();
async function action(name,id){
 if(name==='lightning-filter'){lightningOnly=!lightningOnly;render(true);return;}
 if(name==='toggle-lightning'){const c=customer(id);await S.submit('customer.update',{id,name:c.name,phone:c.phone,hot_customer:!c.hot_customer},c.version);if(dirtyPage){for(const b of document.querySelectorAll('[data-action="toggle-lightning"]'))if(b.dataset.id===id)b.outerHTML=lightningButton(customer(id));}else render();return;}
 if(name==='stats-period'){statisticsMode=id;if(id==='직접 설정'&&!statisticsStart){const p=statsPeriod('이번 달',S.today());statisticsStart=p.start;statisticsEnd=p.end;}statisticsMonth='';return render(true);}
 if(name==='stats-month'){statisticsMonth=id;return render(true);}
 if(name==='list-page'){const [kind,value]=id.split(':');if(!listPages[kind])return;listPages[kind].page=Number(value)||1;render(true);window.scrollTo(0,0);return;}
 if(name==='delete-schedule'){const s=rec(id);return confirm('일정 삭제',`${esc(s.google_title||s.content)} 일정을 삭제할까요? 연결된 Google 일정에도 삭제가 반영됩니다.`,async()=>{await S.submit('schedule.delete',{id},s.version);toast('일정을 삭제했습니다.');},'삭제')}

 if(name==='today-agenda'){calendarSelected=S.today();return render(true);}
 if(name==='complete-schedule'){const s=rec(id);if(s.completed||s.google_completion==='completed')return;await S.submit('schedule.complete',{id},s.version);render();if($('#modal').open){if($('#dialog-title').textContent==='예정 및 미완료 할 일')showTasks();else if($('#dialog-title').textContent.includes(' 일정 · '))showCalendarDay(calendarSelected);else viewSchedule(id);}toast('일정을 완료했습니다.');return}
 if(name==='edit-schedule'){const s=rec(id);if(s.work_type)return workForm(s);return modal('일정 수정',`<p>${esc(customer(s.customer_id)?.name||'고객 없는 일정')}</p><div class="form-grid">${field('예정일 *','date',s.date,'date','required')}${s.target==='calendar'?field('시간','time',s.time||'','time'):''}</div>${field('내용 *','content',s.google_title||s.title||s.content,'text','required')}${s.delivery_auto?`${select('진행상태','task_state',['미완료','완료'],s.completed?'완료':'미완료')}<label>세부정보<textarea name="google_notes" maxlength="7500">${esc(s.google_notes||'')}</textarea></label>`:''}`,async f=>{await S.submit('schedule.update',{id,...formData(f),...(s.delivery_auto?{completed:formData(f).task_state==='완료'}:{})},s.version);close();render();toast('일정을 수정했습니다.');})}

 if(name==='complete-check'){
  const [noteId,indexText]=id.split(':'),n=rec(noteId),index=Number(indexText);
  if(route().page!=='consultations'||route().id!==n?.case_id)return;
  if(!n.consultation_checks?.[index]||n.consultation_checks[index].done)return;
  await S.submit('consultation.check.complete',{id:noteId,index},n.version);
  const panel=document.querySelector(`[data-check-note="${CSS.escape(noteId)}"]`);
  if(panel)panel.outerHTML=consultationChecks(rec(noteId),true);else render(true);
  toast('체크항목을 완료했습니다.');return;
 }

 if(name==='message'){const c=customer(id);if(!c?.phone?.replace(/\D/g,''))throw new Error('고객의 휴대폰 번호를 먼저 등록해 주세요.');if(/Android|iPhone|iPad/i.test(navigator.userAgent)){location.href='sms:'+c.phone.replace(/\D/g,'');return;}return action('chattingplus',id)}
 if(name==='chattingplus'){const c=customer(id);const phone=c?.phone?.replace(/\D/g,'');if(!phone)throw new Error('고객의 휴대폰 번호를 먼저 등록해 주세요.');try{await navigator.clipboard.writeText(phone)}catch{throw new Error('번호를 복사하지 못했습니다. 브라우저의 클립보드 권한을 허용한 뒤 다시 눌러 주세요.')}toast('번호를 복사했습니다. 채팅+에서 새 대화를 열고 받는 사람에 ⌘V로 붙여넣으세요.');location.href='chattingplus://';return}


 if(name==='contract-calendar-collapse'){contractCalendarCollapsed=!contractCalendarCollapsed;return render(true);}
 if(name==='contract-calendar-day'){if(!contractCalendarMonths(S.today()).includes(id.slice(0,7)))return;contractCalendarSelected=id;return render(true);}
 if(name==='contract-calendar-today'){contractCalendarMonth=S.today().slice(0,7);contractCalendarSelected=S.today();return render(true);}
 if(name==='contract-calendar-select-month'){contractCalendarMonth=contractCalendarVisibleMonth(id,S.today());contractCalendarSelected='';return render(true);}
 if(name==='calendar-day'){calendarSelected=id;return render(true)}
 if(name==='all-tasks')return showTasks();
 if(name==='view-schedule')return viewSchedule(id);
 if(name==='calendar-today'){calendarSelected=S.today();calendarMonth=calendarSelected.slice(0,7);return render(true)}
 if(name==='calendar-month'){const [y,m]=calendarMonth.split('-').map(Number);calendarMonth=new Date(Date.UTC(y,m-1+Number(id),1)).toISOString().slice(0,7);calendarSelected=calendarMonth+'-01';return render(true)}
 if(name==='change-consultation-date'){const panel=$('#consultation-date-picker'),input=panel?.querySelector('input');if(!input)return;panel.hidden=false;input.focus();try{input.showPicker?.();}catch{}return;}
 if(name==='menu'){if(window.matchMedia('(max-width:720px)').matches)mobileMenuOpen=!mobileMenuOpen;else {sidebarCollapsed=!sidebarCollapsed;try{localStorage.setItem('byd-sidebar-collapsed',sidebarCollapsed?'1':'0');}catch{}}paintMainMenu();return;}
 if(name==='close'){close();return;}
 if(name==='sync'){await S.sync();render();return toast(syncLabel())}
 if(name==='new-customer')return customerForm();if(name==='edit-customer')return customerForm(id);
 if(name==='manual-customer-status'){
  const p=rec(id);if(!p||!statuses.slice(0,3).includes(p.status))return;
  modal('고객상태 선택',`<p class="small muted">${esc(p.trim||p.model||'관심차종')}의 고객상태를 바꿉니다.</p><div class="actions manual-status-choices">${statuses.slice(0,3).map(st=>`<button type="button" data-action="set-manual-customer-status" data-id="${esc(id)}:${st}" aria-pressed="${st===p.status}">${badge(st)}</button>`).join('')}</div>`,()=>{},'선택');
  $('#modal-form .dialog-actions').innerHTML=btn('취소','close');modalSubmit=null;return;
 }
 if(name==='set-manual-customer-status'){
  const [caseId,status]=id.split(':'),p=rec(caseId);
  if(!p||!statuses.slice(0,3).includes(status))return;
  if(p.status===status){close();return;}
  const saved=await S.submit('case.update',{id:caseId,status},p.version,[],true);close();render(true);
  toast(saved?'고객상태를 변경했습니다.':'변경 내용을 이 Mac에 보관했습니다. 동기화 확인을 기다립니다.');return;
 }
 if(name==='remove-interest'||name==='restore-interest'){
  const p=rec(id);if(!p)return;
  const removing=name==='remove-interest';
  const commit=async()=>{
   const saved=await S.submit(removing?'case.remove_interest':'case.restore_interest',{id},p.version,[],true);
   go('customers/'+encodeURIComponent(p.customer_id)+(removing?'':'?case='+encodeURIComponent(id)));
   toast(saved?(removing?'관심차종 목록에서 삭제했습니다. 상담 기록은 보관됩니다.':'관심차종을 복원했습니다.'):'변경 내용을 이 Mac에 보관했습니다. 동기화 확인을 기다립니다.');
  };
  if(removing)return confirm('관심차종 삭제',`<strong>${esc(p.trim||p.model||'이 차량')}</strong>을 관심차종 목록에서 제외할까요? 기존 상담·첨부·할 일은 지워지지 않습니다. 나중에 복원할 수 있습니다.`,commit,'목록에서 삭제');
  return confirm('관심차종 복원',`${esc(p.trim||p.model||'이 차량')}을 관심차종 목록에 다시 표시할까요?`,commit,'복원');
 }
 if(name==='new-case')return addInterestVehicle(id);if(name==='edit-case')return caseForm(id,true);
 if(name==='copy-phone'){await navigator.clipboard.writeText(customer(id).phone);return toast('전화번호를 복사했습니다.');}
 if(name==='view-cancellation'){const t=rec(id);modal('해약 내용',`<p>${date(t.cancel_date)} · ${esc(t.model)}</p><div class="consultation-content-scroll">${esc(t.cancel_reason||'')}</div>`,()=>close(),'닫기');$('#modal-form .dialog-actions').innerHTML=btn('닫기','close');return;}
 if(name==='more-consultations'){historyLimits.set(id,(historyLimits.get(id)||5)+5);return render(true);}
 if(name==='edit-customer-memo'){const c=customer(id);return modal('고객 메모',`<label>메모<textarea name="memo" maxlength="5000">${esc(c.memo||'')}</textarea></label>`,async f=>{await S.submit('customer.update',{id,name:c.name,phone:c.phone,memo:formData(f).memo},c.version);close();render(true);});}
 if(name==='change-vehicle'){const p=rec(id);return modal('차량변경',`<div class="form-grid">${interestFields(p)}</div>`,async f=>{await S.submit('case.update',{id,...formData(f)},p.version);close();render(true);});}
 if(name==='toggle-progress'){const [caseId,key]=id.split(':'),p=rec(caseId),c=customer(p.customer_id),state=customerCheck(c,key);const update=async()=>{await S.submit('customer.checklist',{id:c.id,case_id:caseId,key,done:!state.done},customer(c.id).version);close();render(true);};if(state.done)return confirm('완료 해제','이 항목의 완료 상태를 해제할까요?',update,'완료 해제');return update();}
 if(name==='consult-check-settings'){const c=customer(id);modal('체크 항목 설정',`<p class="small muted">항목명을 직접 입력하거나 수정하세요. 빈칸으로 저장하면 해당 항목을 숨깁니다. 최대 8개.</p><div class="contract-check-rows">${Array.from({length:8},(_,i)=>`<label>항목 ${i+1}<input type="text" name="text_${i}" maxlength="200" value="${esc(c.custom_consultation_checks?.[i]?.text||'')}" placeholder="직접 입력"></label>`).join('')}</div>`,async f=>{const items=Array.from({length:8},(_,i)=>{const old=c.custom_consultation_checks?.[i]||{};const text=f.elements['text_'+i].value.trim();return {text,done:!!text&&!!old.done};});await S.submit('customer.checklist.custom',{id,items},customer(id).version);close();render(true);},'저장');return;}
 if(name==='consult-check-toggle'){const [cid,index]=id.split(':'),c=customer(cid),items=(c.custom_consultation_checks||[]).map(x=>({...x}));items[Number(index)].done=!items[Number(index)].done;await S.submit('customer.checklist.custom',{id:cid,items},c.version);render(true);return;}
 if(name==='reset-custom-checks'){const c=customer(id);return confirm('체크리스트 완료 초기화','직접 작성한 항목의 완료 체크를 모두 해제할까요? 입력한 내용은 유지됩니다.',async()=>{const items=(checklistDrafts.get(id)||c.custom_consultation_checks||[]).map(x=>({...x,done:false}));await S.submit('customer.checklist.custom',{id,items},customer(id).version);checklistDrafts.delete(id);render(true);},'초기화');}
 if(name==='reset-consultation-checks'){const p=rec(id),c=customer(p.customer_id);return confirm('체크리스트 초기화','시승·견적 완료 상태를 포함한 고객 체크리스트를 초기화할까요?',async()=>{await S.submit('customer.checklist',{id:c.id,case_id:id,key:'reset'},customer(c.id).version);render(true);},'초기화');}
 if(name==='delete-consultation'){const n=rec(id);return confirm('상담내용 삭제','이 상담내용을 목록에서 삭제할까요? 연결된 일정과 첨부파일은 유지됩니다.',async()=>{await S.submit('consultation.delete',{id},n.version);render(true);toast('상담내용을 삭제했습니다.');},'삭제');}
 if(name==='delete-case-file')return confirm('파일 삭제','이 첨부파일을 목록에서 삭제할까요?',async()=>{await S.deleteAttachment(id);render(true);toast('첨부파일을 삭제했습니다.');},'삭제');
 if(['profile-other-purchase','profile-competitor-purchase'].includes(name)){
  const p=rec(id);if(!p)return;
  const other=name==='profile-other-purchase',label=other?'타딜러 구매':'타사차량 구매';
  return confirm(label+' 기록',`${esc(detailModel(p)||'선택한 관심차종')} 상담을 ${label}로 기록하고 잠재고객으로 변경할까요?`,()=>action(other?'other-dealer-purchase':'competitor-purchase',id),'기록');
 }
 if(name==='other-dealer-purchase'){
  const p=rec(id);if(!p||p.other_dealer_purchase_date||otherDealerSaves.has(id))return;
  otherDealerSaves.add(id);
  try{await S.submit('case.other_dealer_purchase',{id},p.version);render(true);toast('타딜러 구매를 기록하고 잠재고객으로 변경했습니다.');}
  finally{otherDealerSaves.delete(id);}
  return;
 }
 if(name==='competitor-purchase'){const p=rec(id);if(!p||p.competitor_purchase_date)return;await S.submit('case.competitor_purchase',{id},p.version);render(true);toast('타사차량 구매를 기록하고 잠재고객으로 변경했습니다.');return;}
 if(name==='edit-consultation')return editConsultation(id);
 if(name==='overview-timing'||name==='overview-contact'){
  if(name==='overview-timing')purchaseTimeFilter=id;
  else contactDueFilter=id;
  listPages.customers.page=1;render(true);return;
 }
 if(name==='legacy-customer-directory')return showLegacyCustomerDirectory();
 if(name==='new-customer-intake')return openIntake();
 if(name==='unified-vehicle'){const p=rec(id);modal('차량변경',`<div class="form-grid">${crmVehicleSelect(p)}</div>`,async f=>{const d=formData(f);await S.submit('case.update',{id,model:d.model,trim:d.trim,color:d.color,interior_color:d.interior_color},p.version);close();render(true);});bindCrmVehicle($('#modal-form'));return;}
 if(name==='open-intake')return openIntake(id);
 if(name==='customer-consultation')return customerConsultation(id);
 if(name==='new-consultation'){go('consultations/'+id);return;}if(name==='view-consultation')return viewConsultation(id);
 if(name==='customer-sheet-view'){
  const chosen=new URLSearchParams(location.hash.split('?')[1]||'').get('case');
  const rows=all('consultation').filter(n=>n.customer_id===id&&(!chosen||n.case_id===chosen)).sort(byNewest);
  if(!rows.length)return;
  if(rows.length===1)return openIntake(rows[0].case_id,rows[0]);
  return modal('볼 상담기록지 선택',`<label>상담 기록<select name="note_id" required>${rows.map(n=>`<option value="${esc(n.id)}">${date(n.date)} · ${esc(detailModel(rec(n.case_id)))} · ${esc(String(n.content||'').replace(/\s+/g,' ').slice(0,44))}</option>`).join('')}</select></label>`,async f=>{const n=rows.find(r=>r.id===f.elements.note_id.value);if(n){close();openIntake(n.case_id,n);}},'기록지 보기');
 }
 if(name==='customer-detail-task'){
  const p=rec(id),c=p&&customer(p.customer_id);if(!c||c.deleted_at)return;
  return modal('고객 할 일 추가',`<p><b>${esc(c.name)}</b> · ${esc(detailModel(p))}</p>${field('기한 *','date',S.today(),'date','required')}${field('할 일 *','content','','text','required maxlength="500"')}`,async f=>{const d=formData(f);if(!d.content.trim())throw new Error('할 일을 입력하세요.');await S.submit('schedule.create',{id:S.id(),customer_id:c.id,case_id:p.id,date:d.date,content:d.content,time:'',target:'tasks'});close();render(true);toast('할 일을 저장했습니다.');},'저장');
 }
 if(name==='attach-customer-detail'){
  const ps=cases(id);if(!ps.length)return;
  const selected=new URLSearchParams(location.hash.split('?')[1]||'').get('case');
  const chosen=ps.find(p=>p.id===selected)||(ps.length===1?ps[0]:null);
  if(chosen)return action('attach-case-files',chosen.id);
  return modal('첨부파일을 연결할 관심차종 선택',`<label>관심차종<select name="case_id" required>${ps.map(p=>`<option value="${esc(p.id)}">${esc(detailModel(p))} · ${esc(p.status)}</option>`).join('')}</select></label>`,async f=>{const id=f.elements.case_id.value;close();return action('attach-case-files',id);},'계속');
 }
 if(name==='attach-case-files')return modal(rec(id)?.kind==='contract'?'계약 파일 첨부':'상담 파일 첨부',`<p><b>${esc(detailModel(rec(id)))}</b>에 파일을 첨부합니다.</p><label>첨부파일<input type="file" name="attachments" multiple required aria-label="상담 상세 첨부파일"></label><p class="small muted">파일당 25MB 이하 · 여러 파일 선택 가능</p>`,async f=>{await S.attachFiles(id,[...f.elements.attachments.files]);close();render();toast('파일을 저장했습니다. 서버 연결 시 자동으로 전송됩니다.');},'첨부');
 if(name==='new-work')return workForm();if(name==='new-schedule')return scheduleForm();if(name==='new-aftercare')return aftercareForm(id);
 if(name==='filter'){statusFilter=id;return render(true)}
 if(name==='contact')return contactFile(id);
 if(name==='toggle-fullscreen'){
  window.webkit?.messageHandlers?.bydFullscreen?.postMessage('toggle');
  return;
 }
 if(name==='manage-password'){
  const bridge=window.webkit?.messageHandlers?.bydPassword;
  if(bridge)bridge.postMessage(id);
  return;
 }
 if(name==='setting-tab'){settingTab=id;dirtyPage=false;render(true);if(id==='Google 연동')await loadGoogle();if(id==='휴대폰 연결')await loadMobile();return}
 if(name.startsWith('mobile-'))return mobileAction(name,id);
 if(name==='calls-tab'){callsTab=id;return render(true)}
 if(name==='calls-refresh')return loadCalls();
 if(name==='calls-prune'){const d=$('#prune-day')?.value||'';if(!/^\d{4}-\d{2}-\d{2}$/.test(d))return toast('날짜를 고르세요.');pruneDay=d;return confirm('상담 가능 번호 기록 삭제',`${d} 이전의 '상담 가능성 높음' 번호 통화·문자 기록과 요약을 지웁니다. 되돌릴 수 없습니다.`,async()=>{const r=await S.api('/api/mobile/unknown/prune',{before:d});toast(`기록 ${r.removed}건, 요약 ${r.summaries}건을 지웠습니다.`);await loadCalls()},'삭제')}
 if(name==='parties-edit')return partiesForm(id);
 if(name==='related-add'||name==='related-remove')return relatedAction(name,id);
 if(name==='convert'){if(dirtyPage)throw new Error('입력 중인 상담·구매정보를 먼저 저장한 뒤 계약 처리해 주세요.');const p=rec(id);return confirm('계약 처리',`${esc(customer(p.customer_id).name)} 고객의 ${esc(p.model||'구매 건')}을 계약관리로 이동합니다. 상담 기록은 유지됩니다.`,async()=>{const contractId=S.id();await S.submit('contract.create',{id:contractId,case_id:id},p.version);go('contracts/'+contractId)},'계약 처리')}
 if(name==='delivery-file-menu'){const f=[...S.fileList,...S.attachments].find(x=>x.id===id);return modal('첨부파일',`<p>${esc(f?.name||'')}</p>${btn('파일 삭제','delete-case-file',id,'danger')}`,()=>close(),'닫기');}
 if(name==='delivery-customer-edit')return customerForm(id);
 if(name==='delivery-vehicle-edit'){const t=rec(id);return modal('출고차량정보 수정',`<div class="form-grid">${vehicleFields(t)}${field('차대번호(VIN)','vin',t.vin,'text','maxlength="17"')}${field('차량번호','plate',t.plate,'text')}</div>`,async f=>{await S.submit('contract.update',{id,...formData(f)},rec(id).version);close();render(true);});}
 if(name==='delivery-consult-add'){const t=rec(id);return modal('상담내용 추가',`${field('상담일 *','date',S.today(),'date','required')}<label>상담내용 *<textarea name="content" required maxlength="20000"></textarea></label>`,async f=>{await S.submit('consultation.create',{id:S.id(),case_id:t.case_id,contract_id:id,...formData(f)});close();render(true);});}
 if(name==='delivery-consult-manage'){const n=rec(id);modal('상담내용',`<p>${date(n.date)}</p><div class="consultation-content-scroll">${esc(n.content)}</div>`,()=>close(),'닫기',btn('수정','edit-consultation',id)+btn('삭제','delete-consultation',id,'danger'));return;}
 if(name==='delivery-task-add')return deliveryTaskForm(id);
 if(name==='delivery-task-edit')return deliveryTaskForm(rec(id).contract_id,id);
 if(name==='delivery-filter-reset'){deliveryFilters={q:'',model:'',grade:'',type:'',method:'',start:'',end:''};deliveryPage=1;render(true);return;}
 if(name==='delivery-page'){deliveryPage=Number(id);render(true);return;}
 if(name==='delivery-manage'){const t=rec(id);modal('출고 관리',`${field('실제 출고일 *','delivery_date',t.delivery_date,'date','required')}<label>비고<textarea name="delivery_note" maxlength="1000">${esc(t.delivery_note||'')}</textarea></label><div class="actions"><a href="#contracts/${id}" data-action="delivery-contract" data-id="${id}">계약정보 보기</a>${btn('출고완료 해제','delivery-revert',id,'danger')}${btn('기존 출고 상세','delivery-existing',id,'text-button')}</div>`,async f=>{await S.submit('delivery.update',{id,...formData(f)},rec(id).version);close();render(true);});return;}
 if(name==='delivery-contract'||name==='delivery-existing'){close();go((name==='delivery-contract'?'contracts/':'deliveries/')+id);return;}
 if(name==='delivery-revert'){return confirm('출고완료 해제','출고완료를 해제하고 계약관리로 되돌릴까요? 기존 출고 기록은 이력에 보존됩니다.',async()=>{await S.submit('delivery.revert',{id},rec(id).version);close();go('contracts/'+id);},'출고완료 해제');}
 if(name==='deliver'){
  if(dirtyPage&&!(await saveContract()))return;
  const t=rec(id),deliveryDay=t.expected_delivery||S.today();return confirm('출고완료',`실제 차량을 인도하셨나요? ${esc(t.model)} 차량을 출고관리로 이동하고 ${date(deliveryDay)}을 출고일로 기록합니다.${t.expected_delivery?' (계약관리 출고예정일 기준)':' (계약관리 출고예정일 미입력으로 오늘 날짜 사용)'}`,async()=>{await S.submit('contract.deliver',{id,delivery_date:deliveryDay},rec(id).version);dirtyPage=false;go('deliveries/'+id)},'인도 확인 · 출고완료');
 }
 if(name==='copy-contract-phone'){await navigator.clipboard.writeText(customer(id).phone);return toast('전화번호를 복사했습니다.');}
 if(name==='view-contract-memo'){const [contractId,memoId]=id.split(':');if(dirtyPage&&!(await saveContract()))return;const t=rec(contractId),c=customer(t.customer_id),m=S.contractMemos(t,c.memo||'').find(x=>x.id===(memoId||'legacy'));if(!m)return;modal('메모 수정',`<p class="small muted">${m.date?date(m.date):'기존 메모 · 작성일 미기록'}</p><label>메모<textarea name="content" maxlength="1000" rows="10" aria-label="계약 메모">${esc(m.content)}</textarea></label>`,async f=>{await S.submit('contract.update',{id:contractId,memo_edit:{id:m.id,content:formData(f).content}},t.version);close();render(true);toast('메모를 수정했습니다.');},'저장하기');return;}
 if(name==='contract-customer-edit'){if(dirtyPage&&!(await saveContract()))return;return customerForm(id);}
 if(name==='contract-check-settings'){const panel=$('#contract-check-settings');panel.hidden=!panel.hidden;if(panel.hidden)contractSettingsOpen.delete(id);else contractSettingsOpen.add(id);return;}
 if(name==='contract-check-add'){const rows=$('#contract-check-rows');if(rows.children.length>=40)throw new Error('체크 항목은 최대 40개까지 추가할 수 있습니다.');rows.insertAdjacentHTML('beforeend',contractCheckRow({id:S.id(),label:''}));dirtyPage=true;rows.lastElementChild.querySelector('input').focus();return;}
 if(name==='contract-check-remove'){const row=[...document.querySelectorAll('[data-check-id]')].find(r=>r.dataset.checkId===id);row?.remove();dirtyPage=true;contractEditRevision++;autoSaveContract();return;}
 if(name==='contract-check-reset'){if(dirtyPage&&!(await saveContract()))return;return confirm('체크리스트 초기화','모든 체크 항목의 완료 표시를 해제할까요? 항목명과 진행상태는 유지됩니다.',async()=>{await S.submit('contract.check.reset',{id},rec(id).version);render(true);},'전체 초기화');}
 if(name==='contract-check-toggle'){const [contractId,itemId]=id.split(':');if(dirtyPage&&!(await saveContract()))return;const t=rec(contractId),item=S.contractChecks(t).find(x=>x.id===itemId);if(!item)throw new Error('체크 항목을 찾을 수 없습니다.');await S.submit('contract.check.toggle',{id:contractId,item_id:itemId,done:!item.completed_date},t.version);dirtyPage=false;render(true);return;}
 if(name==='contract-progress'){const [contractId,key]=id.split(':');if(dirtyPage&&!(await saveContract()))return;if(key==='delivery')return action('deliver',contractId);const t=rec(contractId),day=S.contractProgress(t,key);const update=async()=>{await S.submit('contract.progress',{id:contractId,key,done:!day},rec(contractId).version);render(true);};if(day)return confirm('완료 해제','이 진행상태의 완료 표시를 해제할까요? 실제 입금 내역과 금액은 변경되지 않습니다.',update,'완료 해제');return update();}
 if(name==='cancel-contract'){if(dirtyPage&&!(await saveContract()))return;return modal('계약 해약',`${field('해약일 *','cancel_date',S.today(),'date','required')}<label>해약사유 *<textarea name="cancel_reason" required></textarea></label><p class="muted small">계약 기록을 보존하고 잠재고객으로 변경합니다.</p>`,async f=>{const t=rec(id);await S.submit('contract.cancel',{id,...formData(f)},t.version);dirtyPage=false;close();go('consultations/'+t.case_id)},'해약 처리')}
 if(name==='sell')return modal('차량 판매',`${field('판매일 *','sale_date',S.today(),'date','required')}${select('판매방식 *','sale_method',['개인판매','중고차업체','대차·트레이드인','기타'],'','required')}<label>판매내용 *<textarea name="sale_content" required></textarea></label>`,async f=>{await S.submit('vehicle.sell',{id,...formData(f)},rec(id).version);close();render(true)},'판매 처리');
 if(name==='trash')return confirm('고객을 휴지통으로 이동',`${esc(customer(id).name)} 고객과 연결된 기록을 목록에서 숨깁니다. 30일 동안 복구할 수 있습니다.`,async()=>{await S.submit('customer.trash',{id},rec(id).version);go('customers')},'휴지통으로 이동');
 if(name==='restore-customer'){await S.submit('customer.restore',{id},rec(id).version);return render(true)}
 if(name==='purge')return confirm('영구삭제',`${esc(customer(id).name)} 고객과 상담·계약·출고·첨부파일을 영구삭제합니다. 복구하려면 별도 백업이 필요합니다.`,async()=>{await S.submit('customer.purge',{id},rec(id).version)},'영구삭제');
 if(name==='google-connect'){const r=await fetch('/api/google/start');const j=await r.json();if(!r.ok)throw new Error(j.error);location.href=j.url;return}
 if(name==='google-disconnect')return confirm('Google 연결 해제','Google에 이미 등록된 일정은 유지됩니다. 새 일정 전송은 다시 연결할 때까지 대기합니다.',async()=>{await S.api('/api/google/disconnect');await loadGoogle()},'연결 해제');
 if(name==='google-status'){if(googleIndicator().state==='disconnected'){settingTab='Google 연동';go('settings');render(true);await loadGoogle();}else await loadGoogle();return;}
 if(name==='google-sync'){googleState=await S.api('/api/google/sync');await S.sync();render(true);return toast('Google 연결 상태를 확인했습니다.')}
 if(name==='backup'){const r=await S.api('/api/backup');await S.sync();return toast('백업 완료: '+r.path)}
 if(name==='restore'){
  const file=$('#restore-file').files[0];if(!file)throw new Error('백업 파일을 선택하세요.');if(S.queue.length||S.attachments.length)throw new Error('이 기기의 대기 입력을 먼저 동기화하세요.');
  return confirm('백업 복원','현재 데이터를 자동백업한 뒤 선택한 백업으로 교체합니다. 저장 대기 입력이 없는지 확인하세요.',async()=>{const r=await fetch('/api/restore',{method:'POST',headers:{'X-BYD-Request':'1'},body:file});const j=await r.json();if(!r.ok)throw new Error(j.error);await S.resetLocal()},'복원');
 }
 if(name==='persist'){const yes=await navigator.storage?.persist?.();return toast(yes?'이 기기의 저장공간 유지가 허용되었습니다.':'브라우저가 자동으로 결정합니다. 대기 입력은 지우지 마세요.')}
 if(name==='conflict')return conflictView();
 if(name==='conflict-retry'){await S.resolveConflict('retry');close();return render(true)}
 if(name==='conflict-discard')return confirm('대기 입력 취소','이 입력은 서버에 반영되지 않습니다. 필요한 내용을 내보냈는지 확인하세요.',async()=>S.resolveConflict('discard'),'입력 취소');
 if(name==='export-pending'){saveBlob(new Blob([JSON.stringify(await S.exportPending())],{type:'application/json'}),'BYD-대기입력-'+S.today()+'.json');return}
 if(name==='import-pending'){const f=$('#pending-file').files[0];if(!f)throw new Error('대기 입력 파일을 선택하세요.');await S.importPending(JSON.parse(await f.text()));return toast('대기 입력을 가져왔습니다.')}
 if(name==='reset-local')return confirm('이 기기 저장소 초기화','서버 데이터는 유지됩니다. 동기화 대기 입력이나 첨부파일이 있으면 초기화할 수 없습니다.',async()=>S.resetLocal(),'기기 데이터 초기화');
}
document.addEventListener('click',async e=>{
 const deliveryRow=e.target.closest('[data-delivery-row]');if(deliveryRow&&!e.target.closest('a,button,input,select')){go('deliveries/'+deliveryRow.dataset.deliveryRow);return;}
 const contractRow=e.target.closest('[data-contract-row]');if(contractRow&&!e.target.closest('a,button,input,select')){go('contracts/'+contractRow.dataset.contractRow);return;}
 const nav=e.target.closest('a[href^="#"]');
 if(nav&&dirtyPage&&!nav.dataset.action&&$('#contract-form')){e.preventDefault();try{if(await saveContract(false))go(nav.getAttribute('href').slice(1));}catch(err){showError(err.message);}return;}
 if(nav&&dirtyPage&&!nav.dataset.action){e.preventDefault();return confirm('이동하기','저장하지 않은 변경이 있습니다. 저장하지 않고 이동할까요?',async()=>{dirtyPage=false;go(nav.getAttribute('href').slice(1))},'저장하지 않고 이동');}
 const file=e.target.closest('[data-file]');if(file){const f=S.attachments.find(x=>x.id===file.dataset.file);if(f){e.preventDefault();saveBlob(f.blob,f.name)}return}
 const b=e.target.closest('[data-action]');if(!b){const row=e.target.closest('[data-overview-href]');if(row&&!e.target.closest('a,button,input,select,textarea')&&!String(window.getSelection()||'').trim())location.hash=row.dataset.overviewHref;return;}e.preventDefault();try{await action(b.dataset.action,b.dataset.id)}catch(err){showError(err.message)}
});
function showError(message){const target=$('#modal').open?$('#modal-error'):$('#page-error');if(target)target.textContent=message;else toast(message)}
document.addEventListener('submit',async e=>{
 e.preventDefault();const f=e.target;if(f.dataset.submitting)return;f.dataset.submitting='1';const submit=e.submitter||f.querySelector('[type=submit]');if(submit)submit.disabled=true;
 try{
  if(f.id==='delivery-vehicle-form'){await S.submit('contract.update',{id:f.dataset.id,...formData(f)},Number(f.dataset.version));dirtyPage=false;render(true);toast('차량정보를 저장했습니다.');}
  if(f.id==='delivery-filter-form'){const d=formData(f);if(d.start&&d.end&&d.start>d.end)throw new Error('출고일 시작일과 종료일을 확인하세요.');deliveryFilters=d;deliveryPage=1;render(true);}
  if(f.id==='modal-form'&&modalSubmit)await modalSubmit(f,e.submitter);
  if(f.id==='custom-checklist-form'){const items=readCustomChecks(f);if(items.some(x=>x.done&&!x.text.trim()))throw new Error('완료할 체크항목의 내용을 먼저 입력하세요.');await S.submit('customer.checklist.custom',{id:f.dataset.id,items},customer(f.dataset.id).version);checklistDrafts.delete(f.dataset.id);dirtyPage=false;render(true);toast('체크리스트를 저장했습니다.');}
  if(f.id==='purchase-info-form'){document.activeElement?.blur();await purchaseMethodSave;}
  if(f.id==='purchase-special-form'){
   const p=rec(f.dataset.id),special_note=f.elements.special_note.value.trim();
   if(special_note===(p.special_note||'')){dirtyPage=false;return;}
   const saved=await S.submit('case.update',{id:p.id,special_note},p.version,[],true);dirtyPage=false;render(true);
   toast(saved?'특이사항을 저장했습니다.':'입력 내용은 이 Mac에 보관했습니다. 동기화 확인을 기다립니다.');
  }
  if(f.id==='inline-consultation-form'){const p=rec(f.dataset.id),data=formData(f),draft=consultationDrafts.get(p.id),schedules=[];if(data.add_calendar||data.add_task){if(!data.followup_content.trim()||!data.followup_date)throw new Error('일정등록 내용과 일정일 / 할 일 기한을 입력하세요.');if(data.add_calendar)schedules.push({id:draft.schedule_id,target:'calendar',date:data.followup_date,time:data.followup_time,content:data.followup_content});if(data.add_task)schedules.push({id:draft.task_id,target:'tasks',date:data.followup_date,time:'',content:data.followup_content});}await S.submit('consultation.create',{id:draft.id,case_id:p.id,date:data.date,content:data.content,followup_content:data.followup_content,followup_date:data.followup_date,followup_time:data.followup_time,schedules});consultationDrafts.delete(p.id);dirtyPage=false;render(true);toast('상담을 저장했습니다.');}
  if(f.id==='case-detail-form'){await saveCase();toast('상담정보를 저장했습니다.');}

  if(f.id==='contract-form'){await saveContract();toast('계약정보와 날짜별 일정을 저장했습니다. Google Calendar에 자동 연동됩니다.');}
  if(f.id==='items-form'){const data=Object.fromEntries(Object.entries(formData(f)).map(([k,v])=>[k,[...new Set(v.split('\n').map(x=>x.trim()).filter(Boolean))]]));await S.api('/api/settings',data);dirtyPage=false;await S.sync();toast('항목을 저장했습니다.');}
  if(f.id==='backup-settings'){const data=formData(f);await S.api('/api/settings',{backup_path:data.backup_path,auto_backup:!!data.auto_backup});dirtyPage=false;await S.sync();toast('백업 설정을 저장했습니다.');}
  if(f.id==='google-form'){await S.api('/api/google/config',formData(f));dirtyPage=false;render(true);toast('연결 정보를 저장했습니다. 연결 버튼을 눌러 승인하세요.');}
 }catch(err){showError(err.message)}finally{delete f.dataset.submitting;if(submit)submit.disabled=false}
});
function updateSearchResults(){
 const page=route().page,view=page==='customers'?customerList:page==='consultations'?consultationList:page==='contracts'?contractList:page==='deliveries'?deliveryList:null;
 if(!view)return;
 const template=document.createElement('template');template.innerHTML=view();
 const old=$('.main .card'),fresh=template.content.querySelector('.card');if(!old||!fresh)return;
 for(const child of [...old.children])if(!child.classList.contains('toolbar'))child.remove();
 for(const child of [...fresh.children])if(!child.classList.contains('toolbar'))old.append(child);
}
document.addEventListener('submit',e=>{if(e.target.id!=='statistics-dates')return;e.preventDefault();e.stopImmediatePropagation();const f=new FormData(e.target);statisticsStart=f.get('start');statisticsEnd=f.get('end');statisticsMonth='';render(true);},true);
document.addEventListener('compositionstart',e=>{if(e.target.id==='search')composingSearch=true;});
document.addEventListener('compositionend',e=>{if(e.target.id==='search'){composingSearch=false;search=e.target.value;updateSearchResults();}});
function readCustomChecks(form){const c=customer(form.dataset.id);return Array.from({length:8},(_,i)=>({text:form.elements['text_'+i].value,done:form.elements['done_'+i].checked,date:(c.custom_consultation_checks||[])[i]?.date||''}));}
function rememberConsultationDraft(form){if(form?.id==='custom-checklist-form'){checklistDrafts.set(form.dataset.id,readCustomChecks(form));return;}if(form?.id==='purchase-info-form'){purchaseDrafts.set(form.dataset.id,formData(form));return;}if(form?.id!=='inline-consultation-form')return;Object.assign(consultationDrafts.get(form.dataset.id),{add_calendar:false,add_task:false},formData(form));}
document.addEventListener('change',e=>{const f=e.target.closest('#contract-form');if(f&&!e.target.dataset.contractCheck&&e.target.name!=='net_price'){
 if(e.target.hasAttribute('data-registrant-same')&&e.target.checked){const c=customer(rec(f.dataset.id).customer_id);for(const [key,value] of Object.entries(registrantFromCustomer(c)))f.elements[key].value=value;}
 if(['registrant_name','registrant_phone','registrant_email','registrant_address'].includes(e.target.name))f.querySelector('[data-registrant-same]').checked=registrantMatchesCustomer(formData(f),customer(rec(f.dataset.id).customer_id));
 contractEditRevision++;autoSaveContract();}});
document.addEventListener('focusout',e=>{if(e.target.closest('#contract-form')&&e.target.matches('input:not([type=checkbox]):not([type=radio]),textarea'))autoSaveContract();});
document.addEventListener('input',e=>{
 if(e.target.closest('#purchase-special-form'))dirtyPage=true;
 if(e.target.dataset.contractCheck)return;
 if(e.target.closest('#contract-form')){contractEditRevision++;contractSaveStatus('입력 중 · 변경 후 자동 저장');const f=e.target.form;if(e.target.name==='vin')e.target.value=e.target.value.toUpperCase();if(e.target.hasAttribute('data-money')){const value=e.target.value.replaceAll(',','');if(/^\d*(\.\d*)?$/.test(value)){e.target.value=value.includes('.')?Number(value.split('.')[0]||0).toLocaleString('ko-KR')+'.'+value.split('.')[1]:value?Number(value).toLocaleString('ko-KR'):'';}f.elements.net_price.value=f.elements.price.value?money(Number(f.elements.price.value.replaceAll(',',''))-Number(f.elements.discount.value.replaceAll(',',''))):'';}if(e.target.name==='contract_memo')$('#contract-memo-count').textContent=e.target.value.length+' / 1,000자';}
 rememberConsultationDraft(e.target.closest('form'));
 if(e.target.name==='phone'){const digits=e.target.value.replace(/\D/g,'').slice(0,11);e.target.value=digits.length<=3?digits:digits.length<=7?digits.slice(0,3)+'-'+digits.slice(3):digits.slice(0,3)+'-'+digits.slice(3,digits.length-4)+'-'+digits.slice(-4)}
 if(e.target.id==='search'){search=e.target.value;if(composingSearch||e.isComposing)return;updateSearchResults();return}
 if(e.target.closest('form')&&!e.target.closest('dialog')&&!e.target.closest('#purchase-info-form'))dirtyPage=true;
});
document.addEventListener('change',e=>{
 const t=e.target;
 if(t.name==='date'&&t.closest('#inline-consultation-form')){const draft=consultationDrafts.get(t.form.dataset.id);draft.date_changed=true;draft.date=t.value;const display=$('#consultation-date-display');display.textContent=date(t.value);display.dateTime=t.value;$('#consultation-date-picker').hidden=!!t.value;}
 if(t.closest('#purchase-info-form')&&['purchase_method','purchase_timing','source','source_other','sns'].includes(t.name)){
  const form=t.form,id=form.dataset.id;rememberConsultationDraft(form);const data=formData(form),key=t.name,value=t.value;
  if(key==='source'){$('#purchase-sns').classList.toggle('hidden',value!=='SNS');$('#purchase-source-other').classList.toggle('hidden',value!=='기타');if(value==='기타'){form.elements.source_other.focus();return;}}
  if(key==='source_other'&&!value.trim()){showError('유입경로를 입력하세요.');return;}
  purchaseMethodSave=purchaseMethodSave.catch(()=>{}).then(async()=>{const p=rec(id);if(['purchase_method','purchase_timing'].includes(key))await S.submit('case.update',{id,[key]:value},p.version);else {const c=customer(p.customer_id),sourceValue=key==='source_other'?value.trim():data.source==='기타'?data.source_other.trim():data.source;if(!sourceValue&&data.source==='기타')return;await S.submit('customer.update',{id:c.id,name:c.name,phone:c.phone,source:sourceValue,sns:sourceValue==='SNS'?data.sns:''},c.version);}toast('구매정보를 자동 저장했습니다.');}).catch(err=>showError('구매정보 저장 실패: '+err.message));return;
 }
 if(t.id==='delivery-consult-sort'){deliveryConsultSort=t.value;render(true);return;}
 if(t.dataset.customerGrade){const c=customer(t.dataset.customerGrade);S.submit('customer.update',{id:c.id,name:c.name,phone:c.phone,customer_grade:t.value},c.version).then(()=>render(true)).catch(err=>showError(err.message));return;}
 if(t.dataset.consultCheck){action('consult-check-toggle',t.dataset.consultCheck).catch(err=>{t.checked=!t.checked;showError(err.message)});return;}
 if(t.dataset.contractCheck){action('contract-check-toggle',t.dataset.contractCheck).catch(err=>{t.checked=!t.checked;showError(err.message)});return;}
 if(t.closest('#delivery-vehicle-form')&&t.name==='model'){const photo=t.closest('.delivery-vehicle-card').querySelector('img');photo.src=vehiclePhotos[t.value]?'/vehicles/'+vehiclePhotos[t.value]+'.png':'/vehicle-default.svg';photo.alt=t.value||'출고차량';}
 if(t.closest('#contract-form')){if(t.name==='registrant_type')updateRegistrant(t.form);if(t.name==='model'){$('#contract-photo').src=vehiclePhotos[t.value]?'/vehicles/'+vehiclePhotos[t.value]+'.png':'/vehicle-default.svg';$('#contract-photo').alt=t.value||'계약차량';}}
 rememberConsultationDraft(t.closest('form'));
 if(t.closest('#inline-consultation-form')){$('#inline-followup').classList.toggle('hidden',!t.form.elements.add_calendar.checked&&!t.form.elements.add_task.checked);$('#inline-time').classList.toggle('hidden',!t.form.elements.add_calendar.checked);}
 if(t.name==='source'&&t.closest('#purchase-info-form'))$('#purchase-sns').classList.toggle('hidden',t.value!=='SNS');
 if(t.name==='consultation_status'){const p=rec(t.dataset.case);S.submit('case.update',{id:p.id,status:t.value},p.version).then(()=>render(true)).catch(err=>showError(err.message));return;}
 if(t.name==='calendar_target')$('#standalone-time')?.classList.toggle('hidden',!t.checked);
 if(t.name==='registration_start'||t.name==='registration_end'){if(t.name==='registration_start')registrationStart=t.value;else registrationEnd=t.value;render(true);return;}
 if(t.id==='consultation-sort'){consultationSort=t.value;render(true);return;}
 if(t.name==='model'||t.name==='model2'){const trim=t.closest('form')?.querySelector(t.name==='model'?'[name=trim]':'[name=trim2]');if(trim)trim.innerHTML=option(trimsFor(t.value));}
 if(t.name==='checklist'){clearTimeout(checkSaveTimer);checkSaveTimer=setTimeout(async()=>{try{await saveContract()}catch(err){showError(err.message)}},400);}
 if(t.name==='source'&&$('#sns-field'))$('#sns-field').classList.toggle('hidden',t.value!=='SNS');
 if(t.name==='add_calendar'||t.name==='add_task'){const isCalendar=t.name==='add_calendar';const panel=$(isCalendar?'#calendar-fields':'#task-fields');panel.classList.toggle('hidden',!t.checked);for(const input of panel.querySelectorAll('input'))input.disabled=!t.checked;if(t.checked){const f=t.form;const otherDate=f.elements[isCalendar?'task_date':'schedule_date'],ownDate=f.elements[isCalendar?'schedule_date':'task_date'],otherContent=f.elements[isCalendar?'task_content':'schedule_content'],ownContent=f.elements[isCalendar?'schedule_content':'task_content'];if(!ownContent.value){ownContent.value=otherContent.value;ownDate.value=otherDate.value;}}}
 if(t.name==='test_drive'&&$('#test-model'))$('#test-model').classList.toggle('hidden',!t.checked);
 if(t.id==='model-filter'){modelFilter=t.value;render(true)}
 if(t.id==='source-filter'){sourceFilter=t.value;render(true)}
 if(t.closest('form')&&!t.closest('dialog'))dirtyPage=true;
});
function normalizeCustomerRoute(){
 if(/^#management(?:[/?]|$)/.test(location.hash))history.replaceState(history.state,'','#customers');
}
normalizeCustomerRoute();
window.addEventListener('hashchange',()=>{normalizeCustomerRoute();mobileMenuOpen=false;search='';statusFilter='전체';modelFilter='';sourceFilter='';purchaseTimeFilter='전체';contactDueFilter='전체';dirtyPage=false;render(true);window.scrollTo(0,0);if(route().page==='settings')loadGoogle()});
window.addEventListener('beforeunload',e=>{if(dirtyPage){e.preventDefault();e.returnValue=''}});
window.addEventListener('crmchange',()=>{if(document.activeElement?.id==='search'){if(!composingSearch)updateSearchResults();}else render();});
try{await S.init();render();void loadGoogle();setInterval(()=>{if(!document.hidden)void loadGoogle();},3000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)void loadGoogle();});void prepareOffline();}catch(e){$('#app').innerHTML=`<div class="boot"><h1>기기 저장소를 열 수 없습니다.</h1><p>${esc(e.message)}</p><p>일반 브라우저 창에서 다시 열고 저장공간을 확인하세요.</p></div>`}

$('#modal').addEventListener('cancel',e=>{e.preventDefault();close();});



// 휴대폰 연결 (CRM 링크 앱)
const commLabel={call:{in:'수신 통화',out:'발신 통화',missed:'부재중',rejected:'거절'},sms:{in:'받은 문자',out:'보낸 문자'},mms:{in:'받은 MMS',out:'보낸 MMS'}};
const duration=s=>s==null?'':s<60?`${s}초`:`${Math.floor(s/60)}분 ${s%60}초`;
const koreaTime=v=>{try{return new Date(v).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}catch{return String(v||'')}};
let summaryState=null,summaryTimer=null;
async function loadMobile(){
 if(route().page==='calls')loadCalls();
 try{const r=await fetch('/api/mobile/status');if(!r.ok)throw new Error();mobileState=await r.json();mobileError='';}
 catch{mobileError='휴대폰 연결 상태를 불러오지 못했습니다.';}
 try{const r=await fetch('/api/summary/status');if(r.ok)summaryState=await r.json();}catch{}
 const onPage=route().page==='settings'&&settingTab==='휴대폰 연결';
 if(onPage)render(true);
 clearTimeout(summaryTimer);
 const c=summaryState?.counts||{};
 if(onPage&&summaryState&&(summaryState.model==='downloading'||summaryState.model==='verifying'||summaryState.busy||c.queued||c.transcribing||c.summarizing))summaryTimer=setTimeout(loadMobile,5000);
}
function summarySettings(){
 const s=summaryState;if(!s)return '';
 const c=s.counts||{},waiting=(c.queued||0)+(c.transcribing||0)+(c.transcribed||0)+(c.summarizing||0);
 const model=s.model==='ready'?'준비됨':s.model==='downloading'?`받는 중 ${s.progress}%`:s.model==='verifying'?'확인 중':'첫 녹음이 오면 자동으로 받습니다(약 570MB)';
 const key=s.has_key?`<p>Claude API 키: <b>저장됨</b> <small class="muted">${esc(s.hint)}</small> ${btn('키 지우기','mobile-summary-key-delete','','danger text-button')}</p>`:`<form class="summary-key" onsubmit="return false"><label>Claude API 키<input id="summary-key" type="password" autocomplete="off" placeholder="sk-ant-…" maxlength="300"></label>${btn('저장','mobile-summary-key-save','','primary')}</form><p class="small muted">키는 이 맥에만 저장되고(데이터 폴더 밖, 백업에 포함되지 않음) 화면에 다시 보이지 않습니다.</p>`;
 const days=[7,30,90].map(d=>btn(`${d}일`,'mobile-summary-days',String(d),s.days===d?'primary':'text-button')).join('');
 return `<h3>통화 요약</h3><p class="small muted">고객·가족·지인, 상담 가능성 높은 번호와의 통화 녹음만 폰에서 받아요. 녹음은 이 맥 안에서 글자로 바꾼 뒤 바로 지우고, 이름과 번호를 가린 글만 Claude에 보내 3~5줄로 요약해요. 요약은 고객 타임라인과 통화·문자 기록에 붙어요. 친구·가족 등 사적인 통화는 폰 밖으로 나가지 않아요.</p>
${key}
<dl class="detail-fields"><div><dt>통화 요약</dt><dd>${s.enabled?'켜짐':'꺼짐'} ${btn(s.enabled?'끄기':'켜기','mobile-summary-toggle','','text-button')}</dd></div><div><dt>음성 변환 모델</dt><dd>${esc(model)}</dd></div><div><dt>요약 대상 기간</dt><dd><span class="actions">${days}</span></dd></div><div><dt>진행</dt><dd>완료 ${c.done||0}건${waiting?` · 처리 중 ${waiting}건`:''}${c.failed?` · 실패 ${c.failed}건 ${btn('다시 시도','mobile-summary-retry','','text-button')}`:''}${c.no_speech?` · 음성 없음 ${c.no_speech}건`:''}</dd></div></dl>
${s.error?`<p class="error">${esc(s.error)}</p>`:''}${s.stt_ready?'':'<p class="error">이 CRM에는 음성 변환 프로그램이 없습니다. 최신 버전으로 설치하세요.</p>'}`;
}
function mobileSettings(){
 if(mobileError)return `<h2>휴대폰 연결</h2><p class="error">${esc(mobileError)}</p>`;
 if(!mobileState)return '<h2>휴대폰 연결</h2><p class="muted">불러오는 중…</p>';
 const m=mobileState,addr=(m.addresses||[]).map(a=>`${a}:${m.port}`);
 const code=mobileCode?`<div class="notice"><p>폰의 CRM 링크 앱에서 아래 내용을 입력하세요. 10분 동안 유효합니다.</p><dl class="detail-fields"><div><dt>연결 코드</dt><dd><b class="pair-code">${esc(mobileCode.code)}</b></dd></div><div><dt>맥 주소</dt><dd>${esc(addr.join(', ')||'와이파이 연결을 확인하세요')}</dd></div><div><dt>보안 확인값</dt><dd>${esc(String(mobileCode.fingerprint||'').slice(0,8).toUpperCase())}</dd></div></dl></div>`:'';
 const devices=(m.devices||[]).map(d=>`<tr><td>${esc(d.name)}</td><td>${date(d.created_at)}</td><td>${d.last_seen?esc(koreaTime(d.last_seen)):'—'}</td><td>${btn('연결 해제','mobile-revoke',d.id,'danger text-button')}</td></tr>`);
 const allUnknown=m.unknown||[],likelyCount=allUnknown.filter(u=>u.likely?.length).length,shown=[...allUnknown.filter(u=>u.likely?.length),...allUnknown.filter(u=>!u.likely?.length).slice(0,mobileShowAll?100000:50)];
 const suggestions=(m.suggestions||[]).map((s,i)=>`<tr><td><b>${esc(s.contact_name)}</b><br><small class="muted">${formatPhone(s.phone)}</small></td><td>${s.records?s.records+'건':'기록 없음'}</td><td class="actions">${s.candidates.map((c,j)=>btn(`${esc(c.customer_name)} 고객${c.relation?' · '+esc(c.relation):''}${c.person?' '+esc(c.person):''}로 연결`,'mobile-hint-link',i+':'+j,'primary')).join('')}${btn('아님','mobile-hint-dismiss',s.phone,'text-button')}</td></tr>`);
 const unknown=shown.map(u=>`<tr class="${u.likely?.length?'likely-consult':''}"><td>${formatPhone(u.phone)}${u.likely?.length?`<br><span class="badge 상담가능">상담 가능성 높음</span> <small class="muted">${esc(u.likely.join(' · '))}</small>`:''}${u.summary?`<div class="comm-summary"><small><b>통화 요약${u.summary.interest?' · '+esc(u.summary.interest):''}</b></small>${esc(u.summary.summary).split('\n').map(l=>`<p>${l}</p>`).join('')}</div>`:''}</td><td>${esc(koreaTime(u.last))}</td><td>${u.n}건 · ${esc(String(u.channels||'').replace('call','통화').replace('sms','문자').replace('mms','MMS'))}</td><td class="actions">${btn('고객 등록','mobile-unknown-register',u.phone,'text-button')}${btn('무시','mobile-unknown-dismiss',u.phone,'text-button')}${btn('계속 제외','mobile-unknown-exclude',u.phone,'text-button')}</td></tr>`);
 return `<h2>휴대폰 연결</h2><p>폰의 <b>CRM 링크</b> 앱이 같은 와이파이에서 고객과의 통화·문자 기록을 이 CRM에 올립니다. 고객 번호와의 기록만 저장하고, 다른 번호는 번호와 시간만 7일(상담 가능성 높은 번호는 60일) 보관합니다.</p>
<dl class="detail-fields"><div><dt>폰 연결</dt><dd>${m.running?'켜짐':'꺼짐'}</dd></div><div><dt>맥 주소</dt><dd>${esc(addr.join(', ')||'—')}</dd></div></dl>
<div class="actions">${btn(m.devices?.length?'새 폰 연결 코드 받기':'연결 코드 받기','mobile-pair','','primary')}${m.running?btn('폰 연결 끄기','mobile-disable','','text-button'):btn('폰 연결 켜기','mobile-enable','','text-button')}</div>${code}
<p class="small muted">처음 켤 때 macOS가 '들어오는 연결 허용' 창을 띄우면 '허용'을 누르세요.</p>
<h3>연결된 폰</h3>${table(['기기','연결일','마지막 동기화',''],devices)}
${summarySettings()}
<h3>고객 가족·지인 추천 ${suggestions.length?`<span class="badge">${suggestions.length}</span>`:''}</h3><p class="small muted">폰 연락처 이름에 고객 이름이 들어간 번호입니다(예: 김민지고객남편(김희건)). 맞으면 연결을 누르세요. 그 번호의 통화·문자가 그 고객 기록에 쌓입니다.</p>${suggestions.length?table(['폰 연락처','기록','연결할 고객'],suggestions):'<p class="muted">추천할 번호가 없습니다.</p>'}
<h3>미등록 번호함</h3><p class="small muted">폰 연락처에 저장되지 않은 번호만 모았습니다(친구·가족 등 저장된 번호는 기록하지 않습니다). 이 중 1분 넘게 통화했거나, 두 번 이상 통화했거나, 문자를 주고받은 번호는 '상담 가능성 높음'으로 맨 위에 두고 60일 보관합니다. 나머지는 7일 뒤 지워집니다. '고객 등록' 후에는 그동안의 기록이 고객에게 옮겨집니다.</p><p><b>상담 가능성 높음 ${likelyCount}개</b> · 전체 ${allUnknown.length}개</p>${table(['번호','마지막 연락','내역',''],unknown)}${allUnknown.length>shown.length?btn(`나머지 ${allUnknown.length-shown.length}개 더 보기`,'mobile-unknown-more','','text-button'):''}`;
}
async function mobileAction(name,id){
 const api=S.api;
 if(name==='mobile-pair'){mobileCode=await api('/api/mobile/pairing');await loadMobile();setTimeout(()=>{mobileCode=null;if(settingTab==='휴대폰 연결')render(true)},600000);return}
 if(name==='mobile-enable'||name==='mobile-disable'){await api('/api/mobile/enable',{enabled:name==='mobile-enable'});mobileCode=null;return loadMobile()}
 if(name==='mobile-revoke')return confirm('폰 연결 해제','이 폰은 더 이상 기록을 올릴 수 없고, 다음 동기화 때 폰의 고객 정보 사본이 지워집니다.',async()=>{await api('/api/mobile/revoke',{device_id:id});await loadMobile()},'연결 해제');
 if(name==='mobile-unknown-dismiss'||name==='mobile-unknown-exclude'){await api('/api/mobile/unknown/dismiss',{phone:id,exclude:name==='mobile-unknown-exclude'});toast(name==='mobile-unknown-exclude'?'이 번호는 앞으로 기록하지 않습니다.':'목록에서 지웠습니다.');return loadMobile()}
 if(name==='mobile-unknown-more'){mobileShowAll=true;return render(true)}
 if(name==='mobile-summary-key-save'){const v=$('#summary-key')?.value||'';if(!v.trim())return toast('키를 붙여넣으세요.');await api('/api/summary/key',{key:v.trim()});toast('키를 저장했습니다. 다음 동기화부터 통화 요약을 시작합니다.');return loadMobile()}
 if(name==='mobile-summary-key-delete')return confirm('API 키 지우기','키를 지우면 통화 요약이 멈춥니다. 이미 만든 요약은 그대로 남습니다.',async()=>{await api('/api/summary/key/delete',{});await loadMobile()},'지우기');
 if(name==='mobile-summary-toggle'){await api('/api/summary/settings',{enabled:!summaryState?.enabled});return loadMobile()}
 if(name==='mobile-summary-days'){await api('/api/summary/settings',{days:Number(id)});toast(`최근 ${id}일 통화까지 요약합니다.`);return loadMobile()}
 if(name==='mobile-summary-retry'){await api('/api/summary/retry',{});return loadMobile()}
 if(name==='mobile-hint-dismiss'){await api('/api/mobile/suggestion/dismiss',{phone:id});toast('추천에서 뺐습니다.');return loadMobile()}
 if(name==='mobile-hint-link'){const [i,j]=id.split(':').map(Number),s=mobileState.suggestions[i],c=s.candidates[j];const r=await api('/api/mobile/suggestion/link',{phone:s.phone,customer_id:c.customer_id,name:c.person||`${c.customer_name} 고객 ${c.relation}`.trim(),relation:c.relation});await S.sync?.();toast(`${c.customer_name} 고객에게 연결했습니다.${r.moved?` 기록 ${r.moved}건을 옮겼습니다.`:''}`);return loadMobile()}
 if(name==='mobile-unknown-register'){customerForm();const f=$('#modal-form');if(f?.elements.phone)f.elements.phone.value=formatPhone(id);return}
}
var callsState=null,callsAt=0,callsLoading=false,callsTab='상담 가능 번호',pruneDay='2026-10-01';
async function loadCalls(){
 callsLoading=true;
 try{const r=await fetch('/api/summary/list');if(r.ok){callsState=await r.json();callsAt=Date.now()}}catch{}
 callsLoading=false;
 if(route().page==='calls')render(true);
}
function dirLabel(d){return d==='in'?'받은 전화':d==='out'?'건 전화':''}
function callTime(v){try{return new Date(v).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}catch{return String(v||'')}}
function callDur(s){return s==null?'':s<60?`${s}초`:`${Math.floor(s/60)}분 ${s%60}초`}
function summaryItem(s,extra=''){
 const head=`<small><b>${esc(callTime(s.at))} ${dirLabel(s.direction)}${s.duration?' · '+callDur(s.duration):''}</b>${extra}${s.interest?` · 관심 ${esc(s.interest)}`:''}</small>`;
 if(s.status==='done')return `<div class="comm-summary">${head}${String(s.summary||'').split('\n').map(l=>`<p>${esc(l)}</p>`).join('')}${s.next_action?`<p class="comm-next">→ ${esc(s.next_action)}</p>`:''}</div>`;
 const label=s.status==='failed'?`요약 실패${s.error?' ('+esc(s.error)+')':''}`:s.status==='no_speech'?'음성이 거의 없는 통화':'요약 만드는 중…';
 return `<div class="comm-summary muted">${head}<p>${label}</p></div>`;
}
function callsView(){
 if(!callsLoading&&(!callsState||Date.now()-callsAt>30000))setTimeout(loadCalls,0);
 const tabs=['상담 가능 번호','고객 통화 요약'].map(t=>btn(t,'calls-tab',t,callsTab===t?'active':'')).join('');
 if(!callsState)return heading('통화 요약','폰에서 받은 통화 녹음을 요약합니다.')+`<div class="settings-nav">${tabs}</div><section class="card"><p class="muted">불러오는 중…</p></section>`;
 const st=callsState.status||{},c=st.counts||{},waiting=(c.queued||0)+(c.transcribing||0)+(c.transcribed||0)+(c.summarizing||0);
 const info=`<p class="small muted">요약 완료 ${c.done||0}건${waiting?` · 처리 중 ${waiting}건`:''}${st.has_key?'':' · Claude API 키가 없어 요약이 멈춰 있습니다(설정 → 휴대폰 연결)'}${st.error?' · '+esc(st.error):''}</p>`;
 let body;
 if(callsTab==='상담 가능 번호'){
  const rows=(callsState.likely||[]).map(u=>`<section class="card likely-card"><div class="card-head"><div><h3>${formatPhone(u.phone)} <span class="badge 상담가능">상담 가능성 높음</span></h3><p class="small muted">${esc(u.likely.join(' · '))} · 마지막 연락 ${esc(callTime(u.last))} · ${u.n}건</p></div><div class="actions">${btn('고객 등록','mobile-unknown-register',u.phone,'primary')}${btn('무시','mobile-unknown-dismiss',u.phone,'text-button')}${btn('계속 제외','mobile-unknown-exclude',u.phone,'text-button')}</div></div>${u.summaries.length?u.summaries.map(s=>summaryItem(s)).join(''):'<p class="small muted">요약한 통화가 없습니다(최근 1개월, 20초 넘는 통화만 요약합니다).</p>'}</section>`).join('');
  body=`<section class="card"><p>폰 연락처에 없는 번호 중 1분 넘게 통화했거나, 두 번 이상 통화했거나, 문자를 주고받은 번호입니다. 최근 1개월 통화만 요약합니다. 고객이면 '고객 등록'을 누르세요. 기록과 요약이 그 고객에게 옮겨집니다.</p>
<div class="actions prune-row"><label>정리 기준일<input type="date" id="prune-day" value="${esc(pruneDay)}"></label>${btn('이 날짜 이전 기록 삭제','calls-prune','','danger text-button')}</div></section>${rows||'<section class="card"><p class="muted">상담 가능성 높은 번호가 없습니다.</p></section>'}`;
 }else{
  const rows=(callsState.customers||[]).map(s=>summaryItem(s,` · <a href="#customers/${esc(s.customer_id)}">${esc(s.name)} 고객</a>`)).join('');
  body=`<section class="card">${rows||'<p class="muted">아직 요약한 고객 통화가 없습니다.</p>'}</section>`;
 }
 return heading('통화 요약','통화 녹음은 맥 안에서 글자로 바꾼 뒤 지우고, 이름·번호를 가린 내용만 요약합니다.',btn('새로고침','calls-refresh','','text-button'))+`<div class="settings-nav">${tabs}</div>${info}${body}`;
}
function commSummary(x){
 if(x.summary_status==='done'&&x.summary)return `<div class="comm-summary"><small><b>통화 요약</b></small>${String(x.summary).split('\n').map(l=>`<p>${esc(l)}</p>`).join('')}${x.next_action?`<p class="comm-next">→ ${esc(x.next_action)}</p>`:''}</div>`;
 if(['queued','transcribing','transcribed','summarizing'].includes(x.summary_status))return '<div class="comm-summary muted"><small>통화 요약 만드는 중…</small></div>';
 return '';
}
function paintComms(){
 const page=$('.customer-profile-page');if(!page)return;
 const {page:p,id}=route(),cid=p==='customers'?id:rec(id)?.customer_id;if(!cid)return;
 const owner=customer(cid);
 let rel=page.querySelector('.related-panel');
 if(!rel){rel=document.createElement('section');rel.className='card related-panel';page.appendChild(rel);}
 rel.innerHTML=relatedPanel(owner);
 let box=page.querySelector('.comm-panel');
 if(!box){box=document.createElement('section');box.className='card comm-panel';box.setAttribute('aria-label','통화·문자 기록');page.appendChild(box);}
 const who=otherNumbers(owner);
 const draw=()=>{const items=commCache[cid];box.innerHTML=`<h2>통화·문자</h2>${!items?'<p class="muted">불러오는 중…</p>':!items.length?'<p class="muted">폰에서 올라온 통화·문자 기록이 없습니다. 설정 → 휴대폰 연결에서 폰을 연결하세요.</p>':`<ul class="comm-list">${items.map(x=>`<li class="comm-${esc(x.channel)} comm-${esc(x.direction)}"><span class="comm-when">${esc(koreaTime(x.at))}</span> <b>${esc(commLabel[x.channel]?.[x.direction]||x.channel)}</b>${who[x.phone]?` · <span class="comm-who">${esc(who[x.phone])}</span>`:''}${x.channel==='call'&&x.duration?` · ${duration(x.duration)}`:''}${x.body?`<p class="comm-body">${esc(x.body)}</p>`:''}${commSummary(x)}</li>`).join('')}</ul>`}`;};
 draw();
 if(box.dataset.loading===cid)return;box.dataset.loading=cid;
 fetch('/api/mobile/communications?customer_id='+encodeURIComponent(cid)).then(r=>r.ok?r.json():{items:[]}).then(j=>{commCache[cid]=j.items||[];if(box.isConnected)draw();}).catch(()=>{commCache[cid]=commCache[cid]||[];if(box.isConnected)draw();});
}

const PARTY_ROLES=['공동명의','실운전자','보험계약자'];
function partiesCard(t){
 const list=t.parties||[];
 const rows=list.map(x=>`<div class="party-row"><b>${esc(x.name)}</b>${x.roles.map(r=>badge(r)).join('')}<span>${x.phone?formatPhone(x.phone):'연락처 없음'}</span>${x.birth_date?`<span class="muted">생일 ${date(x.birth_date)}</span>`:''}${x.memo?`<span class="muted">${esc(x.memo)}</span>`:''}</div>`).join('');
 return `<section class="card parties-card"><div class="card-head"><h2>관계인 <small class="muted">공동명의 · 실운전자 · 보험계약자</small></h2>${btn(list.length?'수정':'+ 추가','parties-edit',t.id,'text-button')}</div>${rows||'<p class="muted">계약자 외에 공동명의자나 실제 운전하는 분이 있으면 추가하세요. 출고 후 관리 문자는 실운전자에게 보냅니다.</p>'}</section>`;
}
function partiesForm(id){
 const t=rec(id);if(!t)return;
 const list=[...(t.parties||[])];while(list.length<Math.min(10,(t.parties||[]).length+2))list.push({id:'',name:'',phone:'',roles:[],birth_date:'',memo:''});
 const row=(x,i)=>`<fieldset class="party-edit"><legend>관계인 ${i+1}</legend><input type="hidden" name="p${i}_id" value="${esc(x.id)}"><div class="form-grid">${field('이름','p'+i+'_name',x.name,'text','maxlength="80"')}${field('연락처','p'+i+'_phone',x.phone?formatPhone(x.phone):'','tel','maxlength="20"')}${field('생년월일','p'+i+'_birth_date',x.birth_date,'date')}${field('메모','p'+i+'_memo',x.memo,'text','maxlength="200" placeholder="예: 배우자, 아들"')}</div><div class="actions">${PARTY_ROLES.map(r=>`<label class="check"><input type="checkbox" name="p${i}_role" value="${r}" ${x.roles.includes(r)?'checked':''}>${r}</label>`).join('')}</div></fieldset>`;
 const related=customer(t.customer_id)?.related||[];
 const picker=related.length?`<label>가족·지인에서 불러오기<select data-party-pick><option value="">선택하면 빈 칸에 채워집니다</option>${related.map((r,i)=>`<option value="${i}">${esc([r.relation,r.name].filter(Boolean).join(' '))} · ${formatPhone(r.phone)}</option>`).join('')}</select></label>`:'';
 modal('관계인 (공동명의 · 실운전자 · 보험계약자)',`${picker}<p class="small muted">이름을 비우면 그 칸은 저장되지 않습니다. 실운전자는 출고 후 관리 문자를, 관계인 모두 생일 문자를 받게 됩니다.</p>${list.map(row).join('')}`,async f=>{
  const fd=new FormData(f),parties=[];
  list.forEach((_,i)=>{const name=String(fd.get('p'+i+'_name')||'').trim();if(!name)return;const roles=fd.getAll('p'+i+'_role');if(!roles.length)throw new Error(name+'님의 역할을 하나 이상 선택하세요.');parties.push({id:String(fd.get('p'+i+'_id')||'')||S.id(),name,phone:String(fd.get('p'+i+'_phone')||''),birth_date:String(fd.get('p'+i+'_birth_date')||''),memo:String(fd.get('p'+i+'_memo')||'').trim(),roles});});
  await S.submit('contract.update',{id,parties},rec(id).version);close();render(true);toast('관계인을 저장했습니다.');
 });
 $('#modal-form [data-party-pick]')?.addEventListener('change',e=>{const r=related[Number(e.target.value)];if(!r)return;const f=$('#modal-form'),i=list.findIndex((_,k)=>!f.elements['p'+k+'_name'].value.trim());if(i<0){toast('빈 칸이 없습니다. 저장 후 다시 열어 주세요.');return}f.elements['p'+i+'_name'].value=r.name;f.elements['p'+i+'_phone'].value=formatPhone(r.phone);f.elements['p'+i+'_memo'].value=r.relation||'';e.target.value='';});
}

function otherNumbers(c){
 const out={};if(!c)return out;
 for(const r of c.related||[])out[r.phone]=[r.relation,r.name].filter(Boolean).join(' ');
 for(const t of all('contract'))if(t.customer_id===c.id&&!t.deleted_at)for(const x of t.parties||[])if(x.phone&&!out[x.phone])out[x.phone]=x.roles.join('·')+' '+x.name;
 return out;
}
function relatedPanel(c){
 if(!c)return '';
 const list=c.related||[];
 return `<div class="card-head"><h2>가족·지인 <small class="muted">이 번호들의 통화·문자도 이 고객 기록에 쌓입니다</small></h2>${btn('+ 추가','related-add',c.id,'text-button')}</div>${list.length?list.map(r=>`<div class="party-row"><b>${esc(r.name)}</b>${r.relation?badge(r.relation):''}<span>${formatPhone(r.phone)}</span>${btn('삭제','related-remove',c.id+':'+r.id,'text-button danger')}</div>`).join(''):'<p class="muted">등록된 가족·지인이 없습니다. 설정 → 휴대폰 연결의 추천에서 연결하거나 직접 추가하세요.</p>'}`;
}
async function relatedAction(name,id){
 if(name==='related-add'){const c=customer(id);return modal('가족·지인 추가',`<div class="form-grid">${field('이름 *','name','','text','required maxlength="80"')}${field('연락처 *','phone','','tel','required maxlength="20"')}${field('관계','relation','','text','maxlength="40" placeholder="예: 남편, 아들, 회사 동료"')}</div>`,async f=>{const d=formData(f);await S.submit('customer.update',{id,related:[...(c.related||[]),{id:S.id(),name:d.name.trim(),phone:d.phone,relation:d.relation.trim()}]},c.version);close();render(true);toast('가족·지인을 추가했습니다.');});}
 if(name==='related-remove'){const [cid,rid]=id.split(':'),c=customer(cid),r=(c.related||[]).find(x=>x.id===rid);if(!r)return;return confirm('가족·지인 삭제',`${esc(r.name)} 님을 목록에서 뺍니다. 이미 쌓인 통화·문자 기록은 남습니다.`,async()=>{await S.submit('customer.update',{id:cid,related:(c.related||[]).filter(x=>x.id!==rid)},c.version);render(true);},'삭제');}
}
