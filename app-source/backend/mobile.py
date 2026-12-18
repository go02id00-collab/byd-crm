"""Phone link: a separate LAN listener for the personal Android app.

The desktop UI API stays on 127.0.0.1 with its cookie. This module serves only
/m/* on its own port, authenticated by per-device bearer tokens issued through a
short-lived pairing code shown in the CRM settings screen. Only calls and texts
with numbers that belong to CRM customers are stored; other numbers keep just
number, time and kind for seven days so they can be registered or dismissed.
"""
import hashlib, json, secrets, socket, ssl, subprocess, threading, time, uuid
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs
from .database import DATA, connect, settings
from .sync import phone, now, uid, activity, DomainError

PORT = 8766
MAX_BODY = 2 * 1024 * 1024
MAX_ITEMS = 500
UNKNOWN_DAYS = 7
CHANNELS = {'call', 'sms', 'mms'}
DIRECTIONS = {'in', 'out', 'missed', 'rejected'}
LOCK = threading.Lock()
_pairing = {'code': None, 'expires': 0.0, 'failures': 0}


def _hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def lan_addresses():
    found = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('10.255.255.255', 1))  # no packet is sent; picks the LAN interface
        found.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            found.add(info[4][0])
    except OSError:
        pass
    return sorted(a for a in found if not a.startswith('127.'))


def start_pairing():
    with LOCK:
        _pairing.update(code=f'{secrets.randbelow(10**6):06d}', expires=time.time() + 600, failures=0)
        return {'code': _pairing['code'], 'expires_in': 600}


def pair(code, name):
    with LOCK:
        valid = _pairing['code'] and time.time() < _pairing['expires']
        if not valid:
            raise DomainError('연결 코드가 없거나 만료되었습니다. CRM 설정에서 새 코드를 받으세요.', 403)
        if not isinstance(code, str) or not secrets.compare_digest(code.strip(), _pairing['code']):
            _pairing['failures'] += 1
            if _pairing['failures'] >= 5:
                _pairing.update(code=None, expires=0)
            raise DomainError('연결 코드가 맞지 않습니다.', 403)
        _pairing.update(code=None, expires=0)
    token = secrets.token_urlsafe(32)
    device = {'id': uid(), 'name': (str(name or '휴대폰').strip() or '휴대폰')[:60]}
    with connect() as db:
        db.execute('INSERT INTO mobile_devices(id,name,token_hash,created_at) VALUES (?,?,?,?)',
                   (device['id'], device['name'], _hash(token), now()))
    return {'device_id': device['id'], 'token': token, 'server_id': server_id()}


def server_id():
    with connect() as db:
        row = db.execute("SELECT value FROM settings WHERE key='mobile_server_id'").fetchone()
        if row:
            return json.loads(row[0])
        sid = uid()
        db.execute('INSERT INTO settings VALUES (?,?)', ('mobile_server_id', json.dumps(sid)))
        return sid


def device_for(token):
    if not token:
        return None
    with connect() as db:
        row = db.execute('SELECT id,name FROM mobile_devices WHERE token_hash=? AND revoked_at IS NULL',
                         (_hash(token),)).fetchone()
        if row:
            db.execute('UPDATE mobile_devices SET last_seen=? WHERE id=?', (now(), row['id']))
        return dict(row) if row else None


def devices():
    with connect() as db:
        return [dict(r) for r in db.execute(
            'SELECT id,name,created_at,last_seen FROM mobile_devices WHERE revoked_at IS NULL ORDER BY created_at')]


def revoke(device_id):
    with connect() as db:
        db.execute('UPDATE mobile_devices SET revoked_at=? WHERE id=?', (now(), device_id))


def _records(db, kind):
    return [json.loads(r[0]) for r in db.execute(
        'SELECT data FROM records WHERE kind=? AND deleted_at IS NULL', (kind,))]


