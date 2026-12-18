"""Double-click launcher; reuses a running CRM and opens Google Chrome in a new window."""
import json,sys,subprocess,time,urllib.request,os
from .database import ROOT

def running(url):
 try:
  with urllib.request.urlopen(url+'/api/health',timeout=1) as r:return json.load(r).get('app')=='BYD CRM'
 except Exception:return False

def open_crm(url):
 subprocess.run(['/usr/bin/open','-na','Google Chrome','--args','--new-window',url],check=True)

def main():
 port=int(os.environ.get('BYD_PORT','8765'));url=f'http://127.0.0.1:{port}'
 if running(url):open_crm(url);return
 child=subprocess.Popen([sys.executable,'-m','backend.server'],cwd=ROOT)
 try:
  for _ in range(60):
   if child.poll() is not None:raise RuntimeError('서버가 시작되지 않았습니다. 위 오류를 확인하세요.')
   if running(url):open_crm(url);break
   time.sleep(.2)
  print('이 창을 열어 두세요. 서버를 종료하려면 Control+C를 누르세요.',flush=True)
  child.wait()
 except KeyboardInterrupt:
  child.terminate();child.wait(timeout=10)
if __name__=='__main__':main()
