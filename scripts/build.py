from pathlib import Path
import hashlib, os, platform, shutil, subprocess, tempfile

root = Path(__file__).resolve().parents[1]
if platform.system() != 'Darwin' or platform.machine() != 'arm64':
    raise SystemExit('Apple Silicon Mac의 기본 터미널에서 실행하세요(Rosetta를 끄세요).')
runtime = root/'vendor/python-macos-arm64.tar.gz'
expected = (root/'vendor/SHA256SUMS').read_text().split()[0]
if hashlib.sha256(runtime.read_bytes()).hexdigest() != expected:
    raise SystemExit('Python 런타임 파일의 SHA-256이 일치하지 않습니다.')

def run(*args):
    subprocess.run([str(x) for x in args],check=True)
out = root/'dist/BYD CRM.app'
if out.exists():
    raise SystemExit('dist/BYD CRM.app이 이미 있습니다. 다른 이름으로 옮긴 후 다시 빌드하세요.')
with tempfile.TemporaryDirectory(prefix='byd-crm-build-') as staging:
    stage = Path(staging)
    app = stage/'BYD CRM.app'
    contents = app/'Contents'
    res, mac = contents/'Resources', contents/'MacOS'
    mac.mkdir(parents=True)
    res.mkdir()
    run('/usr/bin/tar','-xzf',runtime,'-C',res)
    run(res/'python/bin/python3','-I','-c','import sqlite3, ssl, zoneinfo; zoneinfo.ZoneInfo("Asia/Seoul")')
    shutil.copytree(root/'app-source',res/'crm',ignore=shutil.ignore_patterns('__pycache__','data','tests'))
    shutil.copyfile(root/'build-assets/Info.plist',contents/'Info.plist')
    shutil.copyfile(root/'build-assets/AppIcon.icns',res/'AppIcon.icns')
    run('/usr/bin/xcrun','swiftc','-target','arm64-apple-macosx14.0',root/'native/main.swift',root/'native/PasswordStore.swift','-o',mac/'BYD CRM',
        '-framework','AppKit','-framework','WebKit','-framework','LocalAuthentication','-framework','Security',
        '-module-cache-path',stage/'swift-cache')
    run('/usr/bin/xattr','-cr',app)
    run('/usr/bin/codesign','--force','--deep','--sign','-',app)
    run('/usr/bin/codesign','--verify','--deep','--strict',app)
    out.parent.mkdir(exist_ok=True)
    shutil.copytree(app,out,symlinks=True)
    run('/usr/bin/codesign','--verify','--deep','--strict',out)
print(out)
