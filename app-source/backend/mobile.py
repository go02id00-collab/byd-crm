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
            'id': c['id'], 'name': c.get('name', ''), 'phone': phone(c['phone']),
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
            'id': t['customer_id'], 'phone': party['phone'],
            'name': f"{party['name']} ({'·'.join(party.get('roles', []))} · {names[t['customer_id']]}님 계약)",
            'status': '출고' if t.get('status') == 'delivered' else '계약',
            'model': ' '.join(filter(None, [t.get('model', ''), t.get('trim', '')])),
            'last_consultation': last.get(t['customer_id'], ''), 'delivered_model': '',
        })
    return out


def _parties(contracts):
    """Co-owners, actual drivers and insurance holders recorded on live contracts."""
    for t in contracts:
        if t.get('status') in ('active', 'delivered'):
            for party in t.get('parties') or []:
                if phone(party.get('phone', '')):
                    yield {**party, 'phone': phone(party['phone'])}, t


def _party_index(db):
    index = {}
    for party, t in _parties(_records(db, 'contract')):
        for n in _variants(party['phone']):
            index.setdefault(n, t['customer_id'])
    return index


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
            else:
                cur = db.execute('INSERT OR IGNORE INTO unknown_contacts VALUES (?,?,?,?,?,?,?,?)',
                                 (uid(), device_id, source_id, channel, direction, number, at, now()))
                unknown += cur.rowcount
    return {'saved': saved, 'unknown': unknown, 'skipped': skipped}


def purge_unknown():
    limit = (datetime.now(timezone.utc) - timedelta(days=UNKNOWN_DAYS)).isoformat()
    with connect() as db:
        db.execute('DELETE FROM unknown_contacts WHERE created_at<?', (limit,))


def communications_for(customer_id, limit=300):
    with connect() as db:
        return [dict(r) for r in db.execute(
            'SELECT id,channel,direction,phone,at,duration,body FROM communications WHERE customer_id=? ORDER BY at DESC LIMIT ?',
            (customer_id, limit))]


def unknown_list():
    purge_unknown()
    with connect() as db:
        for r in db.execute('SELECT DISTINCT u.phone,p.customer_id FROM unknown_contacts u JOIN phones p ON p.phone=u.phone').fetchall():
            claim_unknown(r[0], r[1])
        rows = db.execute(
            'SELECT phone,COUNT(*) n,MAX(at) last,GROUP_CONCAT(DISTINCT channel) channels FROM unknown_contacts GROUP BY phone ORDER BY last DESC').fetchall()
        return [dict(r) for r in rows]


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
                       (uid(), r['device_id'], r['source_id'], customer_id, r['channel'], r['direction'], r['phone'], r['at'], None, None, now()))
        db.execute('DELETE FROM unknown_contacts WHERE phone=?', (number,))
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
                return self.send(404, {'error': '없는 요청입니다.'})
            except Exception as e:
                self.handle_error(e)

        def excluded(self):
            with connect() as db:
                return settings(db).get('mobile_excluded_numbers', [])

        def do_POST(self):
            try:
                path = urlsplit(self.path).path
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
