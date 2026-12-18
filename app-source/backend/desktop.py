"""macOS-only lifecycle. Never run the legacy network launcher from the app."""
import os, sys, json, secrets, signal, threading, time, sqlite3, shutil, fcntl
from pathlib import Path
from http.cookies import SimpleCookie
from urllib.parse import parse_qs, urlsplit
from html import escape

def google_callback_page(handler, google, query):
    """Finish browser OAuth without redirecting to an app-only screen."""
    try:
        google.callback(parse_qs(query))
    except ValueError:
        status = 400
        title = 'Google 연결을 완료하지 못했습니다'
        detail = 'CRM 앱의 설정 → Google 연동에서 기존 Google 계정으로 다시 연결해 주세요.'
    except Exception as error:
        print('Google 연결 처리 오류:', type(error).__name__, flush=True)
        status = 502
        title = 'Google 연결을 처리하지 못했습니다'
        detail = '잠시 후 CRM 앱에서 다시 연결해 주세요.'
    else:
        status = 200
        title = 'Google 연결이 완료되었습니다'
        detail = '이 탭을 닫고 BYD CRM 앱으로 돌아가세요. 앱의 설정 → Google 연동에서 연결 상태를 확인할 수 있습니다.'
    page = f"""<!doctype html>
<html lang="ko">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(title)} · BYD CRM</title>
<main><h1>{escape(title)}</h1><p>{escape(detail)}</p></main>
</html>"""
    return handler.send(status,page.encode('utf-8'),'text/html; charset=utf-8')


def main():
    os.umask(0o077)
    from .database import DATA, ROOT, connect, initialize
    DATA.mkdir(parents=True, exist_ok=True); DATA.chmod(0o700)
    lock=open(DATA/'desktop.lock','a')
    try: fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError: raise RuntimeError('BYD CRM 앱이 이미 실행 중입니다.')
    import socket
    port=int(os.environ.get('BYD_PORT','8765'))
    probe=socket.socket();probe.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
    try:probe.bind(('127.0.0.1',port))
    except OSError:raise RuntimeError('기존 CRM 서버가 실행 중입니다. 데이터 전환 전에 기존 서버를 종료하세요.')
    finally:probe.close()
    source=os.environ.get('BYD_IMPORT_DIR')
    if not (DATA/'crm.sqlite3').exists():
        if not source: raise RuntimeError('기존 고객 데이터 위치를 확인할 수 없습니다. 빈 데이터로 시작하지 않습니다.')
        source=Path(source)
        original=sqlite3.connect((source/'crm.sqlite3').as_uri()+'?mode=ro',uri=True)
        target=sqlite3.connect(DATA/'import.sqlite3'); original.backup(target)
        if target.execute('PRAGMA integrity_check').fetchone()[0]!='ok': raise RuntimeError('기존 DB 무결성 검사 실패')
        target.close();original.close()
        shutil.copytree(source/'files',DATA/'files',dirs_exist_ok=True)
        os.replace(DATA/'import.sqlite3',DATA/'crm.sqlite3')
        with sqlite3.connect(DATA/'crm.sqlite3') as db:
            db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',('backup_path',json.dumps(str(DATA.parent/'Backups'))))
            db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',('auto_backup','true'))
    with sqlite3.connect(DATA/'crm.sqlite3') as db:
        if db.execute('PRAGMA integrity_check').fetchone()[0]!='ok': raise RuntimeError('DB 검사 실패. 백업 복원이 필요합니다.')
    initialize()
    from . import server, google, mobile as _mobile
    _mobile.ensure_columns()
    from .storage import backup, LOCK
    from .database import settings
    from datetime import datetime
    from zoneinfo import ZoneInfo
    from .sync import reconcile_contract_calendar
    token=os.environ.pop('BYD_DESKTOP_TOKEN')
    def authorize(req):
        try:
            cookies=SimpleCookie(req.headers.get('Cookie',''))
            return 'byd_desktop' in cookies and secrets.compare_digest(cookies['byd_desktop'].value,token)
        except Exception:return False
    server.authorize=authorize
    original_send=server.Handler.send
    def send(self,status,body,ctype="application/json",headers=None):
        return original_send(self,status,body,ctype,{**(headers or {}),"X-BYD-Desktop":"1"})
    server.Handler.send=send
    backup_state={'error':None,'last_success':None}
    original_get=server.Handler.do_GET
    def desktop_get(self):
        url=urlsplit(self.path)
        if url.path=='/api/google/callback':
            if not self.allowed_host():return self.send(403,{'error':'허용되지 않은 접속 주소입니다.'})
            return google_callback_page(self,google,url.query)
        if url.path=='/api/desktop-status':
            if not self.allowed_host() or not authorize(self):return self.send(403,{'error':'접근할 수 없습니다.'})
            return self.send(200,{'backup':backup_state,'google':google.status()})
        return original_get(self)
    server.Handler.do_GET=desktop_get
    server.Handler.allowed_host=lambda self:self.headers.get('Host','') in {f'127.0.0.1:{port}',f'localhost:{port}'}
    port=int(os.environ.get('BYD_PORT','8765'))
    # Bind before any migration/reconciliation writes or remote maintenance.
    http=server.ThreadingHTTPServer(('127.0.0.1',port),server.Handler)
    if os.environ.get('BYD_DESKTOP_TEST')=='1':
        google.flush=lambda *args,**kwargs:None
        google.pull_linked=lambda *args,**kwargs:None
    reconcile_contract_calendar()
    from . import mobile
    with connect() as db:
        if settings(db).get('mobile_enabled'):
            try:mobile.start(LOCK)
            except Exception as error:print('폰 연결 시작 실패:',type(error).__name__,flush=True)
    from . import recordings
    recordings.start(LOCK)
    stop=threading.Event()
    def maintenance():
        last_google=0;last_day=''
        while not stop.is_set():
            day=datetime.now(ZoneInfo('Asia/Seoul')).date().isoformat()
            with LOCK,connect() as db:cfg=settings(db)
            if last_day!=day:
                try:mobile.purge_unknown()
                except Exception:pass
            if cfg.get('auto_backup',True) and last_day!=day:
                try:
                    with LOCK:backup()
                    backup_state.update(error=None,last_success=datetime.now().isoformat());last_day=day
                except Exception:
                    backup_state['error']='자동 백업에 실패했습니다. 백업 폴더와 여유 공간을 확인하세요.'
            if os.environ.get('BYD_DESKTOP_TEST')!='1' and time.monotonic()-last_google>60:
                try:
                    with LOCK:google.flush()
                except Exception:pass
                last_google=time.monotonic()
            server.GOOGLE_WAKE.wait(10);server.GOOGLE_WAKE.clear()
    threading.Thread(target=maintenance,daemon=True).start()
    def end(*_):
        stop.set();server.GOOGLE_WAKE.set()
        threading.Thread(target=http.shutdown,daemon=True).start()
    signal.signal(signal.SIGTERM,end);signal.signal(signal.SIGINT,end)
    parent=os.getppid()
    def watch():
        while not stop.wait(1):
            if os.getppid()!=parent:end();return
    threading.Thread(target=watch,daemon=True).start()
    print('READY',flush=True)
    try:http.serve_forever()
    finally:
        stop.set();server.GOOGLE_WAKE.set();http.server_close()
        with LOCK:backup()
if __name__=='__main__':main()