def contacts():
    """Minimal customer copy for caller ID: no memos, consultations or contracts."""
    with connect() as db:
        customers = [c for c in _records(db, 'customer') if c.get('phone')]
        cases = {}
        for c in _records(db, 'case'):
            if c.get('interest_removed_at'):
                continue
            cases.setdefault(c['customer_id'], []).append(c)
        last = {}
        for n in _records(db, 'consultation'):
            cid = n.get('customer_id')
            if cid and n.get('date', '') > last.get(cid, ''):
                last[cid] = n['date']
        delivered = {}
        contracts = _records(db, 'contract')
        for t in contracts:
            if t.get('status') == 'delivered' and t.get('delivery_date'):
                delivered.setdefault(t['customer_id'], []).append(t)
    out = []
    for c in customers:
        own = sorted(cases.get(c['id'], []), key=lambda x: x.get('updated_at', ''), reverse=True)
        lead = own[0] if own else {}
        out.append({
            'id': c['id'], 'kind': 'customer', 'name': c.get('name', ''), 'phone': phone(c['phone']),
            'status': lead.get('status', ''), 'model': ' '.join(filter(None, [lead.get('model', ''), lead.get('trim', '')])),
            'last_consultation': last.get(c['id'], ''),
            'delivered_model': ' '.join(filter(None, [delivered[c['id']][-1].get('model', ''), delivered[c['id']][-1].get('trim', '')])) if c['id'] in delivered else '',
        })
    known = {x['phone'] for x in out}
    names = {c['id']: c.get('name', '') for c in customers}
    for party, t in _parties(contracts):
        if party['phone'] in known or t['customer_id'] not in names:
            continue
        known.add(party['phone'])
        out.append({
            'id': t['customer_id'], 'kind': 'party', 'phone': party['phone'],
            'name': f"{party['name']} ({'·'.join(party.get('roles', []))} · {names[t['customer_id']]}님 계약)",
            'status': '출고' if t.get('status') == 'delivered' else '계약',
            'model': ' '.join(filter(None, [t.get('model', ''), t.get('trim', '')])),
            'last_consultation': last.get(t['customer_id'], ''), 'delivered_model': '',
        })
    by_id = {c['id']: c for c in customers}
    for c in customers:
        for rel in c.get('related') or []:
            if not rel.get('phone') or rel['phone'] in known:
                continue
            known.add(rel['phone'])
            base = next(x for x in out if x['id'] == c['id'] and x['kind'] == 'customer')
            out.append({**base, 'kind': 'related', 'phone': rel['phone'],
                        'name': f"{rel['name']} ({c.get('name', '')} 고객 {rel.get('relation', '')})".replace(' )', ')')})
    return out


def _parties(contracts):
    """Co-owners, actual drivers and insurance holders recorded on live contracts."""
    for t in contracts:
        if t.get('status') in ('active', 'delivered'):
            for party in t.get('parties') or []:
                if phone(party.get('phone', '')):
                    yield {**party, 'phone': phone(party['phone'])}, t


def _party_index(db):
    """Numbers that belong to a customer without being the customer's own: contract parties, family."""
    index = {}
    for c in _records(db, 'customer'):
        for rel in c.get('related') or []:
            for n in _variants(phone(rel.get('phone', ''))):
                if n:
                    index.setdefault(n, c['id'])
    for party, t in _parties(_records(db, 'contract')):
        for n in _variants(party['phone']):
            index.setdefault(n, t['customer_id'])
    return index


# --- Contact-name hints: phone contacts named after a CRM customer, e.g. "김민지고객남편(김희건)".

MAX_HINTS = 3000


