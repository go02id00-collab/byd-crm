"""Call summaries.

The phone asks which calls the CRM wants (customer, family/acquaintance and
likely-consultation numbers only), finds those recordings and uploads them.
On the Mac the audio becomes text with whisper.cpp, entirely offline. Names and
phone numbers are masked, and only that text goes to Claude for a short summary.
Audio files are deleted as soon as they have been transcribed.
"""
import hashlib, json, os, re, shutil, subprocess, tempfile, threading, time, urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from .database import DATA, connect, settings
from .sync import now, uid, activity

MODEL = 'claude-opus-5-5'
WHISPER_MODEL = {
    'name': 'ggml-large-v3-turbo-q5_0.bin',
    'url': 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin',
    'size': 574041195,
    'sha256': '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
}
MIN_SECONDS = 20          # shorter calls rarely carry anything worth summarizing
MAX_UPLOAD = 80 * 1024 * 1024
DEFAULT_DAYS = 30
DAILY_LIMIT = 80
LIKELY_DAYS = 31          # likely-consultation numbers: summarize the last month only          # cost guard: summaries per day
AUDIO_TYPES = {'m4a', 'mp3', 'amr', 'aac', '3gp', 'wav', 'ogg', 'opus'}

# Kept outside the Data folder so neither backups nor copies of the DB carry them.
SECRET_DIR = Path(os.environ.get('BYD_SECRET_DIR', DATA.parent)).expanduser()
KEY_FILE = SECRET_DIR / 'anthropic-api-key'
MODEL_DIR = Path(os.environ.get('BYD_MODEL_DIR', DATA.parent / 'Models')).expanduser()
INBOX = DATA / 'recordings'
WHISPER_CLI = Path(os.environ.get('BYD_WHISPER_CLI', Path(__file__).resolve().parents[2] / 'whisper' / 'whisper-cli'))

state = {'model': 'idle', 'progress': 0, 'busy': False, 'error': None}
_wake = threading.Event()
_started = {'thread': None}

SCHEMA = """
CREATE TABLE IF NOT EXISTS call_summaries (
  id TEXT PRIMARY KEY, device_id TEXT NOT NULL, source_id TEXT NOT NULL, phone TEXT NOT NULL,
  customer_id TEXT, at TEXT NOT NULL, duration INTEGER, direction TEXT, status TEXT NOT NULL,
  file TEXT, transcript TEXT, summary TEXT, next_action TEXT, consult INTEGER, interest TEXT,
  error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(device_id, source_id));
CREATE INDEX IF NOT EXISTS idx_call_summaries_customer ON call_summaries(customer_id, at);
CREATE INDEX IF NOT EXISTS idx_call_summaries_phone ON call_summaries(phone);
"""


def ensure_schema():
    with connect() as db:
        db.executescript(SCHEMA)


# ---------- API key ----------

def has_key():
    return KEY_FILE.exists() and KEY_FILE.stat().st_size > 0


def _key():
    return KEY_FILE.read_text().strip() if has_key() else ''


def key_hint():
    k = _key()
    return f'{k[:7]}…{k[-4:]}' if k else ''


def _client(api_key=None):
    import anthropic  # bundled with the app; imported lazily so the CRM starts without it
    return anthropic.Anthropic(api_key=api_key or _key(), max_retries=3, timeout=120.0)


def save_key(value):
    value = str(value or '').strip()
    if not re.fullmatch(r'sk-ant-[A-Za-z0-9_\-]{20,300}', value):
        raise ValueError('sk-ant- 로 시작하는 Claude API 키를 붙여넣으세요.')
    import anthropic
    try:
        _client(value).models.retrieve(MODEL)
    except anthropic.AuthenticationError:
        raise ValueError('키가 맞지 않습니다. Console에서 다시 복사해 주세요.')
    except anthropic.PermissionDeniedError:
        raise ValueError('이 키로는 Claude를 쓸 수 없습니다. Console의 권한을 확인하세요.')
    except anthropic.APIConnectionError:
        raise ValueError('인터넷 연결을 확인한 후 다시 저장하세요.')
    SECRET_DIR.mkdir(parents=True, exist_ok=True)
    tmp = KEY_FILE.with_suffix('.tmp')
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        f.write(value)
    os.replace(tmp, KEY_FILE)
    with connect() as db:
        db.execute("UPDATE call_summaries SET status='queued', error=NULL WHERE status='failed' AND file IS NOT NULL")
        db.execute("UPDATE call_summaries SET status='transcribed', error=NULL WHERE status='failed' AND file IS NULL AND transcript IS NOT NULL")
    state['error'] = None
    _wake.set()
    return {'ok': True, 'hint': key_hint()}


