import re,json,os,mimetypes,threading,time,uuid,urllib.parse,sqlite3,traceback
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from pathlib import Path
from .database import ROOT,DATA,connect,initialize,settings
from .sync import apply,snapshot,DomainError,now,get,uid
from .storage import LOCK,backup,restore,xlsx
from . import google, mobile, recordings
from .auth import authorize
GOOGLE_WAKE=threading.Event()
MAX_UPLOAD=25*1024*1024
# Deployment configuration lives outside the CRM source and customer database.
REMOTE_HOST_FILE=ROOT.parent/'byd-remote-access'/'hostname.txt'
def configured_remote_hosts():
 try:host=REMOTE_HOST_FILE.read_text(encoding='utf-8').strip().lower()
 except OSError:return set()
 if len(host)>253 or not re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}',host):return set()
 return {host}

class Handler(BaseHTTPRequestHandler):
 def log_message(self,fmt,*args):pass # Customer names and Google OAuth codes must not enter access logs.
 def send(self,status,body,ctype='application/json',headers=None):
  if not isinstance(body,bytes):body=json.dumps(body,ensure_ascii=False).encode()
  self.send_response(status);self.send_header('Content-Type',ctype);self.send_header('Content-Length',str(len(body)))
  self.send_header('X-Content-Type-Options','nosniff');self.send_header('Referrer-Policy','no-referrer');self.send_header('X-Frame-Options','DENY')
  self.send_header('Cache-Control','no-store' if self.path.startswith('/api/') else 'no-cache')
  self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'")
  for k,v in (headers or {}).items():self.send_header(k,v)
  self.end_headers();self.wfile.write(body)
 def error(self,e):
  if isinstance(e,DomainError):self.send(e.status,{'error':e.message,'current':e.current})
  elif isinstance(e,(ValueError,KeyError,json.JSONDecodeError)):self.send(400,{'error':str(e)[:250]})
  else:
   print('요청 처리 오류:',type(e).__name__)
   self.send(500,{'error':'처리하지 못했습니다. 입력은 보관되어 있습니다. 서버 상태를 확인하세요.'})
 def allowed_host(self):
  host=urllib.parse.urlsplit('http://'+self.headers.get('Host','')).hostname
  allowed={'localhost','127.0.0.1','::1'}|set(x.strip() for x in os.environ.get('BYD_ALLOWED_HOSTS','').split(',') if x.strip())
  allowed.update(configured_remote_hosts())
  return host in allowed
 def do_GET(self):
  try:
   if not self.allowed_host():return self.send(403,{'error':'허용되지 않은 접속 주소입니다.'})
   if not authorize(self):return self.send(403,{'error':'접근할 수 없습니다.'})
   url=urllib.parse.urlsplit(self.path);path=url.path;q=urllib.parse.parse_qs(url.query)
   if path=='/api/health':return self.send(200,{'ok':True,'app':'BYD CRM','time':now(),'data_path':str(DATA)})
   if path=='/api/snapshot':
    with LOCK:
     result=snapshot();result['settings'].pop('google_config',None)
     with connect() as db:result['files']=[dict(r) for r in db.execute('SELECT * FROM files')]
    return self.send(200,result)
   if path=='/api/mobile/status':
    with connect() as db:enabled=bool(settings(db).get('mobile_enabled'))
    return self.send(200,{'enabled':enabled,'running':mobile.running(),'port':mobile.PORT,'addresses':mobile.lan_addresses(),'devices':mobile.devices(),'fingerprint':mobile.certificate_fingerprint(),'unknown':mobile.unknown_list(),'suggestions':mobile.suggestions()})
   if path=='/api/mobile/communications':
    cid=(q.get('customer_id') or [''])[0]
    return self.send(200,{'items':mobile.communications_for(cid)})
   if path=='/api/summary/status':return self.send(200,recordings.status())
   if path=='/api/summary/list':return self.send(200,recordings.list_view())
   if path=='/api/outbox':
    from . import outbox
    return self.send(200,{'items':outbox.listing()})
   if path=='/api/google/status':return self.send(200,google.status())
   if path=='/api/google/start':return self.send(200,{'url':google.start()})
   if path=='/api/google/callback':
    google.callback(q);return self.send(303,b'','text/plain',{'Location':'/#settings'})
   if path=='/api/export':return self.send(200,xlsx(),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',{'Content-Disposition':'attachment; filename="BYD-CRM.xlsx"'})
   if path.startswith('/api/files/'):
    id=path.split('/')[-1]
    with connect() as db:r=db.execute('SELECT * FROM files WHERE id=?',(id,)).fetchone()
    if not r:return self.send(404,{'error':'파일이 없습니다.'})
    with connect() as db:
     if id in settings(db).get('deleted_file_ids',[]):return self.send(404,{'error':'삭제된 파일입니다.'})
    return self.send(200,(DATA/'files'/id).read_bytes(),'application/octet-stream',{'Content-Disposition':"attachment; filename*=UTF-8''"+urllib.parse.quote(r['name'])})
   file=(ROOT/'frontend'/('index.html' if path=='/' else path.lstrip('/'))).resolve()
   if ROOT/'frontend' not in file.parents or not file.is_file():return self.send(404,b'Not found','text/plain')
   return self.send(200,file.read_bytes(),mimetypes.guess_type(file.name)[0] or 'application/octet-stream')
  except Exception as e:self.error(e)
 def do_POST(self):
  try:
   if not self.allowed_host():return self.send(403,{'error':'허용되지 않은 접속 주소입니다.'})
   if not authorize(self):return self.send(403,{'error':'접근할 수 없습니다.'})
   # Prevent cross-site writes even though this private single-user app has no login.
   origin=self.headers.get('Origin');host=self.headers.get('Host','')
   if origin and urllib.parse.urlsplit(origin).netloc!=host:return self.send(403,{'error':'다른 사이트에서 요청할 수 없습니다.'})
   if self.headers.get('X-BYD-Request')!='1':return self.send(403,{'error':'CRM 화면에서 요청하세요.'})
   path=urllib.parse.urlsplit(self.path).path
   limit=2*1024**3 if path=='/api/restore' else MAX_UPLOAD
   size=int(self.headers.get('Content-Length','0'))
   if size>limit:return self.send(413,{'error':'파일이 너무 큽니다. 첨부파일은 25MB 이하로 저장하세요.'})
   raw=self.rfile.read(size)
   if path=='/api/files':
    id=self.headers.get('X-File-Id','');owner=self.headers.get('X-Owner-Id','')
    if not all(c in 'abcdef0123456789-' for c in id) or len(id)!=36:raise ValueError('잘못된 파일 ID입니다.')
    name=Path(urllib.parse.unquote(self.headers.get('X-File-Name','file'))).name
    with LOCK,connect() as db:
     r=get(db,owner)
     if r['kind'] not in ['case','consultation','aftercare','contract']:raise ValueError('상담 상세 또는 사후관리에 파일을 첨부하세요.')
     if r.get('customer_id') and get(db,r['customer_id'],'customer').get('deleted_at'):raise ValueError('휴지통 고객에는 파일을 첨부할 수 없습니다.')
     if not db.execute('SELECT 1 FROM files WHERE id=?',(id,)).fetchone():
      temp=DATA/'files'/(id+'.tmp');temp.write_bytes(raw);os.replace(temp,DATA/'files'/id)
      db.execute('INSERT INTO files VALUES (?,?,?,?,?,?)',(id,owner,name,self.headers.get('Content-Type','application/octet-stream'),len(raw),now()))
    return self.send(200,{'id':id})
   if path=='/api/restore':
    previous=restore(raw);return self.send(200,{'ok':True,'previous_backup':str(previous)})
   body=json.loads(raw or b'{}')
   if path=='/api/sync':
    operations=body.get('operations',[])
    if not isinstance(operations,list) or len(operations)>100:raise ValueError('작업 수를 확인하세요.')
    with LOCK:
     with connect() as db:g=settings(db).get('sync_generation','initial')
     if body.get('generation','initial')!=g:return self.send(409,{'error':'서버 백업이 복원되었습니다. 대기 중인 입력을 내보내고 기기 데이터를 다시 연결하세요.','generation_changed':True})
     results=[]
     for op in operations:
      if not isinstance(op,dict):
       results.append({'id':None,'ok':False,'error':'잘못된 작업 형식입니다.','status':400});break
      try:results.append({'id':op['id'],'ok':True,'result':apply(op)})
      except DomainError as e:
       results.append({'id':op.get('id'),'ok':False,'error':e.message,'status':e.status,'current':e.current});break
      except (KeyError,ValueError,TypeError):
       results.append({'id':op.get('id'),'ok':False,'error':'입력 항목을 확인하세요.','status':400});break
     current=snapshot();current['settings'].pop('google_config',None)
     if any(r.get('ok') for r in results):GOOGLE_WAKE.set()
    return self.send(200,dict(results=results,**current))
   if path=='/api/settings':
    allowed={'models','trims','colors','consultation_routes','sources','sns','auto_backup','backup_path'}
    with LOCK,connect() as db:
     for k,v in body.items():
      if k not in allowed:raise ValueError('변경할 수 없는 설정입니다.')
      if k in ['models','trims','colors','consultation_routes','sources','sns']:
       if not isinstance(v,list) or not all(isinstance(x,str) and len(x)<100 for x in v):raise ValueError('항목을 확인하세요.')
      if k=='backup_path' and not Path(v).expanduser().is_absolute():raise ValueError('백업 위치는 전체 경로로 입력하세요.')
      if k=='auto_backup' and not isinstance(v,bool):raise ValueError('자동백업 설정을 확인하세요.')
      db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',(k,json.dumps(v,ensure_ascii=False)))
    return self.send(200,{'ok':True})
   if path=='/api/mobile/enable':
    on=body.get('enabled') is True
    with LOCK,connect() as db:db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',('mobile_enabled',json.dumps(on)))
    if on:mobile.start(LOCK)
    else:mobile.stop()
    return self.send(200,{'ok':True,'running':mobile.running()})
   if path=='/api/mobile/pairing':
    with LOCK,connect() as db:db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',('mobile_enabled',json.dumps(True)))
    mobile.start(LOCK)
    return self.send(200,{**mobile.start_pairing(),'port':mobile.PORT,'addresses':mobile.lan_addresses(),'fingerprint':mobile.certificate_fingerprint()})
   if path=='/api/mobile/revoke':mobile.revoke(str(body.get('device_id',''))[:40]);return self.send(200,{'ok':True})
   if path=='/api/mobile/unknown/prune':
    day=str(body.get('before',''))
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}',day):raise ValueError('날짜를 확인하세요.')
    return self.send(200,mobile.prune_likely_before(day))
   if path=='/api/mobile/unknown/dismiss':mobile.dismiss_unknown(body.get('phone'),body.get('exclude') is True);return self.send(200,{'ok':True})
   if path=='/api/mobile/suggestion/link':
    def apply_op(op):
     with LOCK:return apply(op)
    return self.send(200,mobile.link_suggestion(body.get('phone'),str(body.get('customer_id','')),body.get('name'),body.get('relation'),apply_op))
   if path=='/api/mobile/suggestion/dismiss':mobile.dismiss_suggestion(body.get('phone'));return self.send(200,{'ok':True})
   if path=='/api/mobile/unknown/claim':
    with connect() as db:
     if not db.execute("SELECT 1 FROM records WHERE id=? AND kind='customer'",(str(body.get('customer_id','')),)).fetchone():raise DomainError('고객을 찾을 수 없습니다.',404)
    return self.send(200,{'moved':mobile.claim_unknown(body.get('phone'),body['customer_id'])})
   if path=='/api/outbox/add':
    from . import outbox
    return self.send(200,outbox.add(body.get('customer'),body.get('body')))
   if path=='/api/outbox/cancel':
    from . import outbox
    return self.send(200,outbox.result(body.get('id'),False,'cancelled'))
   if path=='/api/summary/key':return self.send(200,recordings.save_key(body.get('key')))
   if path=='/api/summary/key/delete':return self.send(200,recordings.delete_key())
   if path=='/api/summary/settings':
    with LOCK,connect() as db:
     if 'enabled' in body:db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',('summary_enabled',json.dumps(body['enabled'] is True)))
     if 'days' in body:
      if body['days'] not in (7,30,90,365):raise ValueError('기간을 확인하세요.')
      db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',('summary_days',json.dumps(body['days'])))
    recordings._wake.set();return self.send(200,recordings.status())
   if path=='/api/summary/retry':
    with connect() as db:
     db.execute("UPDATE call_summaries SET status='queued',error=NULL WHERE status='failed' AND file IS NOT NULL")
     db.execute("UPDATE call_summaries SET status='transcribed',error=NULL WHERE status='failed' AND file IS NULL AND transcript IS NOT NULL")
    recordings.state['error']=None;recordings._wake.set();return self.send(200,recordings.status())
   if path=='/api/backup':return self.send(200,{'path':str(backup())})
   if path=='/api/google/config':
    if not all(isinstance(body.get(k),str) and body[k].strip() for k in ['client_id','client_secret','redirect_uri']):raise ValueError('Google 연결 정보를 입력하세요.')
    uri=urllib.parse.urlsplit(body['redirect_uri'])
    if uri.scheme!='https' and uri.hostname not in ['localhost','127.0.0.1']:raise ValueError('외부 연결 주소에는 HTTPS가 필요합니다.')
    with LOCK,connect() as db:db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',('google_config',json.dumps(body)))
    return self.send(200,{'ok':True})
   if path=='/api/google/disconnect':google.disconnect();return self.send(200,{'ok':True})
   if path=='/api/google/sync':
    with LOCK:google.flush()
    return self.send(200,google.status())
   return self.send(404,{'error':'요청을 찾을 수 없습니다.'})
  except Exception as e:self.error(e)

