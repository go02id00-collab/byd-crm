# Python runtime
Apple Silicon CPython 3.12.16 from the official [Astral 20261215 release](https://github.com/astral-sh/python-build-standalone/releases/tag/20261215).
Upstream file: cpython-3.12.16+20261215-aarch64-apple-darwin-install_only_stripped.tar.gz
Verified upstream SHA-256: 608715a9847420a9928bdf8d2fb8138b85fdd688880a5f957c25513160597255.
This distribution keeps the interpreter, standard library and relevant dynamic modules; tools not needed by the CRM (pip, tkinter and C headers) are excluded.
Python license is in python/lib/python3.12/LICENSE.txt inside the runtime archive.

# Claude SDK wheels (vendor/wheels)
`anthropic` 2.22.0 and its dependencies for CPython 3.12 on macOS arm64, downloaded from PyPI with
`pip download --platform macosx_11_0_arm64 --python-version 3.12 --only-binary=:all: anthropic==2.22.0`.
`scripts/build.py` checks each file against `vendor/wheels/SHA256SUMS` and unpacks it into the bundled Python.

# whisper.cpp (vendor/whisper)
`whisper-cli` from whisper.cpp v1.9.6 (MIT license, `whisper.cpp-LICENSE`), built statically for arm64 with Metal
by `.github/workflows/whisper.yml`. It turns call recordings into text on the Mac; nothing leaves the computer.
The speech model (`ggml-large-v3-turbo-q5_0.bin`, 574 MB) is downloaded by the CRM on first use and checked by SHA-256.