def delete_key():
    if KEY_FILE.exists():
        KEY_FILE.unlink()
    return {'ok': True}


def _cfg():
    with connect() as db:
        s = settings(db)
    return {'enabled': s.get('summary_enabled', True) is not False,
            'days': int(s.get('summary_days', DEFAULT_DAYS) or DEFAULT_DAYS)}


def active():
    return has_key() and _cfg()['enabled']


# ---------- what the phone should send ----------

def _likely():
    from .mobile import _likely_numbers
    with connect() as db:
        return set(_likely_numbers(db))


def wanted(device_id, limit=30):
    """Calls the CRM wants recordings for, newest first."""
    if not active():
        return {'enabled': False, 'items': []}
    days = _cfg()['days']
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    # Numbers that are not customers yet: only the last month is worth summarizing.
    since_likely = (datetime.now(timezone.utc) - timedelta(days=min(days, LIKELY_DAYS))).isoformat()
    likely = _likely()
    with connect() as db:
        done = {r[0] for r in db.execute('SELECT source_id FROM call_summaries WHERE device_id=?', (device_id,))}
        rows = [dict(r) for r in db.execute(
            "SELECT source_id, phone, at, duration, direction FROM communications WHERE device_id=? AND channel='call' "
            "AND direction IN ('in','out') AND COALESCE(duration,0)>=? AND at>=? ORDER BY at DESC",
            (device_id, MIN_SECONDS, since))]
        if likely:
            rows += [dict(r) for r in db.execute(
                "SELECT source_id, phone, at, duration, direction FROM unknown_contacts WHERE device_id=? AND channel='call' "
                "AND direction IN ('in','out') AND COALESCE(duration,0)>=? AND at>=? ORDER BY at DESC",
                (device_id, MIN_SECONDS, since_likely)) if r['phone'] in likely]
    rows = [r for r in rows if r['source_id'] not in done]
    rows.sort(key=lambda r: r['at'], reverse=True)
    return {'enabled': True, 'items': [{'source_id': r['source_id'], 'number': r['phone'], 'at': r['at'],
                                        'duration': r['duration']} for r in rows[:limit]]}


def _call(db, device_id, source_id):
    r = db.execute("SELECT phone, customer_id, at, duration, direction FROM communications WHERE device_id=? AND source_id=? AND channel='call'",
                   (device_id, source_id)).fetchone()
    if r:
        return dict(r)
    r = db.execute("SELECT phone, NULL customer_id, at, duration, direction FROM unknown_contacts WHERE device_id=? AND source_id=? AND channel='call'",
                   (device_id, source_id)).fetchone()
    return dict(r) if r else None


def receive(device_id, source_id, ext, size, stream):
    source_id = str(source_id or '')[:80]
    ext = str(ext or '').lower().strip('.')[:8]
    if ext not in AUDIO_TYPES:
        raise ValueError('지원하지 않는 녹음 형식입니다.')
    if not 0 < size <= MAX_UPLOAD:
        raise ValueError('녹음 파일 크기를 확인하세요.')
    if not active():
        raise ValueError('통화 요약이 꺼져 있습니다.')
    with connect() as db:
        call = _call(db, device_id, source_id)
        if not call:
            raise ValueError('요청하지 않은 통화입니다.')
        if call['customer_id'] is None and call['phone'] not in _likely():
            raise ValueError('요청하지 않은 통화입니다.')
        if db.execute('SELECT 1 FROM call_summaries WHERE device_id=? AND source_id=?', (device_id, source_id)).fetchone():
            # Drain so the phone's connection ends cleanly, then report it as already received.
            while size > 0:
                chunk = stream.read(min(size, 1 << 16))
                if not chunk:
                    break
                size -= len(chunk)
            return {'ok': True, 'duplicate': True}
    INBOX.mkdir(parents=True, exist_ok=True)
    try:
        INBOX.chmod(0o700)
    except OSError:
        pass
    rid = uid()
    path = INBOX / f'{rid}.{ext}'
    left = size
    with open(path, 'wb') as f:
        while left > 0:
            chunk = stream.read(min(left, 1 << 16))
            if not chunk:
                break
            f.write(chunk)
            left -= len(chunk)
    if left:
        path.unlink(missing_ok=True)
        raise ValueError('녹음 파일을 끝까지 받지 못했습니다.')
    with connect() as db:
        db.execute('INSERT OR IGNORE INTO call_summaries (id,device_id,source_id,phone,customer_id,at,duration,direction,status,file,created_at,updated_at) '
                   "VALUES (?,?,?,?,?,?,?,?,'queued',?,?,?)",
                   (rid, device_id, source_id, call['phone'], call['customer_id'], call['at'], call['duration'], call['direction'], path.name, now(), now()))
    _wake.set()
    return {'ok': True}