def store_hints(items):
    """The phone sends only contacts whose name contains a customer's name; the set replaces the last one."""
    if not isinstance(items, list) or len(items) > MAX_HINTS:
        raise ValueError('연락처 힌트 형식을 확인하세요.')
    rows = []
    for x in items:
        if not isinstance(x, dict):
            raise ValueError('연락처 힌트 형식을 확인하세요.')
        number, name = phone(x.get('number')), str(x.get('contact_name', '')).strip()[:100]
        ids = [str(i)[:100] for i in (x.get('customer_ids') or [])][:5]
        if 9 <= len(number) <= 20 and name and ids:
            if number.startswith('82') and len(number) >= 11:
                number = '0' + number[2:]
            rows.append((number, name, json.dumps(ids), now()))
    with connect() as db:
        db.execute('DELETE FROM contact_hints')
        db.executemany('INSERT OR REPLACE INTO contact_hints VALUES (?,?,?,?)', rows)
    return {'hints': len(rows)}


def parse_hint(contact_name, customer_name):
    """'김민지고객남편(김희건)' + '김민지' -> ('남편', '김희건')."""
    rest = contact_name[contact_name.find(customer_name) + len(customer_name):] if customer_name in contact_name else contact_name
    person = ''
    if '(' in rest and ')' in rest.split('(', 1)[1]:
        person = rest.split('(', 1)[1].split(')', 1)[0].strip()
        rest = rest.split('(', 1)[0]
    relation = rest.strip()
    for word in ('고객님', '고객', '님'):
        if relation.startswith(word):
            relation = relation[len(word):].strip()
    return relation.strip(' -_·/'), person


def suggestions():
    with connect() as db:
        dismissed = set(settings(db).get('mobile_hint_dismissed', []))
        excluded = set(settings(db).get('mobile_excluded_numbers', []))
        owned = {r[0] for r in db.execute('SELECT phone FROM phones')} | set(_party_index(db))
        customers = {c['id']: c for c in _records(db, 'customer')}
        counts = {r[0]: (r[1], r[2]) for r in db.execute('SELECT phone,COUNT(*),MAX(at) FROM unknown_contacts GROUP BY phone')}
        hints = db.execute('SELECT * FROM contact_hints').fetchall()
    out = []
    for h in hints:
        number = h['phone']
        if number in owned or number in dismissed or number in excluded:
            continue
        candidates = []
        for cid in json.loads(h['customer_ids']):
            c = customers.get(cid)
            if c:
                relation, person = parse_hint(h['contact_name'], c.get('name', ''))
                candidates.append({'customer_id': cid, 'customer_name': c.get('name', ''), 'customer_phone': c.get('phone', ''),
                                   'relation': relation, 'person': person})
        if candidates:
            n, last = counts.get(number, (0, ''))
            out.append({'phone': number, 'contact_name': h['contact_name'], 'candidates': candidates, 'records': n, 'last': last or ''})
    out.sort(key=lambda x: (-x['records'], x['contact_name']))
    return out


def link_suggestion(number, customer_id, name, relation, apply_op):
    """Confirmed by the user: add the number to the customer's family list and move held records."""
    number = phone(number)
    name, relation = str(name or '').strip()[:80], str(relation or '').strip()[:40]
    with connect() as db:
        row = db.execute("SELECT data FROM records WHERE id=? AND kind='customer' AND deleted_at IS NULL", (customer_id,)).fetchone()
    if not row:
        raise DomainError('고객을 찾을 수 없습니다.', 404)
    c = json.loads(row[0])
    related = [dict(x) for x in c.get('related') or [] if x.get('phone') != number]
    related.append({'id': uid(), 'name': name or f"{c.get('name', '')} 고객 {relation}".strip(), 'phone': number, 'relation': relation})
    apply_op({'id': 'link-' + uuid.uuid4().hex, 'action': 'customer.update', 'version': c.get('version'),
              'data': {'id': customer_id, 'related': related}})
    return {'moved': claim_unknown(number, customer_id)}


def dismiss_suggestion(number):
    number = phone(number)
    with connect() as db:
        cfg = settings(db)
        values = list(dict.fromkeys(cfg.get('mobile_hint_dismissed', []) + [number]))[-3000:]
        db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)', ('mobile_hint_dismissed', json.dumps(values)))


