"""Atomic, idempotent domain operations and append-only sync change feed.
Each device submits durable operation IDs. Stale edits remain queued for review.
"""
import json, re, uuid
from contextvars import ContextVar
OP_TIME=ContextVar("operation_time",default=None)
from datetime import datetime, timedelta, timezone
from .database import connect, settings

KINDS={'customer','case','consultation','contract','activity','schedule','aftercare'}
STATES=['상담중','가망고객','잠재고객']
FIELDS={'hot_customer','customer_grade','registration_date','name','phone','email','birth_date','gender','region','address','source','sns','memo','insurance'}
VEHICLE={'model','trim','color','price','vin','plate','expected_delivery'}
CONTRACT_CHECK_DEFAULTS=[('document','계약서 작성'),('deposit','계약금 확인'),('allocation','차량 배정'),('finance','금융 승인'),('balance','잔금 확인'),('insurance','보험 가입'),('registration','차량 등록'),('delivery','출고 완료')]
PARTY_ROLES=('공동명의','실운전자','보험계약자')
def contract_parties(items):
    """People on a contract besides the customer: co-owners, the actual driver, the insurance holder."""
    if not isinstance(items,list) or len(items)>10:raise DomainError('관계인은 최대 10명까지 등록할 수 있습니다.')
    out=[]
    for x in items:
        if not isinstance(x,dict):raise DomainError('관계인 정보를 확인하세요.')
        name=str(x.get('name','')).strip();num=phone(x.get('phone',''))
        roles=x.get('roles',[])
        if not name or len(name)>80 or len(num)>20:raise DomainError('관계인 이름과 연락처를 확인하세요.')
        if not isinstance(roles,list) or not roles or any(r not in PARTY_ROLES for r in roles):raise DomainError('관계인 역할을 선택하세요.')
        pid=str(x.get('id') or uid())
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,100}',pid):raise DomainError('관계인 정보를 확인하세요.')
        birth=str(x.get('birth_date','') or '');date_value(birth)
        memo=str(x.get('memo','') or '').strip()
        if len(memo)>200:raise DomainError('관계인 메모는 200자 이하로 입력하세요.')
        out.append({'id':pid,'name':name,'phone':num,'roles':[r for r in PARTY_ROLES if r in roles],'birth_date':birth,'memo':memo})
    return out
def customer_related(items):
    """Family and acquaintances of a customer (e.g. 남편 김희건), so their calls count as the customer's."""
    if not isinstance(items,list) or len(items)>30:raise DomainError('가족·지인은 최대 30명까지 등록할 수 있습니다.')
    out=[];seen=set()
    for x in items:
        if not isinstance(x,dict):raise DomainError('가족·지인 정보를 확인하세요.')
        name=str(x.get('name','')).strip();num=phone(x.get('phone',''));relation=str(x.get('relation','')).strip()
        if not name or len(name)>80 or not 9<=len(num)<=20 or len(relation)>40:raise DomainError('가족·지인 이름과 연락처를 확인하세요.')
        if num in seen:continue
        seen.add(num)
        pid=str(x.get('id') or uid())
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,100}',pid):raise DomainError('가족·지인 정보를 확인하세요.')
        out.append({'id':pid,'name':name,'phone':num,'relation':relation})
    return out
def contract_checks(r):
    if 'contract_check_items' in r:return [dict(x) for x in r['contract_check_items']]
    old=r.get('checklist',{});mapping={'차량 배정':'차량배정','보험 가입':'보험가입여부'}
    items=[{'id':key,'label':label,'completed_date':old.get(mapping.get(label,label),'')} for key,label in CONTRACT_CHECK_DEFAULTS]
    known={label for _,label in CONTRACT_CHECK_DEFAULTS}|set(mapping.values())
    for key,label in [('legacy_approval','품의서 작성'),('legacy_payment','인도금 입금')]:
        if label in old and label not in known:items.append({'id':key,'label':label,'completed_date':old[label]})
    return items

