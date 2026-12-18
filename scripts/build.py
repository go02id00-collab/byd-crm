from pathlib import Path
import hashlib, os, platform, shutil, subprocess, tempfile, zipfile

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
    # Claude SDK for call summaries: pinned wheels, checked against vendor/wheels/SHA256SUMS.
    site = res/'python/lib/python3.12/site-packages'
    site.mkdir(parents=True, exist_ok=True)
    for line in (root/'vendor/wheels/SHA256SUMS').read_text().split('\n'):
        if not line.strip():
            continue
        digest, name = line.split()
        wheel = root/'vendor/wheels'/name
        if hashlib.sha256(wheel.read_bytes()).hexdigest() != digest:
            raise SystemExit(f'{name}의 SHA-256이 일치하지 않습니다.')
        with zipfile.ZipFile(wheel) as z:
            z.extractall(site)
    run(res/'python/bin/python3','-I','-c','import anthropic; print("anthropic", anthropic.__version__)')
    # Offline speech-to-text (whisper.cpp, MIT): static arm64 build from .github/workflows/whisper.yml.
    whisper = root/'vendor/whisper/whisper-cli'
    if hashlib.sha256(whisper.read_bytes()).hexdigest() != (root/'vendor/whisper/whisper-cli.sha256').read_text().split()[0]:
        raise SystemExit('whisper-cli의 SHA-256이 일치하지 않습니다.')
    (res/'whisper').mkdir()
    shutil.copyfile(whisper, res/'whisper/whisper-cli')
    shutil.copyfile(root/'vendor/whisper/whisper.cpp-LICENSE', res/'whisper/LICENSE')
    os.chmod(res/'whisper/whisper-cli', 0o755)
    probe = subprocess.run([str(res/'whisper/whisper-cli'),'--help'],capture_output=True)
    if b'usage' not in probe.stdout+probe.stderr:
        raise SystemExit('whisper-cli를 실행하지 못했습니다.')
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