def _clean(item):
    if not isinstance(item, dict):
        raise ValueError('기록 형식을 확인하세요.')
    source_id = str(item.get('source_id', ''))[:120]
    channel, direction = item.get('channel'), item.get('direction')
    number = phone(item.get('number'))
    if not source_id or channel not in CHANNELS or direction not in DIRECTIONS or not number or len(number) > 20:
        raise ValueError('기록 항목을 확인하세요.')
    at = datetime.fromisoformat(str(item.get('at', '')).replace('Z', '+00:00'))
    if at.tzinfo is None:
        raise ValueError('시간대가 없는 시각입니다.')
    duration = item.get('duration')
    duration = int(duration) if isinstance(duration, (int, float)) and 0 <= duration < 86400 else None
    body = item.get('body')
    body = str(body)[:5000] if body is not None and channel != 'call' else None
    return source_id, channel, direction, number, at.astimezone(timezone.utc).isoformat(), duration, body


def _variants(number):
    """Match +82 10-1234-5678 and 010-1234-5678 alike."""
    v = {number}
    if number.startswith('82') and len(number) >= 11:
        v.add('0' + number[2:])
    return v


def store_communications(device_id, items):
    if not isinstance(items, list) or len(items) > MAX_ITEMS:
        raise ValueError(f'한 번에 {MAX_ITEMS}건까지 보낼 수 있습니다.')
    saved = unknown = skipped = 0
    with connect() as db:
        excluded = set(settings(db).get('mobile_excluded_numbers', []))
        parties = None
        for raw in items:
            source_id, channel, direction, number, at, duration, body = _clean(raw)
            saved_contact = 1 if raw.get('saved_contact') is True else 0 if raw.get('saved_contact') is False else None
            if _variants(number) & excluded:
                skipped += 1
                continue
            row = None
            for n in sorted(_variants(number)):
                row = db.execute('SELECT customer_id FROM phones WHERE phone=?', (n,)).fetchone()
                if row:
                    number = n
                    break
            if not row:
                if parties is None:
                    parties = _party_index(db)
                for n in sorted(_variants(number)):
                    if n in parties:
                        row, number = (parties[n],), n
                        break
            if not row and number.startswith('82') and len(number) >= 11:
                number = '0' + number[2:]
            if row:
                cur = db.execute(
                    'INSERT OR IGNORE INTO communications VALUES (?,?,?,?,?,?,?,?,?,?,?)',
                    (uid(), device_id, source_id, row[0], channel, direction, number, at, duration, body, now()))
                saved += cur.rowcount
            elif saved_contact == 1:
                # Saved in the phone's contacts but not a customer: friends and family stay private.
                db.execute('DELETE FROM unknown_contacts WHERE phone=?', (number,))
                skipped += 1
            else:
                cur = db.execute(
                    'INSERT INTO unknown_contacts (id,device_id,source_id,channel,direction,phone,at,created_at,duration,saved_contact) '
                    'VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(device_id,source_id) DO UPDATE SET '
                    'duration=COALESCE(excluded.duration,duration), saved_contact=COALESCE(excluded.saved_contact,saved_contact)',
                    (uid(), device_id, source_id, channel, direction, number, at, now(), duration, saved_contact))
                unknown += cur.rowcount
    return {'saved': saved, 'unknown': unknown, 'skipped': skipped}


LIKELY_KEEP_DAYS = 60