def missing(device_id, source_ids):
    """The phone found no recording for these calls: stop asking for them."""
    if not isinstance(source_ids, list) or len(source_ids) > 200:
        raise ValueError('형식을 확인하세요.')
    n = 0
    with connect() as db:
        for s in source_ids:
            call = _call(db, device_id, str(s)[:80])
            if not call:
                continue
            n += db.execute('INSERT OR IGNORE INTO call_summaries (id,device_id,source_id,phone,customer_id,at,duration,direction,status,created_at,updated_at) '
                            "VALUES (?,?,?,?,?,?,?,?,'no_recording',?,?)",
                            (uid(), device_id, str(s)[:80], call['phone'], call['customer_id'], call['at'], call['duration'], call['direction'], now(), now())).rowcount
    return {'ok': True, 'marked': n}


# ---------- speech to text (local) ----------

def model_path():
    return MODEL_DIR / WHISPER_MODEL['name']


def _sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def ensure_model():
    p = model_path()
    if p.exists() and p.stat().st_size == WHISPER_MODEL['size']:
        state['model'] = 'ready'
        return p
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix('.part')
    state.update(model='downloading', progress=0)
    req = urllib.request.Request(WHISPER_MODEL['url'], headers={'User-Agent': 'BYD-CRM'})
    with urllib.request.urlopen(req, timeout=60) as r, open(tmp, 'wb') as f:
        got = 0
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
            got += len(chunk)
            state['progress'] = int(got * 100 / WHISPER_MODEL['size'])
    state['model'] = 'verifying'
    if tmp.stat().st_size != WHISPER_MODEL['size'] or _sha256(tmp) != WHISPER_MODEL['sha256']:
        tmp.unlink(missing_ok=True)
        state['model'] = 'idle'
        raise RuntimeError('음성 변환 모델 파일이 손상되었습니다. 잠시 후 다시 받습니다.')
    os.replace(tmp, p)
    state['model'] = 'ready'
    return p


VOCAB = 'BYD 자동차 영업 상담 통화. 아토3, 씰, 씰라이언7, 돌핀, 시승, 계약, 출고, 보조금, 충전기, 할부, 리스, 보험.'


def transcribe(audio):
    if not WHISPER_CLI.exists():
        raise RuntimeError('음성 변환 프로그램이 없습니다. CRM을 최신 버전으로 설치하세요.')
    model = ensure_model()
    with tempfile.TemporaryDirectory(prefix='byd-stt-') as tmp:
        wav = Path(tmp) / 'a.wav'
        subprocess.run(['/usr/bin/afconvert', '-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', str(audio), str(wav)],
                       check=True, capture_output=True, timeout=600)
        out = Path(tmp) / 'out'
        subprocess.run(['/usr/bin/nice', '-n', '10', str(WHISPER_CLI), '-m', str(model), '-l', 'ko', '-t', '4', '-np',
                        '--prompt', VOCAB, '-otxt', '-of', str(out), '-f', str(wav)],
                       check=True, capture_output=True, timeout=3600)
        text = (out.with_suffix('.txt')).read_text(errors='replace')
    lines = [x.strip() for x in text.splitlines() if x.strip()]
    return '\n'.join(lines)[:60000]


# ---------- masking and summary ----------

def _names(db, customer_id):
    names = set()
    if customer_id:
        r = db.execute("SELECT data FROM records WHERE id=? AND kind='customer'", (customer_id,)).fetchone()
        if r:
            d = json.loads(r[0])
            names.add(str(d.get('name') or '').strip())
            for x in d.get('related') or []:
                names.add(str(x.get('name') or '').strip())
        for r in db.execute("SELECT data FROM records WHERE kind='contract' AND customer_id=? AND deleted_at IS NULL", (customer_id,)):
            for x in json.loads(r[0]).get('parties') or []:
                names.add(str(x.get('name') or '').strip())
    return {n for n in names if len(n) >= 2}