def maintenance(stop):
 last_google=0
 while not stop.is_set():
  wake=GOOGLE_WAKE.wait(10);GOOGLE_WAKE.clear()
  if stop.is_set():break
  try:
   with LOCK,connect() as db:s=settings(db)
   if s.get('auto_backup') and str(s.get('last_backup',''))[:10]!=now()[:10]:backup()
   if wake or time.time()-last_google>60:
    with LOCK:google.flush()
    last_google=time.time()
  except Exception as e:print('자동 유지관리 재시도 예정:',type(e).__name__)

def main():
 initialize();mobile.ensure_columns()
 from .sync import reconcile_contract_calendar
 reconcile_contract_calendar()
 with connect() as db:db.execute('INSERT OR IGNORE INTO settings VALUES (?,?)',('sync_generation',json.dumps('initial')))
 with connect() as db:
  if settings(db).get('mobile_enabled'):mobile.start(LOCK)
 recordings.start(LOCK)
 bind=os.environ.get('BYD_HOST','127.0.0.1');port=int(os.environ.get('BYD_PORT','8765'))
 server=ThreadingHTTPServer((bind,port),Handler);stop=threading.Event()
 threading.Thread(target=maintenance,args=(stop,),daemon=True).start()
 print(f'BYD CRM 실행 중: http://{bind}:{port}',flush=True)
 print(f'데이터 저장 위치: {DATA}',flush=True)
 try:server.serve_forever()
 except KeyboardInterrupt:pass
 finally:stop.set();GOOGLE_WAKE.set();server.server_close()
if __name__=='__main__':main()