def _likely_numbers(db):
    """Numbers not saved in the phone's contacts that look like a sales conversation:
    a call of a minute or more, two or more calls, or texts in both directions."""
    rows = db.execute(
        "SELECT phone, SUM(channel='call') calls, MAX(CASE WHEN channel='call' THEN COALESCE(duration,0) END) longest, "
        "SUM(channel='call' AND direction IN ('in','out') AND COALESCE(duration,0)>0) talked, "
        "SUM(channel='sms' AND direction='in') sms_in, SUM(channel='sms' AND direction='out') sms_out, "
        "MAX(COALESCE(saved_contact,0)) saved FROM unknown_contacts GROUP BY phone").fetchall()
    out = {}
    for r in rows:
        if r['saved']:
            continue
        reasons = []
        if (r['longest'] or 0) >= 60:
            reasons.append(f"최장 통화 {r['longest'] // 60}분")
        if (r['talked'] or 0) >= 2:
            reasons.append(f"통화 {r['talked']}회")
        if r['sms_in'] and r['sms_out']:
            reasons.append('문자 주고받음')
        if reasons:
            out[r['phone']] = reasons
    return out


def ensure_columns():
    from . import recordings, outbox
    recordings.ensure_schema()
    outbox.ensure_schema()
    with connect() as db:
        have = {r[1] for r in db.execute('PRAGMA table_info(unknown_contacts)')}
        for col, kind in (('duration', 'INTEGER'), ('saved_contact', 'INTEGER')):
            if col not in have:
                db.execute(f'ALTER TABLE unknown_contacts ADD COLUMN {col} {kind}')


def purge_unknown():
    now_ = datetime.now(timezone.utc)
    short = (now_ - timedelta(days=UNKNOWN_DAYS)).isoformat()
    long = (now_ - timedelta(days=LIKELY_KEEP_DAYS)).isoformat()
    with connect() as db:
        likely = set(_likely_numbers(db))
        db.execute('DELETE FROM unknown_contacts WHERE created_at<?', (long,))
        for number in [r[0] for r in db.execute('SELECT DISTINCT phone FROM unknown_contacts WHERE created_at<?', (short,))]:
            if number not in likely:
                db.execute('DELETE FROM unknown_contacts WHERE phone=? AND created_at<?', (number, short))


def communications_for(customer_id, limit=300):
    with connect() as db:
        return [dict(r) for r in db.execute(
            'SELECT c.id,c.channel,c.direction,c.phone,c.at,c.duration,c.body,s.status summary_status,s.summary,s.next_action '
            'FROM communications c LEFT JOIN call_summaries s ON s.device_id=c.device_id AND s.source_id=c.source_id '
            'WHERE c.customer_id=? ORDER BY c.at DESC LIMIT ?',
            (customer_id, limit))]


def unknown_list():
    purge_unknown()
    with connect() as db:
        for r in db.execute('SELECT DISTINCT u.phone,p.customer_id FROM unknown_contacts u JOIN phones p ON p.phone=u.phone').fetchall():
            claim_unknown(r[0], r[1])
        likely = _likely_numbers(db)
        rows = db.execute(
            'SELECT phone,COUNT(*) n,MAX(at) last,GROUP_CONCAT(DISTINCT channel) channels,MAX(COALESCE(saved_contact,0)) saved '
            'FROM unknown_contacts GROUP BY phone HAVING MAX(COALESCE(saved_contact,0))=0 ORDER BY last DESC').fetchall()
        from . import recordings
        summaries = recordings.for_phones([r['phone'] for r in rows if r['phone'] in likely])
        out = [{**dict(r), 'likely': likely.get(r['phone'], []), 'summary': summaries.get(r['phone'])} for r in rows]
        out.sort(key=lambda x: not x['likely'])  # stable: newest first within each group
        return out


def prune_likely_before(day):
    """Delete 'likely consultation' records dated before a day (YYYY-MM-DD, Korean time)."""
    from zoneinfo import ZoneInfo
    from . import recordings
    start = datetime.fromisoformat(str(day)[:10]).replace(tzinfo=ZoneInfo('Asia/Seoul'))
    cutoff = start.astimezone(timezone.utc).isoformat()
    with connect() as db:
        likely = list(_likely_numbers(db))
        removed = 0
        for number in likely:
            removed += db.execute('DELETE FROM unknown_contacts WHERE phone=? AND at<?', (number, cutoff)).rowcount
    recordings.ensure_schema()
    summaries = recordings.prune_before(cutoff)
    return {'removed': removed, 'numbers': len(likely), 'summaries': summaries}