def mask(text, names):
    for n in sorted(names, key=len, reverse=True):
        text = text.replace(n, '[고객]')
        if len(n) == 3:                      # 김민지 → also 민지
            text = text.replace(n[1:], '[고객]')
    text = re.sub(r'(?<!\d)(?:\d[\s\-.]?){7,}\d(?!\d)', '[번호]', text)
    text = re.sub(r'[\w.+-]+@[\w-]+\.[\w.]+', '[이메일]', text)
    return text


SYSTEM = (
    'You summarize phone calls for a car salesperson at a BYD dealership in Korea. '
    'The input is an automatic speech-to-text transcript in Korean of one call between the salesperson and a customer or prospect; '
    'it has recognition errors and no speaker labels, so infer who is speaking from context. '
    'Names and numbers were replaced with [고객] and [번호]. Write in natural Korean, polite plain style (~함/~요청 형태의 짧은 메모체).\n'
    'summary: 3 to 5 short lines a salesperson can scan in seconds: what the customer wanted, facts that matter for the sale '
    '(model, trim, color, budget, financing, trade-in, delivery timing, charging, insurance, complaints), and what was agreed. '
    'Leave out greetings and small talk. If the call is not about cars or the dealership (personal, spam, wrong number), '
    'give one line saying so.\n'
    'next_action: the one follow-up the salesperson promised or should do, with a date if one was said; empty string if none.\n'
    'consult: true if this is a sales, purchase, delivery or after-sales conversation with a customer or prospect.\n'
    'interest: the BYD model the customer is interested in or drives (e.g. 아토3, 씰, 씰라이언7, 돌핀), empty string if unclear.'
)

SCHEMA_OUT = {
    'type': 'object',
    'properties': {
        'summary': {'type': 'array', 'items': {'type': 'string'}},
        'next_action': {'type': 'string'},
        'consult': {'type': 'boolean'},
        'interest': {'type': 'string'},
    },
    'required': ['summary', 'next_action', 'consult', 'interest'],
    'additionalProperties': False,
}


class Refused(Exception):
    pass


def summarize(transcript, meta):
    client = _client()
    response = client.beta.messages.create(
        model=MODEL,
        max_tokens=4000,
        betas=['server-side-fallback-2026-07-01'],
        fallbacks='default',                      # a declined request is retried on Anthropic's recommended model
        output_config={'effort': 'low', 'format': {'type': 'json_schema', 'schema': SCHEMA_OUT}},
        system=SYSTEM,
        messages=[{'role': 'user', 'content': f'{meta}\n\n<transcript>\n{transcript}\n</transcript>'}],
    )
    if response.stop_reason == 'refusal':
        raise Refused('요약이 거절되었습니다.')
    if response.stop_reason == 'max_tokens':
        raise RuntimeError('요약이 너무 길어 중단되었습니다.')
    text = next((b.text for b in response.content if b.type == 'text'), '')
    data = json.loads(text)
    lines = [str(x).strip().lstrip('-•· ').strip() for x in data.get('summary') or [] if str(x).strip()][:6]
    return {'summary': '\n'.join(lines), 'next_action': str(data.get('next_action') or '').strip()[:300],
            'consult': bool(data.get('consult')), 'interest': str(data.get('interest') or '').strip()[:40]}


def _local_time(at):
    try:
        from zoneinfo import ZoneInfo
        return datetime.fromisoformat(at.replace('Z', '+00:00')).astimezone(ZoneInfo('Asia/Seoul'))
    except Exception:
        return None


def _set(rid, **fields):
    fields['updated_at'] = now()
    cols = ','.join(f'{k}=?' for k in fields)
    with connect() as db:
        db.execute(f'UPDATE call_summaries SET {cols} WHERE id=?', (*fields.values(), rid))


def _timeline(store_lock, row, result):
    t = _local_time(row['at'])
    when = t.strftime('%m/%d %H:%M') if t else ''
    kind = '받은 전화' if row['direction'] == 'in' else '건 전화'
    mins = max(1, round((row['duration'] or 0) / 60))
    text = f"통화 요약 ({when} {kind} {mins}분): " + ' / '.join(x for x in result['summary'].splitlines() if x.strip())
    if result['next_action']:
        text += f" → 할 일: {result['next_action']}"
    with store_lock, connect() as db:
        if db.execute("SELECT 1 FROM records WHERE id=? AND kind='customer' AND deleted_at IS NULL", (row['customer_id'],)).fetchone():
            activity(db, row['customer_id'], text)


