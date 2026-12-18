"""Google OAuth is for Calendar/Tasks only; never CRM login."""
import json,os,secrets,time,urllib.request,urllib.parse,urllib.error,hashlib,threading
from .database import connect
from .sync import get,save
STATES={};JOB_LOCK=threading.Lock();SYNC_STATE={'checked':False,'error':False,'last_success':None}
SCOPES='https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/tasks https://www.googleapis.com/auth/userinfo.email'
def config():
 with connect() as db:
  r=db.execute("SELECT value FROM settings WHERE key='google_config'").fetchone()
  return json.loads(r[0]) if r else {}
def request(url,data=None,token=None,form=False,method=None):
 body=(urllib.parse.urlencode(data).encode() if form else json.dumps(data).encode()) if data is not None else None
 headers={'Content-Type':'application/x-www-form-urlencoded' if form else 'application/json'}
 if token:headers['Authorization']='Bearer '+token
 req=urllib.request.Request(url,data=body,headers=headers,method=method)
 with urllib.request.urlopen(req,timeout=20) as response:
  raw=response.read();return json.loads(raw) if raw else {}
def start():
 c=config()
 if not all(c.get(k) for k in ['client_id','client_secret','redirect_uri']):raise ValueError('Google 연결 정보를 먼저 저장하세요.')
 state=secrets.token_urlsafe(32);STATES[state]=time.time()
 return 'https://accounts.google.com/o/oauth2/v2/auth?'+urllib.parse.urlencode({'client_id':c['client_id'],'redirect_uri':c['redirect_uri'],'response_type':'code','scope':SCOPES,'access_type':'offline','prompt':'consent','state':state})
def callback(q):
 state=q.get('state',[''])[0];stamp=STATES.pop(state,0)
 if time.time()-stamp>600:raise ValueError('연결 요청이 만료되었습니다. 다시 연결하세요.')
 if q.get('error'):raise ValueError('Google 연결이 취소되었습니다.')
 c=config();tokens=request('https://oauth2.googleapis.com/token',{'code':q.get('code',[''])[0],'client_id':c['client_id'],'client_secret':c['client_secret'],'redirect_uri':c['redirect_uri'],'grant_type':'authorization_code'},form=True)
 tokens['expires_at']=time.time()+tokens.get('expires_in',3600)
 tokens['email']=request('https://www.googleapis.com/oauth2/v2/userinfo',token=tokens['access_token']).get('email','')
 with connect() as db:
  old=db.execute("SELECT value FROM settings WHERE key='google_linked_email'").fetchone()
  if old and json.loads(old[0])!=tokens['email'] and db.execute("SELECT 1 FROM google_jobs WHERE status='done' LIMIT 1").fetchone():raise ValueError('기존 일정이 연결된 Google 계정으로 다시 연결하세요.')
  db.execute('INSERT OR REPLACE INTO google_tokens VALUES (1,?)',(json.dumps(tokens),))
  db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',('google_linked_email',json.dumps(tokens['email'])))
def token():
 with connect() as db:
  row=db.execute('SELECT data FROM google_tokens WHERE id=1').fetchone()
  if not row:raise ValueError('Google 계정이 연결되지 않았습니다.')
  t=json.loads(row[0])
  if t.get('expires_at',0)<time.time()+60:
   c=config()
   try:new=request('https://oauth2.googleapis.com/token',{'client_id':c['client_id'],'client_secret':c['client_secret'],'refresh_token':t.get('refresh_token',''),'grant_type':'refresh_token'},form=True)
   except urllib.error.HTTPError as e:
    try:code=json.loads(e.read()).get('error')
    except Exception:code=None
    if code=='invalid_grant':
     t['needs_reconnect']=True;db.execute('UPDATE google_tokens SET data=? WHERE id=1',(json.dumps(t),));db.commit()
     raise ValueError('Google 연결 권한이 만료되었습니다. 설정에서 기존 계정으로 다시 연결해 주세요.') from None
    raise
   t.pop('needs_reconnect',None)
   t.update(new);t['expires_at']=time.time()+new.get('expires_in',3600);db.execute('UPDATE google_tokens SET data=? WHERE id=1',(json.dumps(t),))
  return t['access_token']
def status():
 with connect() as db:
  row=db.execute('SELECT data FROM google_tokens WHERE id=1').fetchone()
  t=json.loads(row[0]) if row else {}
  pending=db.execute("SELECT COUNT(*) FROM google_jobs WHERE status!='done'").fetchone()[0]
  failed=db.execute("SELECT COUNT(*) FROM google_jobs WHERE status!='done' AND error IS NOT NULL").fetchone()[0]
 connected=bool(row) and not t.get('needs_reconnect',False)
 state='disconnected' if not connected else 'syncing' if JOB_LOCK.locked() else 'error' if SYNC_STATE['error'] or failed else 'pending' if pending or not SYNC_STATE['checked'] else 'complete'
 return {'sync_status':state,'last_success':SYNC_STATE['last_success'],'connected':bool(row) and not t.get('needs_reconnect',False),'needs_reconnect':t.get('needs_reconnect',False),'email':t.get('email',''),'pending':pending,'configured':bool(config().get('client_id'))}