def dismiss_unknown(number, exclude=False):
    number = phone(number)
    with connect() as db:
        db.execute('DELETE FROM unknown_contacts WHERE phone=?', (number,))
        if exclude:
            cfg = settings(db)
            values = list(dict.fromkeys(cfg.get('mobile_excluded_numbers', []) + [number]))[-2000:]
            db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)', ('mobile_excluded_numbers', json.dumps(values)))


def claim_unknown(number, customer_id):
    """After the number is registered as a customer, move its held records over."""
    number = phone(number)
    with connect() as db:
        rows = db.execute('SELECT * FROM unknown_contacts WHERE phone=?', (number,)).fetchall()
        for r in rows:
            db.execute('INSERT OR IGNORE INTO communications VALUES (?,?,?,?,?,?,?,?,?,?,?)',
                       (uid(), r['device_id'], r['source_id'], customer_id, r['channel'], r['direction'], r['phone'], r['at'], r['duration'], None, now()))
        db.execute('DELETE FROM unknown_contacts WHERE phone=?', (number,))
    from . import recordings
    recordings.ensure_schema()
    recordings.claim(number, customer_id)
    return len(rows)


def add_note(customer_id, text, store_lock):
    text = str(text or '').strip()[:2000]
    if not text:
        raise ValueError('메모를 입력하세요.')
    with store_lock, connect() as db:
        row = db.execute("SELECT 1 FROM records WHERE id=? AND kind='customer' AND deleted_at IS NULL", (customer_id,)).fetchone()
        if not row:
            raise DomainError('고객을 찾을 수 없습니다.', 404)
        activity(db, customer_id, '통화 메모 · ' + text)
    return {'ok': True}


def ensure_certificate():
    """Self-signed certificate for the LAN listener; the app pins it at pairing."""
    cert, key = DATA / 'mobile-cert.pem', DATA / 'mobile-key.pem'
    if not cert.exists() or not key.exists():
        subprocess.run(['/usr/bin/openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650',
                        '-subj', '/CN=BYD CRM phone link', '-keyout', str(key), '-out', str(cert)],
                       check=True, capture_output=True)
        key.chmod(0o600)
    return cert, key