def _today_count():
    start = datetime.now(timezone.utc) - timedelta(hours=24)
    with connect() as db:
        return db.execute("SELECT COUNT(*) FROM call_summaries WHERE status='done' AND updated_at>=?", (start.isoformat(),)).fetchone()[0]


def process_one(store_lock):
    """Transcribe one queued recording, or summarize one transcribed call. Returns False when idle."""
    with connect() as db:
        row = db.execute("SELECT * FROM call_summaries WHERE status='queued' ORDER BY at DESC LIMIT 1").fetchone()
        if not row:
            row = db.execute("SELECT * FROM call_summaries WHERE status='transcribed' ORDER BY at DESC LIMIT 1").fetchone()
    if not row:
        return False
    row = dict(row)
    if row['status'] == 'queued':
        audio = INBOX / (row['file'] or '')
        if not row['file'] or not audio.exists():
            _set(row['id'], status='failed', error='녹음 파일이 없습니다.', file=None)
            return True
        _set(row['id'], status='transcribing')
        try:
            text = transcribe(audio)
        except subprocess.CalledProcessError:
            _set(row['id'], status='failed', error='음성을 글자로 바꾸지 못했습니다.')
            audio.unlink(missing_ok=True)
            _set(row['id'], file=None)
            return True
        except Exception:
            _set(row['id'], status='queued')
            raise
        audio.unlink(missing_ok=True)
        if len(re.sub(r'\W', '', text)) < 15:
            _set(row['id'], status='no_speech', transcript=text, file=None)
            return True
        _set(row['id'], status='transcribed', transcript=text, file=None)
        row['transcript'] = text
    if not has_key():
        _set(row['id'], status='failed', error='Claude API 키가 없습니다.')
        return True
    if _today_count() >= DAILY_LIMIT:
        return False                                    # resume tomorrow
    _set(row['id'], status='summarizing')
    with connect() as db:
        names = _names(db, row['customer_id'])
    t = _local_time(row['at'])
    meta = f"통화: {'고객이 건 전화' if row['direction'] == 'in' else '영업사원이 건 전화'}, 약 {max(1, round((row['duration'] or 0) / 60))}분" + \
           (f", {t.strftime('%Y-%m-%d (%a)')}" if t else '')
    import anthropic
    try:
        result = summarize(mask(row['transcript'], names), meta)
    except Refused as e:
        _set(row['id'], status='failed', error=str(e))
        return True
    except anthropic.AuthenticationError:
        _set(row['id'], status='transcribed')
        state['error'] = 'Claude API 키가 맞지 않습니다. 설정에서 키를 다시 저장하세요.'
        return False
    except (anthropic.RateLimitError, anthropic.APIConnectionError, anthropic.InternalServerError):
        _set(row['id'], status='transcribed')
        return False
    except anthropic.BadRequestError as e:
        msg = str(getattr(e, 'message', '') or '')
        if 'credit' in msg.lower() or 'billing' in msg.lower():
            _set(row['id'], status='transcribed')
            state['error'] = 'Claude 크레딧이 부족합니다. Console에서 충전하세요.'
            return False
        _set(row['id'], status='failed', error='요약 요청이 거절되었습니다.')
        return True
    except (json.JSONDecodeError, RuntimeError) as e:
        _set(row['id'], status='failed', error=str(e)[:200] if isinstance(e, RuntimeError) else '요약 형식 오류')
        return True
    state['error'] = None
    _set(row['id'], status='done', error=None, summary=result['summary'], next_action=result['next_action'],
         consult=1 if result['consult'] else 0, interest=result['interest'])
    if row['customer_id']:
        _timeline(store_lock, row, result)
    return True


def worker(store_lock, stop=None):
    while not (stop and stop.is_set()):
        try:
            busy = active() and process_one(store_lock)
            state['busy'] = bool(busy)
        except Exception as e:
            state['busy'] = False
            state['error'] = str(e)[:200] if isinstance(e, RuntimeError) else f'통화 요약 처리 오류 ({type(e).__name__})'
            print('통화 요약 처리 오류:', type(e).__name__, flush=True)
            _wake.wait(300)
            _wake.clear()
            continue
        if not busy:
            _wake.wait(600)
            _wake.clear()