def disconnect():
 with connect() as db:
  row=db.execute('SELECT data FROM google_tokens WHERE id=1').fetchone()
  if row:
   t=json.loads(row[0]);value=t.get('refresh_token') or t.get('access_token')
   try:request('https://oauth2.googleapis.com/revoke',{'token':value},form=True)
   except Exception:pass
  db.execute('DELETE FROM google_tokens')
def flush(job_ids=None):
 if not JOB_LOCK.acquire(False):return
 try:
  try:access=token()
  except Exception:
   SYNC_STATE.update(checked=True,error=True);return
  failed=False
  with connect() as db:jobs=[dict(x) for x in db.execute("SELECT * FROM google_jobs WHERE status!='done'")]
  if job_ids is not None:jobs=[job for job in jobs if job['id'] in job_ids]
  for job in jobs:
   try:
    s=json.loads(job['data']);marker='BYD-CRM:'+s['id']
    with connect() as db:current=get(db,s['id'],'schedule')
    s['remote_id']=s.get('remote_id') or current.get('remote_id') or job.get('remote_id')
    with connect() as db:c=get(db,s['customer_id'],'customer') if s.get('customer_id') else {}
    if c.get('deleted_at'):continue
    if s.get('deleted_at'):
     remote=s.get('remote_id')
     if not remote and s['target']=='calendar':remote=hashlib.sha256(s.get('google_event_key',s['id']).encode()).hexdigest()
     if not remote and s['target']=='tasks':
      page=''
      while True:
       result=request('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?'+urllib.parse.urlencode({'showCompleted':'true','showHidden':'true','showDeleted':'true','maxResults':100,'pageToken':page}),token=access)
       found=next((x for x in result.get('items',[]) if marker in x.get('notes','')),None)
       if found:remote=found['id'];break
       page=result.get('nextPageToken','')
       if not page:break
     if remote:
      base='https://www.googleapis.com/calendar/v3/calendars/primary/events/' if s['target']=='calendar' else 'https://tasks.googleapis.com/tasks/v1/lists/@default/tasks/'
      try:request(base+urllib.parse.quote(remote,safe=''),token=access,method='DELETE')
      except urllib.error.HTTPError as e:
       if e.code not in [404,410]:raise
     with connect() as db:
      db.execute("UPDATE google_jobs SET status='done',error=NULL WHERE id=?",(s['id'],))
      current=get(db,s['id'],'schedule');current['google_status']='synced';current.pop('google_error',None);save(db,current)
     continue
    title=s.get('calendar_title') or s.get('google_title') or (s.get('title') if s.get('delivery_auto') else None) or (c['name']+' · ' if c else '')+s['content'];remote=None
    if s['target']=='calendar':
     eid=hashlib.sha256(s.get('google_event_key',s['id']).encode()).hexdigest()
     # Deterministic event IDs avoid duplicates after interrupted network responses.
     start={'dateTime':s['date']+'T'+s['time']+':00+09:00','timeZone':'Asia/Seoul'} if s.get('time') else {'date':s['date']}
     from datetime import datetime,timedelta
     if s.get('time'):end={'dateTime':(datetime.fromisoformat(start['dateTime'])+timedelta(minutes=30)).isoformat(),'timeZone':'Asia/Seoul'}
     else:end={'date':(datetime.fromisoformat(s['date'])+timedelta(days=1)).date().isoformat()}
     if s.get('remote_id'):
      request('https://www.googleapis.com/calendar/v3/calendars/primary/events/'+urllib.parse.quote(s['remote_id'],safe=''),{'summary':title,'start':start,'end':end},access,method='PATCH');remote=s['remote_id']
     try:
      if not remote:remote=request('https://www.googleapis.com/calendar/v3/calendars/primary/events',{'id':eid,'summary':title,'description':marker,'start':start,'end':end},access)['id']
     except urllib.error.HTTPError as e:
      if e.code==409:
       remote=eid;request('https://www.googleapis.com/calendar/v3/calendars/primary/events/'+eid,{'summary':title,'start':start,'end':end},access,method='PATCH')
      else:raise
    else:
     # Tasks has no client ID; reconcile the unique marker before retrying creates.
     page='';items=[]
     while True:
      result=request('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?'+urllib.parse.urlencode({'showCompleted':'true','showHidden':'true','maxResults':100,'pageToken':page}),token=access)
      items+=result.get('items',[]);page=result.get('nextPageToken','')
      if not page:break
     remote=s.get('remote_id') or next((x['id'] for x in items if marker in x.get('notes','')),None)
     payload={'title':title,'notes':marker+('\n'+s['google_notes'] if s.get('google_notes') else '')+('\n예약 시간 '+s['time'] if s.get('time') else ''),'due':s['date']+'T00:00:00.000Z','status':'completed' if s.get('completed') else 'needsAction'}
     if not remote:remote=request('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks',payload,access)['id']
     else:request('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks/'+urllib.parse.quote(remote,safe=''),payload,access,method='PATCH')

    with connect() as db:
     db.execute("UPDATE google_jobs SET status='done',remote_id=?,error=NULL WHERE id=?",(remote,job['id']))
     r=get(db,job['id'],'schedule');r['google_status']='synced';r.pop('google_error',None);r['remote_id']=remote;save(db,r)
   except Exception as e:
    failed=True
    # Do not expose tokens or remote response bodies in logs/UI.
    with connect() as db:
     db.execute("UPDATE google_jobs SET status='pending',error=? WHERE id=?",('Google 전송 실패. 연결 및 권한을 확인하세요.',job['id']))
     r=get(db,job['id'],'schedule');r['google_error']='Google 전송 실패. 연결 및 권한을 확인하세요.';save(db,r)
  try:pull_linked(access)
  except Exception:failed=True
  SYNC_STATE.update(checked=True,error=failed)
  if not failed:SYNC_STATE['last_success']=time.time()
 finally:JOB_LOCK.release()