def make_handler(store_lock, on_change=None):
    class MobileHandler(BaseHTTPRequestHandler):
        server_version = 'BYDCRM'
        sys_version = ''

        def log_message(self, fmt, *args):
            pass  # numbers and message text must not enter logs

        def send(self, status, body):
            data = json.dumps(body, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(data)

        def device(self):
            auth = self.headers.get('Authorization', '')
            return device_for(auth[7:].strip()) if auth.startswith('Bearer ') else None

        def body(self):
            size = int(self.headers.get('Content-Length', '0'))
            if size > MAX_BODY:
                raise ValueError('요청이 너무 큽니다.')
            return json.loads(self.rfile.read(size) or b'{}')

        def handle_error(self, e):
            if isinstance(e, DomainError):
                self.send(e.status, {'error': e.message})
            elif isinstance(e, (ValueError, KeyError, TypeError, json.JSONDecodeError)):
                self.send(400, {'error': str(e)[:200]})
            else:
                print('폰 연결 처리 오류:', type(e).__name__, flush=True)
                self.send(500, {'error': '처리하지 못했습니다.'})

        def do_GET(self):
            try:
                path = urlsplit(self.path).path
                if path == '/m/hello':
                    return self.send(200, {'app': 'BYD CRM', 'server_id': server_id()})
                d = self.device()
                if not d:
                    return self.send(401, {'error': '연결되지 않은 기기입니다.'})
                if path == '/m/contacts':
                    return self.send(200, {'contacts': contacts(), 'excluded': self.excluded()})
                if path == '/m/outbox':
                    from . import outbox
                    return self.send(200, {'items': outbox.pending()})
                if path == '/m/recordings/wanted':
                    from . import recordings
                    return self.send(200, recordings.wanted(d['id']))
                return self.send(404, {'error': '없는 요청입니다.'})
            except Exception as e:
                self.handle_error(e)

        def excluded(self):
            with connect() as db:
                return settings(db).get('mobile_excluded_numbers', [])

        def do_POST(self):
            try:
                path = urlsplit(self.path).path
                if path == '/m/recordings/upload':
                    d = self.device()
                    if not d:
                        return self.send(401, {'error': '연결되지 않은 기기입니다.'})
                    from . import recordings
                    size = int(self.headers.get('Content-Length', '0'))
                    return self.send(200, recordings.receive(d['id'], self.headers.get('X-Source-Id'), self.headers.get('X-Audio-Ext'),
                                                             size, self.rfile))
                body = self.body()
                if path == '/m/pair':
                    return self.send(200, pair(body.get('code'), body.get('device_name')))
                d = self.device()
                if not d:
                    return self.send(401, {'error': '연결되지 않은 기기입니다.'})
                if path == '/m/communications':
                    result = store_communications(d['id'], body.get('items'))
                    if on_change and result['saved']:
                        on_change()
                    return self.send(200, result)
                if path == '/m/diagnostics':
                    folders = body.get('recording_folders')
                    if not isinstance(folders, list) or len(folders) > 40:
                        raise ValueError('진단 정보 형식을 확인하세요.')
                    clean = [{'folder': str(x.get('folder', ''))[:200], 'count': int(x.get('count', 0)), 'newest': int(x.get('newest', 0))}
                             for x in folders if isinstance(x, dict)]
                    with connect() as db:
                        db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',
                                   ('mobile_recording_scan', json.dumps({'at': now(), 'folders': clean}, ensure_ascii=False)))
                    return self.send(200, {'ok': True})
                if path == '/m/outbox/result':
                    from . import outbox
                    return self.send(200, outbox.result(body.get('id'), body.get('ok') is True, body.get('error')))
                if path == '/m/recordings/missing':
                    from . import recordings
                    return self.send(200, recordings.missing(d['id'], body.get('source_ids')))
                if path == '/m/contact-hints':
                    return self.send(200, store_hints(body.get('items')))
                if path == '/m/notes':
                    return self.send(200, add_note(body.get('customer_id'), body.get('text'), store_lock))
                return self.send(404, {'error': '없는 요청입니다.'})
            except Exception as e:
                self.handle_error(e)

    return MobileHandler


class _TLSServer(ThreadingHTTPServer):
    """Handshake inside each request thread so one slow client cannot stall accept()."""
    daemon_threads = True
    context = None

    def finish_request(self, request, client_address):
        request.settimeout(20)
        if self.context:
            request = self.context.wrap_socket(request, server_side=True)
        super().finish_request(request, client_address)

    def handle_error(self, request, client_address):
        pass  # failed handshakes and dropped phones are normal on Wi-Fi


_listener = {'http': None}


def start(store_lock, on_change=None, port=PORT, use_tls=True):
    if _listener['http']:
        return _listener['http']
    http = _TLSServer(('0.0.0.0', port), make_handler(store_lock, on_change))
    if use_tls:
        cert, key = ensure_certificate()
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(cert, key)
        http.context = ctx
    threading.Thread(target=http.serve_forever, daemon=True).start()
    _listener['http'] = http
    return http


def stop():
    http, _listener['http'] = _listener['http'], None
    if http:
        http.shutdown()
        http.server_close()


def running():
    return _listener['http'] is not None


def certificate_fingerprint():
    cert = DATA / 'mobile-cert.pem'
    if not cert.exists():
        return ''
    der = ssl.PEM_cert_to_DER_cert(cert.read_text())
    return hashlib.sha256(der).hexdigest()