def start(store_lock):
    if _started['thread']:
        return
    ensure_schema()
    with connect() as db:   # an interrupted run leaves rows mid-step
        db.execute("UPDATE call_summaries SET status='queued' WHERE status='transcribing'")
        db.execute("UPDATE call_summaries SET status='transcribed' WHERE status='summarizing'")
    t = threading.Thread(target=worker, args=(store_lock,), daemon=True)
    t.start()
    _started['thread'] = t


def claim(number, customer_id, store_lock=None):
    """A number was registered as a customer: attach its summaries and put them on the timeline."""
    with connect() as db:
        rows = [dict(r) for r in db.execute("SELECT * FROM call_summaries WHERE phone=? AND customer_id IS NULL", (number,))]
        db.execute('UPDATE call_summaries SET customer_id=? WHERE phone=? AND customer_id IS NULL', (customer_id, number))
    if store_lock is None:
        from .storage import LOCK as store_lock
    for r in rows:
        if r['status'] == 'done' and r['summary']:
            r['customer_id'] = customer_id
            _timeline(store_lock, r, {'summary': r['summary'], 'next_action': r['next_action'] or ''})


def status():
    with connect() as db:
        counts = {r[0]: r[1] for r in db.execute('SELECT status, COUNT(*) FROM call_summaries GROUP BY status')}
    cfg = _cfg()
    model = 'ready' if model_path().exists() and model_path().stat().st_size == WHISPER_MODEL['size'] else state['model']
    return {'has_key': has_key(), 'hint': key_hint(), 'enabled': cfg['enabled'], 'days': cfg['days'],
            'model': model, 'progress': state['progress'], 'busy': state['busy'], 'error': state['error'],
            'counts': counts, 'stt_ready': WHISPER_CLI.exists()}


def by_source(device_source_pairs):
    if not device_source_pairs:
        return {}
    with connect() as db:
        out = {}
        for dev, src in device_source_pairs:
            r = db.execute('SELECT status, summary, next_action FROM call_summaries WHERE device_id=? AND source_id=?', (dev, src)).fetchone()
            if r:
                out[(dev, src)] = dict(r)
        return out


def for_phones(numbers):
    with connect() as db:
        out = {}
        for n in numbers:
            r = db.execute("SELECT summary, interest, consult, at FROM call_summaries WHERE phone=? AND status='done' ORDER BY at DESC LIMIT 1", (n,)).fetchone()
            if r:
                out[n] = dict(r)
        return out


SHOWN = ('queued', 'transcribing', 'transcribed', 'summarizing', 'done', 'failed', 'no_speech')


def _row(r):
    return {k: r[k] for k in ('at', 'direction', 'duration', 'status', 'summary', 'next_action', 'interest', 'consult', 'error')}


def list_view():
    """The call-summary menu: likely-consultation numbers with their summaries, and recent customer summaries."""
    from .mobile import unknown_list
    likely = [u for u in unknown_list() if u['likely']]
    marks = ','.join('?' * len(SHOWN))
    with connect() as db:
        for u in likely:
            u['summaries'] = [_row(r) for r in db.execute(
                f'SELECT * FROM call_summaries WHERE phone=? AND customer_id IS NULL AND status IN ({marks}) ORDER BY at DESC',
                (u['phone'], *SHOWN))]
        names = {}
        for r in db.execute("SELECT id, data FROM records WHERE kind='customer' AND deleted_at IS NULL"):
            names[r[0]] = json.loads(r[1]).get('name') or ''
        customers = []
        for r in db.execute(
                f'SELECT * FROM call_summaries WHERE customer_id IS NOT NULL AND status IN ({marks}) ORDER BY at DESC LIMIT 300', SHOWN):
            if r['customer_id'] in names:
                customers.append({**_row(r), 'customer_id': r['customer_id'], 'name': names[r['customer_id']], 'phone': r['phone']})
    return {'likely': likely, 'customers': customers, 'status': status()}


def prune_before(cutoff):
    """Drop summaries (and any waiting audio) of non-customer calls before the cutoff."""
    with connect() as db:
        rows = db.execute('SELECT id, file FROM call_summaries WHERE customer_id IS NULL AND at<?', (cutoff,)).fetchall()
        for r in rows:
            if r['file']:
                (INBOX / r['file']).unlink(missing_ok=True)
        db.execute('DELETE FROM call_summaries WHERE customer_id IS NULL AND at<?', (cutoff,))
    return len(rows)