def pull_linked(access=None):
 """Import default-list Tasks both ways; Calendar remains CRM → Google only."""
 import uuid
 from .sync import create,today
 access=access or token();page='';items=[]
 while True:
  result=request('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?'+urllib.parse.urlencode({'showCompleted':'true','showHidden':'true','showDeleted':'true','maxResults':100,'pageToken':page}),token=access)
  items.extend(result.get('items',[]));page=result.get('nextPageToken','')
  if not page:break
 remote={t['id']:t for t in items if t.get('id')}
 with connect() as db:
  linked=[json.loads(r[0]) for r in db.execute("SELECT data FROM records WHERE kind='schedule'")]
  known={r.get('remote_id') for r in linked if r.get('target')=='tasks'}
  for s in linked:
   if s.get('target')!='tasks' or s.get('deleted_at') or s.get('google_status')=='pending' or not s.get('remote_id') or s.get('google_deleted'):continue
   task=remote.get(s['remote_id'])
   if not task:
    try:task=request('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks/'+urllib.parse.quote(s['remote_id'],safe=''),token=access)
    except urllib.error.HTTPError as e:
     if e.code not in [404,410]:raise
     task={'deleted':True}

   updates={'google_deleted':bool(task.get('deleted')),'google_completion':task.get('status','needsAction'),'completed':task.get('status')=='completed'}
   if task.get('status')=='completed' and task.get('completed'):updates['completed_at']=task['completed']
   elif task.get('status')!='completed':updates['completed_at']=''
   if s.get('google_origin'):
    due=task.get('due','')[:10];updates.update(date=due,google_due_missing=not bool(due),google_out_of_scope=not due or due<today())
   elif task.get('due'):updates['date']=task['due'][:10]
   if task.get('title'):
    updates.update(google_title=task['title'])
    if s.get('delivery_auto'):updates['title']=task['title']
   if s.get('delivery_auto') and 'notes' in task:updates['google_notes']='\n'.join(line for line in task['notes'].splitlines() if line!='BYD-CRM:'+s['id'])
   current=get(db,s['id'],'schedule')
   if any(current.get(k)!=v for k,v in updates.items()):
    previous=dict(current);current.update(updates);save(db,current)
    from .sync import schedule_timeline
    schedule_timeline(db,current,previous)
  for rid,task in remote.items():
   if rid in known or task.get('deleted') or 'BYD-CRM:' in task.get('notes','') or not task.get('due') or task['due'][:10]<today():continue
   sid=uuid.uuid5(uuid.NAMESPACE_URL,'byd-google-task:@default:'+rid).hex
   if db.execute('SELECT 1 FROM records WHERE id=?',(sid,)).fetchone():continue
   record=create(db,'schedule',id=sid,customer_id=None,case_id=None,date=task['due'][:10],time='',content=task.get('title') or '제목 없는 할 일',target='tasks',remote_id=rid,google_status='synced',google_completion=task.get('status','needsAction'),completed=task.get('status')=='completed',completed_at=task.get('completed',''),google_origin=True,google_due_missing=False,google_out_of_scope=False)
   db.execute("INSERT INTO google_jobs(id,data,status,remote_id) VALUES (?,?,'done',?)",(sid,json.dumps(record,ensure_ascii=False),rid))
