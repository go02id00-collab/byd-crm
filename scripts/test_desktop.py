import os,sys,tempfile,subprocess,sqlite3,time,urllib.request,urllib.error,urllib.parse,secrets,json,zipfile
from pathlib import Path
root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='byd-desktop-') as tmp:
 base=Path(tmp);source=base/'source';data=base/'data';token=secrets.token_hex(32)
 env={**os.environ,'BYD_DATA_DIR':str(source),'PYTHONDONTWRITEBYTECODE':'1'}
 subprocess.run([sys.executable,'-c','from backend.database import initialize;initialize()'],cwd=root/'app-source',env=env,check=True)
 env.update(BYD_DATA_DIR=str(data),BYD_IMPORT_DIR=str(source),BYD_DESKTOP_TOKEN=token,BYD_DESKTOP_TEST='1',BYD_PORT='18876')
 # Replace only Google's remote requests. Exercise the real local start and callback.
 stub_google = """
from backend import google
from backend.desktop import main
google.config = lambda: {'client_id':'test', 'client_secret':'test',
    'redirect_uri':'http://127.0.0.1:18876/api/google/callback'}
def google_response(url, data=None, **kwargs):
    if url == 'https://oauth2.googleapis.com/token' and data['code'] == 'synthetic-code':
        return {'access_token':'synthetic-token','expires_in':3600}
    if url == 'https://www.googleapis.com/oauth2/v2/userinfo':
        return {'email':'crm-test@example.invalid'}
    raise AssertionError('Unexpected Google request')
google.request = google_response
main()
"""
 p=subprocess.Popen([sys.executable,'-c',stub_google],cwd=root/'app-source',env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
 def get(cookie=True,host=None):
  headers={'Cookie':'byd_desktop='+token} if cookie else {}
  if host:headers['Host']=host
  try:
   with urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:18876/api/snapshot',headers=headers),timeout=2) as r:return r.status,json.load(r)
  except urllib.error.HTTPError as e:return e.code,{}
 try:
  for _ in range(60):
   if p.poll() is not None:raise RuntimeError(p.stderr.read().decode())
   try:
    if get()[0]==200:break
   except OSError:pass
   time.sleep(.1)
  assert get()[0]==200
  assert get(False)[0]==403
  assert get(True,'crm.example.invalid')[0]==403
  def request(path,body=None):
   headers={'Cookie':'byd_desktop='+token,'X-BYD-Request':'1','Content-Type':'application/json'}
   raw=json.dumps(body).encode() if body is not None else None
   with urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:18876'+path,data=raw,headers=headers),timeout=5) as r:return json.load(r)
  assert request('/api/desktop-status')['backup']['error'] is None
  def callback(query, host=None):
   target='http://127.0.0.1:18876/api/google/callback?'+urllib.parse.urlencode(query)
   headers={'Host':host} if host else {}
   try:
    with urllib.request.urlopen(urllib.request.Request(target,headers=headers),timeout=3) as r:
     assert r.geturl()==target, 'The browser must stay on the callback result page'
     assert r.headers.get_content_type()=='text/html'
     assert r.headers['Cache-Control']=='no-store'
     assert r.headers['Referrer-Policy']=='no-referrer'
     return r.status,r.read().decode()
   except urllib.error.HTTPError as e:return e.code,e.read().decode()
  def start_state():
   query=urllib.parse.urlsplit(request('/api/google/start')['url']).query
   return urllib.parse.parse_qs(query)['state'][0]
  state=start_state()
  callback_data={'state':state,'code':'synthetic-code'}
  assert callback(callback_data,'crm.example.invalid')[0]==403
  code,text=callback(callback_data)
  assert code==200 and 'Google 연결이 완료되었습니다' in text
  assert state not in text and 'synthetic-code' not in text and 'crm-test@example.invalid' not in text
  assert request('/api/google/status')['connected']
  assert callback(callback_data)[0]==400
  cancelled,text=callback({'state':start_state(),'error':'access_denied'})
  assert cancelled==400 and 'Google 연결을 완료하지 못했습니다' in text
  assert request('/api/google/status')['connected']
  assert get(False)[0]==403

  first=request('/api/backup',{})['path'];second_backup=request('/api/backup',{})['path'];assert first!=second_backup
  with zipfile.ZipFile(first) as z:assert z.testzip() is None
  second=subprocess.run([sys.executable,'-m','backend.desktop'],cwd=root/'app-source',env=env,capture_output=True,timeout=5)
  assert second.returncode!=0
 finally:p.terminate();p.wait(timeout=40)
 assert p.returncode==0,p.stderr.read().decode()
 with sqlite3.connect(data/'crm.sqlite3') as db:assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
 backups=list((base/'Backups').glob('*.zip'));assert backups
 with zipfile.ZipFile(backups[-1]) as z:assert z.testzip() is None;assert 'crm.sqlite3' in z.namelist()
 print('PASS: migration, authenticated API, standalone Google callback with replay/cancellation/host checks, unauthenticated/remote-host rejection, duplicate prevention, graceful exit, DB integrity, exit backup')