def contract_check_config(r,items):
    if not isinstance(items,list) or len(items)>40:raise DomainError('체크 항목은 최대 40개까지 설정할 수 있습니다.')
    if any(not isinstance(x,dict) or not isinstance(x.get('id'),str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}',x['id']) or not isinstance(x.get('label'),str) or not x['label'].strip() or len(x['label'])>200 for x in items):raise DomainError('체크 항목명을 확인하세요.')
    if len({x['id'] for x in items})!=len(items):raise DomainError('체크 항목이 중복되었습니다.')
    old={x['id']:x for x in contract_checks(r)};archive=list(r.get('archived_contract_checks',[]))
    if any(x['id'] not in old and any(a['id']==x['id'] for a in archive) for x in items):raise DomainError('삭제한 항목과 동일한 ID를 재사용할 수 없습니다.')
    ids={x['id'] for x in items}
    archive.extend({**x,'archived_at':now()} for key,x in old.items() if key not in ids)
    r['archived_contract_checks']=archive
    r['contract_check_items']=[{'id':x['id'],'label':x['label'].strip(),'completed_date':old.get(x['id'],{}).get('completed_date','')} for x in items]

def now(): return datetime.now(timezone.utc).isoformat()
def parse_timestamp(value):
    # Browsers emit UTC as Z; Python before 3.11 requires an explicit offset.
    if isinstance(value,str) and value.endswith("Z"):value=value[:-1]+"+00:00"
    return datetime.fromisoformat(value)
def today():
    instant=parse_timestamp(OP_TIME.get()) if OP_TIME.get() else datetime.now(timezone.utc)
    return instant.astimezone(timezone(timedelta(hours=9))).date().isoformat()
def uid(): return str(uuid.uuid4())
def phone(s): return re.sub(r'\D','',str(s or ''))
class DomainError(Exception):
    def __init__(self,message,status=400,current=None): self.message=message;self.status=status;self.current=current

def get(db,id,kind=None):
    row=db.execute('SELECT data FROM records WHERE id=?',(id,)).fetchone()
    if not row: raise DomainError('연결된 데이터를 찾을 수 없습니다.',404)
    r=json.loads(row[0])
    if kind and r['kind']!=kind: raise DomainError('잘못된 데이터 종류입니다.')
    return r

def check(r,version):
    if version!=r['version']: raise DomainError('다른 기기에서 변경되었습니다. 서버 내용을 확인한 후 다시 저장하세요.',409,r)

def save(db,r,new=False):
    r=dict(r);r['updated_at']=now();r['version']=1 if new else r['version']+1
    if new:r['created_at']=OP_TIME.get() or r['updated_at']
    raw=json.dumps(r,ensure_ascii=False)
    db.execute('INSERT INTO records VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at,version=excluded.version,deleted_at=excluded.deleted_at',
      (r['id'],r['kind'],r.get('customer_id'),r.get('case_id'),raw,r['created_at'],r['updated_at'],r['version'],r.get('deleted_at')))
    db.execute('INSERT INTO changes(record_id,data) VALUES (?,?)',(r['id'],raw))
    return r

def create(db,kind,**data):
    id=data.pop('id',None) or uid()
    try: uuid.UUID(id)
    except (ValueError,TypeError,AttributeError): raise DomainError('잘못된 데이터 ID입니다.')
    if db.execute('SELECT 1 FROM records WHERE id=?',(id,)).fetchone(): raise DomainError('이미 사용된 데이터 ID입니다.',409)
    return save(db,dict(id=id,kind=kind,**data),True)

def activity(db,cid,text,date=None,case_id=None,**extra):
    return create(db,'activity',customer_id=cid,case_id=case_id,date=date or today(),content=text,**extra)

def schedule_timeline(db,s,previous=None):
    if not s.get('customer_id'):return
    entries=[json.loads(x[0]) for x in db.execute("SELECT data FROM records WHERE kind='activity' AND customer_id=?",(s['customer_id'],))]
    matches=[x for x in entries if x.get('schedule_id')==s['id']]
    if not matches:
        old=previous or s;prefix='Google Calendar' if old.get('target')=='calendar' else 'Google Tasks'
        legacy=[x for x in entries if not x.get('schedule_id') and x.get('case_id')==s.get('case_id') and x.get('date')==old.get('date') and x.get('content')==prefix+' · '+old.get('content','')]
        if len(legacy)==1:matches=legacy
    label='할 일' if s.get('target') in ['tasks','local'] else '일정'
    status='삭제' if s.get('deleted_at') or s.get('google_deleted') else '완료' if s.get('completed') or s.get('google_completion')=='completed' else '예정' if previous else '등록'
    text=label+' '+status+' · '+(s.get('time')+' · ' if s.get('time') else '')+(s.get('title') or s.get('google_title') or s.get('content',''))
    values=dict(schedule_id=s['id'],schedule_status=status,date=s['date'],content=text)
    if matches:
        for item in matches:item.update(values);save(db,item)
    else:activity(db,s['customer_id'],text,s['date'],s.get('case_id'),schedule_id=s['id'],schedule_status=status)

def customer_active(db,cid):
    r=get(db,cid,'customer')
    if r.get('deleted_at'):raise DomainError('휴지통의 고객입니다. 먼저 복구하세요.')
    return r

def case_active(db,id):
    c=get(db,id,'case');customer_active(db,c['customer_id'])
    if c.get('interest_removed_at'):raise DomainError('목록에서 제외한 관심차종입니다. 복원 후 이용해 주세요.')
    return c

def require_text(d,k):
    val=str(d.get(k,'')).strip()
    if not val: raise DomainError('필수 항목을 입력하세요: '+k)
    if len(val)>20000:raise DomainError('입력 내용이 너무 깁니다.')
    return val

def date_value(s,required=False):
    if not s:
        if required:raise DomainError('날짜를 입력하세요.')
        return ''
    try:datetime.strptime(s,'%Y-%m-%d')
    except (ValueError,TypeError):raise DomainError('올바른 날짜를 입력하세요.')
    return s

WORK_TYPES=['동대문전시장근무','월계전시장근무','휴가','기타']
def registration_date(value):
    value=date_value(value,True)
    if value>today():raise DomainError('고객등록일은 미래 날짜를 선택할 수 없습니다.')
    return value

def work_conflict(db,date,exclude=None):
    return any(r.get('work_type') and r.get('date')==date and r['id']!=exclude and not r.get('deleted_at') and not r.get('google_deleted') for r in (json.loads(x[0]) for x in db.execute("SELECT data FROM records WHERE kind='schedule'")))

def work_values(d):
    kind=d.get('work_type')
    if kind not in WORK_TYPES:raise DomainError('업무일정 종류를 확인하세요.')
    return kind,require_text(d,'content') if kind=='기타' else kind

def reserve_phone(db,p,cid):
    if not re.fullmatch(r'01\d{8,9}',p):raise DomainError('올바른 휴대폰 번호를 입력하세요.')
    row=db.execute('SELECT customer_id FROM phones WHERE phone=?',(p,)).fetchone()
    if row and row[0]!=cid:raise DomainError('동일한 휴대폰의 고객이 있습니다. 휴지통도 확인하세요.',409)
    db.execute('DELETE FROM phones WHERE customer_id=?',(cid,))
    db.execute('INSERT INTO phones VALUES (?,?)',(p,cid))

def schedule(db,d,cid,case_id=None):
    if case_id and get(db,case_id,'case')['customer_id']!=cid:raise DomainError('고객과 구매 건이 일치하지 않습니다.')
    kind=d.get('target','calendar')
    if kind not in ['calendar','tasks']:raise DomainError('일정 종류를 확인하세요.')
    date=date_value(d.get('date'),True);content=require_text(d,'content');time=d.get('time','')
    if time and not re.fullmatch(r'([01]\d|2[0-3]):[0-5]\d',time):raise DomainError('시간 형식을 확인하세요.')
    s=create(db,'schedule',id=d.get('id'),customer_id=cid,case_id=case_id,date=date,time=time,content=content,target=kind,google_status='pending',**({'work_type':d['work_type']} if d.get('work_type') else {}),**({k:d[k] for k in ['consultation_id','contract_id','contract_note_id'] if d.get(k)}))
    db.execute('INSERT INTO google_jobs(id,data) VALUES (?,?)',(s['id'],json.dumps(s,ensure_ascii=False)))
    if cid:schedule_timeline(db,s)
    return s

DELIVERY_CARE=[(3,'출고 감사 및 첫 만족도 확인'),(7,'차량 사용법 및 충전 관련 불편사항 확인'),(30,'1개월 만족도 확인'),(90,'3개월 차량 사용 후기 확인'),(180,'6개월 정기 고객관리'),(365,'출고 1주년 감사 연락')]
def delivery_care(db,t):
    c=get(db,t['customer_id'],'customer')
    for n,(offset,content) in enumerate(DELIVERY_CARE,1):
        sid=str(uuid.uuid5(uuid.UUID(t['id']),'delivery-care:'+str(n)))
        row=db.execute('SELECT data FROM records WHERE id=?',(sid,)).fetchone()
        old=json.loads(row[0]) if row else None
        if old and (old.get('deleted_at') or old.get('google_deleted') or old.get('completed') or old.get('google_completion')=='completed'):continue
        day=(datetime.strptime(t['delivery_date'],'%Y-%m-%d')+timedelta(days=offset)).date().isoformat()
        notes='\n'.join(['고객명: '+c['name'],'차종: '+' '.join(filter(None,[t.get('model',''),t.get('trim','')])),'출고일: '+t['delivery_date'],'관리차수: '+str(n)+'차','관리내용: '+content,'전화번호: '+c.get('phone','')])
        values={} if old and old.get('delivery_date')==t['delivery_date'] else dict(google_notes=notes,delivery_date=t['delivery_date'])
        if not old:values.update(date=day,title='🚗 '+c['name']+' '+str(n)+'차관리',content=content)
        elif old.get('delivery_date')!=t['delivery_date']:values['date']=day
        if old and all(old.get(k)==v for k,v in values.items()):continue
        if old:
            previous=dict(old);old.update(values,google_status='pending');r=save(db,old)
        else:
            previous=None;r=create(db,'schedule',id=sid,customer_id=t['customer_id'],case_id=t['case_id'],contract_id=t['id'],target='tasks',time='',completed=False,delivery_task=True,delivery_auto=True,care_number=n,google_status='pending',**values)
        db.execute("INSERT INTO google_jobs(id,data,status) VALUES (?,?,'pending') ON CONFLICT(id) DO UPDATE SET data=excluded.data,status='pending',error=NULL",(sid,json.dumps(r,ensure_ascii=False)))
        schedule_timeline(db,r,previous)

CONTRACT_DATES={'contract_date':'계약일','expected_transport':'탁송예정일','expected_allocation':'차량배정 예정일','expected_payment':'대금입금 예정일','expected_registration':'등록예정일','expected_delivery':'출고예정일','cancel_date':'해약일'}
SHARED_CONTRACT_DATES={'contract_date','expected_delivery'}
def ensure_contract_color(db,customer_id):
    import secrets
    c=get(db,customer_id,'customer')
    if c.get('contract_calendar_color'):return c['contract_calendar_color']
    used={json.loads(x[0]).get('contract_calendar_color') for x in db.execute("SELECT data FROM records WHERE kind='customer'")}
    palette=['#2563eb','#059669','#d97706','#9333ea','#db2777','#0891b2','#dc2626','#4f46e5','#65a30d','#c2410c','#0f766e','#a21caf']
    free=[x for x in palette if x not in used]
    color=secrets.choice(free or palette)
    c['contract_calendar_color']=color;save(db,c);return color

def contract_calendar(db,t):
    ensure_contract_color(db,t['customer_id'])
    rows=[json.loads(x[0]) for x in db.execute("SELECT data FROM records WHERE kind='schedule'")]
    for key,label in CONTRACT_DATES.items():
        matches=[r for r in rows if r.get('contract_id')==t['id'] and r.get('contract_milestone')==key and r.get('target')=='calendar']
        sid=str(uuid.uuid5(uuid.NAMESPACE_URL,'byd-contract-date:'+t['id']+':'+key))
        old=next((r for r in matches if r['id']==sid),None) or next(iter(matches),None)
        day=t.get(key,'') if key in SHARED_CONTRACT_DATES and t['status']!='cancelled' and not t.get('deleted_at') else ''
        name=get(db,t['customer_id'],'customer')['name']
        content=name+' · '+t.get('model','')+' · '+('계약' if key=='contract_date' else '출고예정')
        calendar_title=('📝 ' if key=='contract_date' else '🚗 ')+name+' · '+t.get('model','')+(' 계약' if key=='contract_date' else ' 출고예정')
        for existing in matches:
            if existing is not old or not day:
                if not existing.get('deleted_at'):
                    r=dict(existing);r['deleted_at']=now();r['google_status']='pending';r=save(db,r)
                    db.execute("INSERT INTO google_jobs(id,data,status) VALUES (?,?,'pending') ON CONFLICT(id) DO UPDATE SET data=excluded.data,status='pending',error=NULL",(r['id'],json.dumps(r,ensure_ascii=False)))
                    schedule_timeline(db,r,existing)
        if not day:continue
        if old and not old.get('deleted_at') and old.get('date')==day and old.get('content')==content and old.get('calendar_title')==calendar_title:continue
        if old:
            r=dict(old)
            if r.get('deleted_at'):
                r.pop('remote_id',None);r['google_event_key']=str(uuid.uuid4())
            r.pop('deleted_at',None);r.update(date=day,content=content,calendar_title=calendar_title,google_status='pending');r.pop('google_error',None);r=save(db,r)
        else:
            r=create(db,'schedule',id=sid,customer_id=t['customer_id'],case_id=t['case_id'],contract_id=t['id'],contract_milestone=key,calendar_title=calendar_title,date=day,time='',content=content,target='calendar',google_status='pending')
        db.execute("INSERT INTO google_jobs(id,data,status) VALUES (?,?,'pending') ON CONFLICT(id) DO UPDATE SET data=excluded.data,status='pending',error=NULL",(r['id'],json.dumps(r,ensure_ascii=False)))
        schedule_timeline(db,r,old)

def reconcile_contract_calendar():
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        for row in db.execute("SELECT data FROM records WHERE kind='contract'").fetchall():contract_calendar(db,json.loads(row[0]))
        db.execute("INSERT OR REPLACE INTO settings VALUES ('contract_calendar_version','2')")

def validate_consultation_intake(intake):
    if intake is not None:
        text_keys={'model','color','interior_color','compare','timing','owned','purpose','driver','charge','priority','channel','purchase','drive','estimate','stage','progress','reason','payment_detail','send_text','send_at','follow_text','follow_at'}
        if not isinstance(intake,dict) or set(intake)-text_keys-{'payment','stages','online_sources','purchase_types','charge_options','send_done','follow_done'}:raise DomainError('상담 입력 항목을 확인하세요.')
        if any(not isinstance(intake.get(k,''),str) or len(intake.get(k,''))>4000 for k in text_keys):raise DomainError('상담 입력은 항목당 4,000자까지 가능합니다.')
        if any(len(intake.get(k,''))>100 for k in ('color','interior_color')):raise DomainError('상담 색상 입력을 확인하세요.')
        if 'charge_options' in intake:
            options=intake['charge_options']
            if not isinstance(options,list) or any(x not in ('집','회사','없음','기타') for x in options):
                raise DomainError('충전환경 선택을 확인하세요.')
            if len(options)!=len(set(options)) or ('없음' in options and len(options)>1):
                raise DomainError('없음은 다른 충전환경과 함께 선택할 수 없습니다.')
            if intake.get('charge','') and '기타' not in options:
                raise DomainError('직접 입력한 충전환경은 기타를 선택해 주세요.')
        stages=intake.get('stages',[])
        if not isinstance(stages,list) or len(stages)>5 or any(x not in ('첫 상담','시승','견적','구매 결정','계약') for x in stages):raise DomainError('완료 단계를 확인하세요.')
        sources=intake.get('online_sources',[])
        if not isinstance(sources,list) or len(sources)>3 or any(x not in ('홈페이지','블로그','광고') for x in sources) or (sources and intake.get('channel')!='온라인'):raise DomainError('온라인 세부 경로를 확인하세요.')
        types=intake.get('purchase_types',[])
        if not isinstance(types,list) or len(types)>4 or any(x not in ('첫차','추가','교체','미정') for x in types):raise DomainError('구매 유형을 확인하세요.')
        if len(intake.get('payment_detail',''))>240:raise DomainError('결제 상세 메모는 240자까지 입력할 수 있습니다.')
        pay=intake.get('payment',[])
        if not isinstance(pay,list) or len(pay)>5 or any(x not in ('일시불','할부','리스·렌트','삼성카드 할부','삼성카드 일시불') for x in pay):raise DomainError('결제 방식을 확인하세요.')
        if any(type(intake.get(k,False)) is not bool for k in ('send_done','follow_done')):raise DomainError('완료 여부를 확인하세요.')

CONSULTATION_PROGRESS_STATUS={
    '진행 중':'상담중',
    '고객 답변 대기':'상담중',
    '보류':'가망고객',
    '종료':'잠재고객',
}

def apply_consultation_progress_status(db,case,note):
    if not case or case.get('deleted_at') or case.get('interest_removed_at') or case['status'] not in STATES:
        return
    if case.get('other_dealer_purchase_date') or case.get('competitor_purchase_date'):
        return
    intake=note.get('intake')
    target=CONSULTATION_PROGRESS_STATUS.get(intake.get('progress','')) if isinstance(intake,dict) else None
    if not target or target==case['status']:
        return
    others=(json.loads(row[0]) for row in db.execute("SELECT data FROM records WHERE kind='consultation' AND case_id=?",(case['id'],)))
    newest=max((item for item in others if not item.get('deleted_at')),key=lambda item:(item.get('date') or '',item.get('created_at') or '',item.get('number') or 0),default=None)
    if not newest or newest['id']!=note['id']:
        return
    prior=case['status']
    case['status']=target
    save(db,case)
    activity(db,case['customer_id'],f'진행상태 반영 · {prior} → {target}',note['date'],case['id'])

def apply_consultation_colors(db,case,note):
    intake=note.get('intake') or {}
    colors={k:intake[k] for k in ('color','interior_color') if k in intake}
    if not colors or case.get('deleted_at') or case.get('interest_removed_at') or case['status'] not in STATES:
        return
    vehicle=' / '.join(x for x in (case.get('model'),case.get('trim')) if x)
    if not vehicle or intake.get('model')!=vehicle:
        return
    notes=(json.loads(row[0]) for row in db.execute("SELECT data FROM records WHERE kind='consultation' AND case_id=?",(case['id'],)))
    latest=max((n for n in notes if not n.get('deleted_at')),key=lambda n:(n.get('date') or '',n.get('created_at') or '',n.get('number') or 0),default=None)
    if latest and latest['id']==note['id'] and any(case.get(k,'')!=v for k,v in colors.items()):
        case.update(colors)
        save(db,case)

def create_consultation_entry(db,d):
    c=case_active(db,d['case_id'])
    contract_id=d.get('contract_id')
    if contract_id:
        linked=get(db,contract_id,'contract')
        if linked['case_id']!=c['id'] or linked['status']!='delivered':raise DomainError('출고 건과 상담 연결을 확인하세요.')
    if c['status'] not in STATES and not contract_id:raise DomainError('상담 중인 구매 건에만 상담을 추가할 수 있습니다.')
    date=date_value(d.get('date'),True);content=require_text(d,'content')
    number=db.execute("SELECT COUNT(*) FROM records WHERE kind='consultation' AND case_id=?",(c['id'],)).fetchone()[0]+1
    if d.get('test_drive') and not d.get('test_model'):raise DomainError('시승차종을 선택하세요.')
    checks=d.get('consultation_checks',[])
    if not isinstance(checks,list) or len(checks)>4 or any(not isinstance(x,dict) or not isinstance(x.get('text'),str) or not x['text'].strip() or len(x['text'])>200 or not isinstance(x.get('done'),bool) for x in checks):raise DomainError('상담 체크리스트는 내용과 완료 여부를 입력한 4개 항목까지 저장할 수 있습니다.')
    intake=d.get('intake')
    validate_consultation_intake(intake)
    result=create(db,'consultation',id=d.get('id'),customer_id=c['customer_id'],case_id=c['id'],date=date,number=number,content=content,followup_content=str(d.get('followup_content',''))[:20000],followup_date=date_value(d.get('followup_date')),followup_time=d.get('followup_time',''),test_drive=bool(d.get('test_drive')),test_model=d.get('test_model',''),quote=bool(d.get('quote')),consultation_checks=checks,**({'intake':intake} if intake is not None else {}),**({'contract_id':contract_id} if contract_id else {}))
    if intake and intake.get('timing'):
        c['purchase_timing']=intake['timing'][:100]
        save(db,c)
    activity(db,c['customer_id'],f'{number}차 상담',date,c['id'],consultation_id=result['id'])
    apply_consultation_colors(db,c,result)
    apply_consultation_progress_status(db,c,result)
    if d.get('test_drive'):activity(db,c['customer_id'],'시승완료 · '+d['test_model'],date,c['id'])
    if d.get('quote'):activity(db,c['customer_id'],'견적완료',date,c['id'])
    if d.get('schedule'):schedule(db,{**d['schedule'],'consultation_id':result['id']},c['customer_id'],c['id'])
    schedules=d.get('schedules',[])
    if not isinstance(schedules,list) or len(schedules)>2 or any(not isinstance(x,dict) for x in schedules) or len({x.get('target') for x in schedules})!=len(schedules):raise DomainError('예약 입력을 확인하세요.')
    for item in schedules:schedule(db,{**item,'consultation_id':result['id']},c['customer_id'],c['id'])
    return result

def apply(op):
    value=op.get("created_at") if isinstance(op,dict) else None
    if value:
        try:
            instant=parse_timestamp(value)
            if instant.tzinfo is None or instant>datetime.now(timezone.utc)+timedelta(days=1):raise ValueError()
        except (ValueError,TypeError):raise DomainError("기기의 날짜와 시간을 확인하세요.")
    token=OP_TIME.set(value)
    try:return _apply(op)
    finally:OP_TIME.reset(token)

def _apply(op):
    if not isinstance(op,dict) or not re.fullmatch(r'[a-zA-Z0-9_-]{8,100}',str(op.get('id',''))):raise DomainError('잘못된 작업 ID입니다.')
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        old=db.execute('SELECT result FROM operations WHERE id=?',(op['id'],)).fetchone()
        if old:return json.loads(old[0])
        d=op.get('data',{});action=op.get('action');result={}
        if not isinstance(d,dict):raise DomainError('잘못된 입력 형식입니다.')
        for key in ['model','trim','model2','trim2']:
            if key in d and (not isinstance(d[key],str) or len(d[key])>100):raise DomainError('관심차종을 확인하세요.')
        if 'memo' in d and (not isinstance(d['memo'],str) or len(d['memo'])>5000):raise DomainError('메모는 5,000자 이하로 입력하세요.')
        if 'purchase_timing' in d and (not isinstance(d['purchase_timing'],str) or len(d['purchase_timing'])>100):raise DomainError('구매예정시기를 확인하세요.')
        if 'purchase_method' in d and d['purchase_method'] not in ['', '현금','할부','리스','렌트','카드','카드/현금']:raise DomainError('구매방법을 확인하세요.')
        if action=='customer.create':
            d['registration_date']=registration_date(d.get('registration_date',today()))
            name=require_text(d,'name');cid=d.get('id') or uid();p=phone(d.get('phone'))
            if db.execute('SELECT 1 FROM phones WHERE phone=?',(p,)).fetchone():raise DomainError('동일한 휴대폰의 고객이 있습니다. 휴지통도 확인하세요.',409)
            result=create(db,'customer',**{k:d.get(k,'') for k in FIELDS},id=cid,system_created_at=now())
            reserve_phone(db,p,cid)
            result['customer_grade']=d.get('customer_grade') or '일반'
            if result['customer_grade']!='일반':raise DomainError('고객등급은 출고완료 고객만 선택할 수 있습니다.')
            result['name']=name;result['phone']=p;result=save(db,result)
            ensure_contract_color(db,cid);result=get(db,cid,'customer')
            c=create(db,'case',id=d.get('case_id'),customer_id=cid,model=d.get('model',''),trim=d.get('trim',''),model2=d.get('model2',''),trim2=d.get('trim2',''),color=d.get('color',''),interior_color=d.get('interior_color',''),purchase_method=d.get('purchase_method',''),purchase_date=date_value(d.get('purchase_date')),purchase_timing=d.get('purchase_timing',''),status='상담중')
            activity(db,cid,'고객등록',case_id=c['id'])
            first=d.get('initial_consultation')
            if first is not None:
                if not isinstance(first,dict):raise DomainError('첫 상담 내용을 확인하세요.')
                create_consultation_entry(db,{**first,'case_id':c['id']})
        elif action=='customer.update':
            r=customer_active(db,d['id']);check(r,op.get('version'))
            if 'registration_date' in d:d['registration_date']=registration_date(d['registration_date'])
            if 'hot_customer' in d and type(d['hot_customer']) is not bool:raise DomainError('번개 지정 값을 확인하세요.')
            if 'customer_grade' in d and d['customer_grade'] not in ['일반','우수','VIP']:raise DomainError('고객등급을 확인하세요.')
            if 'customer_grade' in d and not any(json.loads(row[0]).get('status')=='delivered' for row in db.execute("SELECT data FROM records WHERE kind='contract' AND customer_id=?",(r['id'],))):raise DomainError('고객등급은 출고완료 고객만 선택할 수 있습니다.')
            if 'related' in d:r['related']=customer_related(d['related'])
            r.update({k:d[k] for k in FIELDS if k in d});r['name']=require_text(r,'name');r['phone']=phone(r['phone']);reserve_phone(db,r['phone'],r['id']);result=save(db,r)
        elif action=='case.create':
            cid=d['customer_id'];customer_active(db,cid)
            result=create(db,'case',id=d.get('id'),customer_id=cid,model=d.get('model',''),trim=d.get('trim',''),model2=d.get('model2',''),trim2=d.get('trim2',''),color=d.get('color',''),interior_color=d.get('interior_color',''),purchase_method=d.get('purchase_method',''),purchase_date=date_value(d.get('purchase_date')),purchase_timing=d.get('purchase_timing',''),status='상담중')
            activity(db,cid,'추가 구매 상담 · '+result['model'],case_id=result['id'])
        elif action in ('case.remove_interest','case.restore_interest'):
            r=get(db,d['id'],'case');customer_active(db,r['customer_id']);check(r,op.get('version'))
            if action=='case.remove_interest' and not r.get('interest_removed_at'):
                if r['status'] not in STATES or db.execute("SELECT 1 FROM records WHERE kind='contract' AND case_id=?",(r['id'],)).fetchone():
                    raise DomainError('계약 또는 출고 이력이 있는 관심차종은 삭제할 수 없습니다.')
                cases=[json.loads(row[0]) for row in db.execute("SELECT data FROM records WHERE kind='case' AND customer_id=?",(r['customer_id'],))]
                if sum(not x.get('deleted_at') and not x.get('interest_removed_at') for x in cases)<=1:
                    raise DomainError('고객에게 관심차종을 한 건 이상 남겨 주세요.')
                r['interest_removed_at']=now()
                result=save(db,r)
            elif action=='case.restore_interest' and r.get('interest_removed_at'):
                r['interest_removed_at']=''
                result=save(db,r)
            else:result=r
        elif action=='case.other_dealer_purchase':
            r=case_active(db,d['id'])
            if r.get('other_dealer_purchase_date'):
                result=r
            else:
                check(r,op.get('version'))
                if r['status'] not in STATES:raise DomainError('상담 중인 구매 건만 등록할 수 있습니다.')
                day=today()
                r.update(status='잠재고객',other_dealer_purchase_date=day);result=save(db,r)
                activity(db,r['customer_id'],'타딜러 구매 · 잠재고객 전환',day,r['id'])
        elif action=='case.competitor_purchase':
            r=case_active(db,d['id']);check(r,op.get('version'))
            if r['status'] not in STATES:raise DomainError('상담 중인 구매 건만 등록할 수 있습니다.')
            if r.get('competitor_purchase_date'):raise DomainError('이미 타사차량 구매로 등록된 구매 건입니다.')
            day=today()
            r.update(status='잠재고객',competitor_purchase_date=day);result=save(db,r)
            activity(db,r['customer_id'],'타사차량 구매 · 잠재고객 전환',day,r['id'])
        elif action=='case.update':
            r=case_active(db,d['id']);check(r,op.get('version'))
            if r['status'] not in STATES:raise DomainError('계약·출고 상태는 업무 단계에서 변경됩니다.')
            if d.get('status',r['status']) not in STATES:raise DomainError('상담 단계에서 선택할 수 없는 상태입니다.')
            if 'special_note' in d and (not isinstance(d['special_note'],str) or len(d['special_note'])>1000):raise DomainError('특이사항은 1,000자까지 입력할 수 있습니다.')
            prev=r['status'];
            if 'model2' in d and d['model2']!=r.get('model2') and 'trim2' not in d:r['trim2']=''
            if 'model' in d and d['model']!=r.get('model') and 'trim' not in d:r['trim']=''
            r.update({k:d[k] for k in ['model','trim','model2','trim2','color','interior_color','purchase_method','purchase_date','purchase_timing','special_note','status'] if k in d});date_value(r.get('purchase_date'))
            result=save(db,r)
            if r['status']!=prev:activity(db,r['customer_id'],prev+' → '+r['status'],case_id=r['id'])
        elif action=='consultation.create':
            result=create_consultation_entry(db,d)
        elif action=='consultation.update':
            r=get(db,d['id'],'consultation');customer_active(db,r['customer_id']);check(r,op.get('version'))
            if r.get('deleted_at'):raise DomainError('삭제된 상담내용입니다.')
            previous_intake=r.get('intake') or {}
            previous_progress=previous_intake.get('progress','')
            r['date']=date_value(d.get('date'),True);r['content']=require_text(d,'content')
            if 'intake' in d:
                if not isinstance(d['intake'],dict):raise DomainError('상담 입력 항목을 확인하세요.')
                validate_consultation_intake(d['intake'])
                if type(d.get('test_drive')) is not bool or type(d.get('quote')) is not bool:raise DomainError('시승 및 견적 여부를 확인하세요.')
                model=d.get('test_model','')
                if not isinstance(model,str) or len(model)>100 or (d['test_drive'] and not model.strip()):raise DomainError('시승차종을 확인하세요.')
                r.update(intake=d['intake'],test_drive=d['test_drive'],test_model=model,quote=d['quote'])
            result=save(db,r)
            if 'intake' in d and any(d['intake'].get(k)!=previous_intake.get(k) for k in ('color','interior_color')):apply_consultation_colors(db,get(db,r['case_id'],'case'),result)
            if 'intake' in d and previous_progress!=d['intake'].get('progress',''):apply_consultation_progress_status(db,get(db,r['case_id'],'case'),result)
            for row in db.execute("SELECT data FROM records WHERE kind='activity' AND customer_id=?",(r['customer_id'],)).fetchall():
                item=json.loads(row[0])
                if item.get('consultation_id')==r['id'] and item.get('date')!=r['date']:item['date']=r['date'];save(db,item)
        elif action=='consultation.delete':
            r=get(db,d['id'],'consultation');customer_active(db,r['customer_id']);check(r,op.get('version'))
            r['deleted_at']=now();result=save(db,r)
        elif action=='customer.checklist.custom':
            r=customer_active(db,d['id']);check(r,op.get('version'));items=d.get('items')
            if not isinstance(items,list) or len(items)>8 or any(not isinstance(x,dict) or not isinstance(x.get('text'),str) or len(x['text'])>200 or type(x.get('done')) is not bool or (x['done'] and not x['text'].strip()) for x in items):raise DomainError('체크항목은 내용과 완료 여부를 입력해 주세요. 최대 8개, 항목당 200자입니다.')
            old=r.get('custom_consultation_checks',[])
            r['custom_consultation_checks']=[{'text':x['text'].strip(),'done':x['done'],'date':(old[i].get('date') if i<len(old) and old[i].get('done') else today()) if x['done'] else ''} for i,x in enumerate(items)]
            result=save(db,r)
        elif action=='customer.checklist':
            r=customer_active(db,d['id']);check(r,op.get('version'))
            keys=['vehicle','options','price','promotion','subsidy','finance','test_drive','quote']
            if d.get('key') not in keys+['reset'] or (d.get('key')!='reset' and type(d.get('done')) is not bool):raise DomainError('체크 항목을 확인하세요.')
            c=case_active(db,d['case_id'])
            if c['customer_id']!=r['id']:raise DomainError('고객과 상담이 일치하지 않습니다.')
            items=dict(r.get('consultation_checklist',{}))
            for key in ['test_drive','quote']:
                if key not in items:
                    notes=[json.loads(x[0]) for x in db.execute("SELECT data FROM records WHERE kind='consultation' AND customer_id=?",(r['id'],))]
                    legacy=next((n for n in sorted(notes,key=lambda n:n.get('date',''),reverse=True) if n.get(key) and not n.get('deleted_at')),None)
                    if legacy:items[key]={'done':True,'date':legacy['date'],'case_id':legacy['case_id'],'model':legacy.get('test_model',''),'legacy':True}
            changed=keys if d['key']=='reset' else [d['key']]
            for key in changed:
                done=False if d['key']=='reset' else d['done']
                old=items.get(key,{})
                if old.get('done',False)==done and key in items:continue
                items[key]={'done':done,'date':today() if done else '', 'updated_at':now(),'case_id':c['id'],'model':c.get('model','')}
                activity(db,r['id'],('완료 · ' if done else '완료 해제 · ')+key,case_id=c['id'])
            r['consultation_checklist']=items;result=save(db,r)
        elif action=='file.delete':
            row=db.execute('SELECT * FROM files WHERE id=?',(d['id'],)).fetchone()
            owner=get(db,row['owner_id'] if row else d.get('owner_id'))
            if owner['kind'] not in ['case','consultation','aftercare','contract']:raise DomainError('첨부파일의 연결 데이터를 확인하세요.')
            customer_active(db,owner['customer_id'])
            ids=settings(db).get('deleted_file_ids',[])
            if d['id'] not in ids:ids.append(d['id'])
            db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',('deleted_file_ids',json.dumps(ids)))
            result={'id':d['id'],'deleted':True}
        elif action=='consultation.check.complete':
            r=get(db,d['id'],'consultation');customer_active(db,r['customer_id']);check(r,op.get('version'))
            items=r.get('consultation_checks',[]);index=d.get('index')
            if type(index) is not int or not 0<=index<len(items):raise DomainError('체크항목을 확인하세요.')
            if not items[index].get('done'):
                items[index]['done']=True;items[index]['completed_at']=now();result=save(db,r)
            else:result=r
        elif action=='activity.bulk':
            raise DomainError('일괄활동등록 기능이 종료되었습니다.')
        elif action=='contract.create':
            c=case_active(db,d['case_id']);check(c,op.get('version'))
            if c['status'] not in STATES:raise DomainError('이미 계약 또는 출고 처리된 구매 건입니다.')
            prior=db.execute("SELECT COUNT(*) FROM records WHERE kind='contract' AND case_id=?",(c['id'],)).fetchone()[0]
            result=create(db,'contract',id=d.get('id'),customer_id=c['customer_id'],case_id=c['id'],contract_date=today(),status='active',model=c['model'],trim=c.get('trim',''),color=c.get('color',''),purchase_method=c.get('purchase_method',''),price='',vin='',plate='',expected_delivery='',checklist={},ownership='보유중')
            contract_calendar(db,result)
            c['status']='계약';save(db,c);activity(db,c['customer_id'],'재계약' if prior else '계약',case_id=c['id'],contract_id=result['id'])
        elif action=='contract.update':
            r=get(db,d['id'],'contract');customer_active(db,r['customer_id']);check(r,op.get('version'))
            if r['status'] not in ['active','delivered']:raise DomainError('유효한 계약만 수정할 수 있습니다.')
            if 'model' in d and d['model']!=r.get('model') and 'trim' not in d:r['trim']=''
            r.update({k:d[k] for k in VEHICLE if k in d});date_value(r.get('expected_delivery'))
            if r.get('price') not in ['',None]:
                try:
                    if float(r['price'])<0:raise ValueError()
                except (ValueError,TypeError):raise DomainError('차량가격을 확인하세요.')
            extra={'contract_date','expected_transport','expected_allocation','expected_payment','expected_registration','discount','purchase_method','registrant_type','registrant_name','registrant_phone','registrant_email','registrant_address','business_number','corporation_number','contract_memo'}
            if 'memo_add' in d or 'memo_edit' in d:
                oldmemo=r.get('contract_memo',get(db,r['customer_id'],'customer').get('memo',''))
                entries=[dict(x) for x in r.get('contract_memos',([{'id':'legacy','date':'','content':oldmemo}] if oldmemo else []))]
                value=d.get('memo_add',d.get('memo_edit'))
                if not isinstance(value,dict) or not isinstance(value.get('id'),str) or not value['id'] or len(value['id'])>100:raise DomainError('메모 항목을 확인하세요.')
                text=require_text(value,'content')
                if len(text)>1000:raise DomainError('메모는 항목당 1,000자 이하로 입력하세요.')
                if 'memo_add' in d:
                    if len(entries)>=200 or any(x['id']==value['id'] for x in entries):raise DomainError('메모 항목을 확인하세요.')
                    entries.append({'id':value['id'],'date':today(),'content':text,'created_at':now()})
                else:
                    item=next((x for x in entries if x['id']==value['id']),None)
                    if not item:raise DomainError('메모를 찾을 수 없습니다.')
                    item.update(content=text,updated_at=now())
                r['contract_memos']=entries;r['contract_memo']='\n\n'.join(x['content'] for x in entries)
            if 'parties' in d:r['parties']=contract_parties(d['parties'])
            r.update({k:d[k] for k in extra if k in d})
            date_value(r.get('contract_date'),True);date_value(r.get('expected_transport'));date_value(r.get('expected_allocation'));date_value(r.get('expected_payment'));date_value(r.get('expected_registration'))
            r['vin']=str(r.get('vin','')).upper()
            if 'vin' in d and not re.fullmatch(r'[A-Z0-9]{0,17}',r['vin']):raise DomainError('차대번호는 영문·숫자 최대 17자리로 입력하세요.')
            if r.get('registrant_type','개인') not in ['개인','개인사업자','법인']:raise DomainError('등록자 구분을 확인하세요.')
            for key in extra-{'contract_date','expected_transport','expected_allocation','expected_payment','expected_registration','discount'}:
                if not isinstance(r.get(key,''),str) or len(r.get(key,''))>((200000 if r.get('contract_memos') else 1000) if key=='contract_memo' else 500):raise DomainError('입력 길이를 확인하세요.')
            if 'price' in d or 'discount' in d:
                from decimal import Decimal,InvalidOperation
                try:
                    price=Decimal(str(r.get('price') or 0));discount=Decimal(str(r.get('discount') or 0))
                    if not price.is_finite() or not discount.is_finite() or price<0 or discount<0:raise InvalidOperation()
                    r['net_price']=str(price-discount) if r.get('price') not in ['',None] else ''
                except (InvalidOperation,ValueError):raise DomainError('차량가격과 할인금액을 확인하세요.')
            if 'contract_check_items' in d:contract_check_config(r,d['contract_check_items'])
            if 'checklist' in d:
                allowed={'품의서 작성','보험가입여부','인도금 입금','차량배정'}
                if set(d['checklist'])-allowed:raise DomainError('잘못된 체크리스트입니다.')
                r['checklist']={k:r.get('checklist',{}).get(k) or today() for k,v in d['checklist'].items() if v}
            result=save(db,r);contract_calendar(db,result)
        elif action in ['contract.progress','contract.check.toggle','contract.check.reset']:
            r=get(db,d['id'],'contract');customer_active(db,r['customer_id']);check(r,op.get('version'))
            if r['status']!='active':raise DomainError('진행 중인 계약만 변경할 수 있습니다.')
            if action=='contract.progress':
                key=d.get('key')
                if key not in ['allocation','payment','registration'] or not isinstance(d.get('done'),bool):raise DomainError('진행상태를 확인하세요.')
                progress=dict(r.get('contract_progress',{}))
                previous=progress.get(key, r.get('checklist',{}).get('차량배정','') if key=='allocation' else '')
                progress[key]=(previous or today()) if d['done'] else ''
                r['contract_progress']=progress
            else:
                items=contract_checks(r)
                if action=='contract.check.toggle':
                    target=next((x for x in items if x['id']==d.get('item_id')),None)
                    if target is None or not isinstance(d.get('done'),bool):raise DomainError('체크 항목을 확인하세요.')
                    target['completed_date']=(target.get('completed_date') or today()) if d['done'] else ''
                else:
                    for item in items:item['completed_date']=''
                r['contract_check_items']=items
            result=save(db,r)
        elif action=='contract.calendar.sync':
            result=get(db,d['id'],'contract');customer_active(db,result['customer_id']);check(result,op.get('version'));contract_calendar(db,result)
        elif action=='contract.note.create':
            t=get(db,d['contract_id'],'contract');customer_active(db,t['customer_id'])
            if t['status']!='active':raise DomainError('진행 중인 계약에만 내용을 등록할 수 있습니다.')
            result=create(db,'activity',id=d.get('id'),customer_id=t['customer_id'],case_id=t['case_id'],contract_id=t['id'],contract_note=True,date=date_value(d.get('date'),True),content=require_text(d,'content'))
            items=d.get('schedules',[])
            if not isinstance(items,list) or len(items)>2 or any(not isinstance(x,dict) for x in items) or len({x.get('target') for x in items})!=len(items):raise DomainError('예약 입력을 확인하세요.')
            for item in items:schedule(db,{**item,'contract_id':t['id'],'contract_note_id':result['id']},t['customer_id'],t['case_id'])
        elif action in ['contract.note.update','contract.note.delete']:
            r=get(db,d['id'],'activity');customer_active(db,r['customer_id']);check(r,op.get('version'))
            if not r.get('contract_note') or r.get('deleted_at'):raise DomainError('시스템 계약이력은 수정하거나 삭제할 수 없습니다.')
            if action.endswith('delete'):r['deleted_at']=now()
            else:r.update(date=date_value(d.get('date'),True),content=require_text(d,'content'))
            result=save(db,r)
        elif action=='contract.deliver':
            r=get(db,d['id'],'contract');customer_active(db,r['customer_id']);check(r,op.get('version'))
            if r['status']!='active':raise DomainError('진행 중인 계약이 아닙니다.')
            r.update(status='delivered',delivery_date=date_value(d.get('delivery_date') or r.get('expected_delivery') or today(),True),ownership='보유중');result=save(db,r)
            delivery_care(db,result)
            c=get(db,r['case_id'],'case');c['status']='출고';save(db,c);activity(db,r['customer_id'],'출고완료 · '+r['model'],case_id=c['id'],contract_id=r['id'])
        elif action in ['delivery.update','delivery.revert']:
            r=get(db,d['id'],'contract');customer_active(db,r['customer_id']);check(r,op.get('version'))
            if r['status']!='delivered':raise DomainError('출고 완료된 계약만 수정할 수 있습니다.')
            if action=='delivery.update':
                before={k:r.get(k,'') for k in ['delivery_date','delivery_note']}
                if 'delivery_date' in d:r['delivery_date']=date_value(d['delivery_date'],True)
                if 'delivery_note' in d:
                    if not isinstance(d['delivery_note'],str) or len(d['delivery_note'])>1000:raise DomainError('비고는 1,000자 이하로 입력하세요.')
                    r['delivery_note']=d['delivery_note']
                r.setdefault('delivery_history',[]).append({'date':today(),'action':'정정','before':before})
                result=save(db,r);delivery_care(db,result);activity(db,r['customer_id'],'출고정보 정정',case_id=r['case_id'],contract_id=r['id'])
            else:
                if r.get('ownership')=='판매':raise DomainError('판매 처리된 차량은 출고완료를 해제할 수 없습니다.')
                r.setdefault('delivery_history',[]).append({'date':today(),'action':'출고완료 해제','delivery_date':r.get('delivery_date','')})
                r.update(status='active',delivery_date='');result=save(db,r)
                c=get(db,r['case_id'],'case');c['status']='계약';save(db,c);activity(db,r['customer_id'],'출고완료 해제',case_id=c['id'],contract_id=r['id'])
        elif action=='contract.cancel':
            r=get(db,d['id'],'contract');customer_active(db,r['customer_id']);check(r,op.get('version'))
            if r['status']!='active':raise DomainError('진행 중인 계약만 해약할 수 있습니다.')
            r.update(status='cancelled',cancel_date=date_value(d.get('cancel_date'),True),cancel_reason=require_text(d,'cancel_reason'));result=save(db,r);contract_calendar(db,result)
            c=get(db,r['case_id'],'case');c['status']='잠재고객';save(db,c)
            activity(db,r['customer_id'],'계약 → 해약 · '+r['cancel_reason'],r['cancel_date'],c['id'],contract_id=r['id']);activity(db,r['customer_id'],'잠재고객 전환',case_id=c['id'])
        elif action=='vehicle.sell':
            r=get(db,d['id'],'contract');customer_active(db,r['customer_id']);check(r,op.get('version'))
            if r['status']!='delivered' or r['ownership']=='판매':raise DomainError('보유 중인 출고 차량만 판매 처리할 수 있습니다.')
            if d.get('sale_method') not in ['개인판매','중고차업체','대차·트레이드인','기타']:raise DomainError('판매방식을 선택하세요.')
            r.update(ownership='판매',sale_date=date_value(d.get('sale_date'),True),sale_method=d['sale_method'],sale_content=require_text(d,'sale_content'));result=save(db,r)
            activity(db,r['customer_id'],'차량 판매 · '+r['model'],r['sale_date'],r['case_id'])
        elif action=='delivery.task.save':
            t=get(db,d['contract_id'],'contract');customer_active(db,t['customer_id'])
            if t['status']!='delivered':raise DomainError('출고 완료된 차량의 업무만 등록할 수 있습니다.')
            day=date_value(d.get('date'),True);title=require_text(d,'title');content=d.get('content','');time=d.get('time','')
            if not isinstance(content,str) or len(content)>20000 or len(title)>200:raise DomainError('업무 내용을 확인하세요.')
            if not isinstance(time,str) or (time and not re.fullmatch(r'([01]\d|2[0-3]):[0-5]\d',time)):raise DomainError('업무시간을 확인하세요.')
            if type(d.get('completed',False)) is not bool:raise DomainError('진행상태를 확인하세요.')
            old=db.execute('SELECT data FROM records WHERE id=?',(d['id'],)).fetchone()
            values=dict(date=day,time=time,title=title,content=content,completed=d.get('completed',False),google_status='local')
            if old:
                r=json.loads(old[0]);previous=dict(r);check(r,op.get('version'))
                if r['kind']!='schedule' or r.get('contract_id')!=t['id'] or r.get('target')!='local' or r.get('deleted_at'):raise DomainError('업무 연결을 확인하세요.')
                r.update(values);result=save(db,r)
            else:result=create(db,'schedule',id=d['id'],customer_id=t['customer_id'],case_id=t['case_id'],contract_id=t['id'],target='local',delivery_task=True,**values)
            schedule_timeline(db,result,previous if old else None)
        elif action=='aftercare.create':
            r=get(db,d['contract_id'],'contract');customer_active(db,r['customer_id'])
            if r['status']!='delivered':raise DomainError('출고 차량에만 사후관리를 등록할 수 있습니다.')
            date=date_value(d.get('date'),True);content=require_text(d,'content')
            result=create(db,'aftercare',id=d.get('id'),customer_id=r['customer_id'],case_id=r['case_id'],contract_id=r['id'],date=date,content=content)
            activity(db,r['customer_id'],content,date,r['case_id'])
            if d.get('schedule'):schedule(db,d['schedule'],r['customer_id'],r['case_id'])
            for item in d.get('schedules',[]):schedule(db,item,r['customer_id'],r['case_id'])
        elif action in ['schedule.update','schedule.complete','schedule.delete']:
            r=get(db,d['id'],'schedule');previous=dict(r)
            if r.get('customer_id'):customer_active(db,r['customer_id'])
            check(r,op.get('version'))
            if r.get('contract_milestone') and action in ['schedule.update','schedule.delete']:raise DomainError('계약 날짜 일정은 계약정보에서 날짜를 수정하거나 비워 주세요.')
            if r.get('google_deleted') or r.get('deleted_at'):raise DomainError('삭제된 일정은 수정할 수 없습니다.')
            if action=='schedule.update':
                r['date']=date_value(d.get('date'),True);time=d.get('time',r.get('time',''))
                if not isinstance(time,str) or (time and not re.fullmatch(r'([01]\d|2[0-3]):[0-5]\d',time)):raise DomainError('시간 형식을 확인하세요.')
                r['time']=time
                if r.get('work_type'):
                    kind,content=work_values(d);r.update(work_type=kind,content=content,time='')
                    if work_conflict(db,r['date'],r['id']):raise DomainError('이미 업무일정이 있는 날짜입니다: '+r['date'])
                elif 'content' in d:
                    if r.get('delivery_auto'):r['title']=require_text(d,'content')
                    else:r['content']=require_text(d,'content')
                if r.get('delivery_auto') and 'completed' in d:
                    if type(d['completed']) is not bool:raise DomainError('진행상태를 확인하세요.')
                    r.update(completed=d['completed'],google_completion='completed' if d['completed'] else 'needsAction')
                if r.get('delivery_auto') and 'google_notes' in d:
                    if not isinstance(d['google_notes'],str) or len(d['google_notes'])>7500:raise DomainError('세부정보는 7,500자 이하로 입력하세요.')
                    r['google_notes']=d['google_notes']
                r.pop('google_title',None)
            elif action=='schedule.delete':r['deleted_at']=now()
            else:r['completed']=True;r['completed_at']=now()
            r['google_status']='local' if r.get('target')=='local' else 'pending';result=save(db,r);schedule_timeline(db,result,previous)
            if r.get('target')!='local':db.execute("INSERT INTO google_jobs(id,data,status) VALUES (?,?,'pending') ON CONFLICT(id) DO UPDATE SET data=excluded.data,status='pending',error=NULL",(r['id'],json.dumps(r,ensure_ascii=False)))
        elif action=='work.bulk':
            dates=d.get('dates',[]);ids=d.get('ids',[])
            if not isinstance(dates,list) or not isinstance(ids,list) or any(not isinstance(day,str) for day in dates) or not 1<=len(dates)<=10 or len(set(dates))!=len(dates) or len(ids)!=len(dates):raise DomainError('업무일정은 서로 다른 날짜 최대 10개까지 등록하세요.')
            kind,content=work_values(d)
            for day in dates:
                date_value(day,True)
                if work_conflict(db,day):raise DomainError('이미 업무일정이 있는 날짜입니다: '+day)
            for day,id in zip(dates,ids):schedule(db,{'id':id,'date':day,'time':'','content':content,'target':'calendar','work_type':kind},None)
            result={'count':len(dates)}
        elif action=='schedule.create':
            cid=d.get('customer_id') or None
            if cid:customer_active(db,cid)
            result=schedule(db,d,cid,d.get('case_id'))
        elif action in ['customer.trash','customer.restore','customer.purge']:
            r=get(db,d['id'],'customer');check(r,op.get('version'))
            if action=='customer.trash':r['deleted_at']=now();result=save(db,r)
            elif action=='customer.restore':r.pop('deleted_at',None);result=save(db,r)
            else:
                if not r.get('deleted_at') or parse_timestamp(r['deleted_at'])>datetime.now(timezone.utc)-timedelta(days=30):raise DomainError('휴지통에 보관한 지 30일이 지나야 영구삭제할 수 있습니다.')
                ids=[x[0] for x in db.execute('SELECT id FROM records WHERE customer_id=? OR id=?',(r['id'],r['id']))]
                db.execute('DELETE FROM phones WHERE customer_id=?',(r['id'],))
                for id in ids:
                    from .database import DATA
                    for f in db.execute('SELECT id FROM files WHERE owner_id=?',(id,)):
                        (DATA/'files'/f[0]).unlink(missing_ok=True)
                    db.execute('DELETE FROM files WHERE owner_id=?',(id,))
                    db.execute('DELETE FROM google_jobs WHERE id=?',(id,))
                    db.execute("UPDATE operations SET result=? WHERE json_extract(result,'$.id')=? OR json_extract(result,'$.customer_id')=?",(json.dumps({'purged':True}),id,r['id']))
                    db.execute('DELETE FROM changes WHERE record_id=?',(id,))
                    db.execute('DELETE FROM records WHERE id=?',(id,))
                    db.execute('INSERT INTO changes(record_id,data) VALUES (?,?)',(id,json.dumps({'id':id,'purged':True})))
                result={'purged':ids}
        else:raise DomainError('지원하지 않는 작업입니다.')
        db.execute('INSERT INTO operations VALUES (?,?,?)',(op['id'],json.dumps(result,ensure_ascii=False),now()))
        return result

def snapshot():
    with connect() as db:
        return {'records':[json.loads(x[0]) for x in db.execute('SELECT data FROM records')], 'cursor':db.execute('SELECT COALESCE(MAX(seq),0) FROM changes').fetchone()[0], 'settings':{**settings(db),'contract_ui_version':4,'delivery_ui_version':2,'contract_transport_version':1,'contract_memo_entries_version':1,'delivery_tasks_version':1,'contract_calendar_version':2}}
