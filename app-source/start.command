#!/bin/zsh
cd "$(dirname "$0")"
if [ -x "/Users/haeyoung.lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3" ]; then
  /Users/haeyoung.lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3 -m backend.launcher
elif command -v python3 >/dev/null 2>&1; then
  python3 -m backend.launcher
else
  echo 'Python 3.10 이상을 설치한 후 다시 실행하세요.'
  read
fi
