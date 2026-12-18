"""Texts waiting to go out from the phone.

Messages are written on the Mac (or added for the user from a conversation) and
put here. The phone fetches them on sync and shows them; nothing is sent until the
user taps send on the phone. The phone reports each result back.
"""
import json
from .database import connect
from .sync import now, uid, phone

SCHEMA = """
CREATE TABLE IF NOT EXISTS sms_outbox (
  id TEXT PRIMARY KEY, customer_id TEXT, name TEXT NOT NULL, phone TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL, error TEXT, created_at TEXT NOT NULL, sent_at TEXT);
"""


def ensure_schema():
    with connect() as db:
        db.executescript(SCHEMA)


def _customer(db, who):
    """Find one live customer by id or exact name."""
    rows = [r for r in db.execute("SELECT id, data FROM records WHERE kind='customer' AND deleted_at IS NULL")]
    hits = [r for r in rows if r[0] == who] or [r for r in rows if (json.loads(r[1]).get('name') or '').strip() == str(who).strip()]
    if len(hits) != 1:
        raise ValueError(f'고객을 하나로 찾지 못했습니다: {who} ({len(hits)}명)')
    d = json.loads(hits[0][1])
    if not d.get('phone'):
        raise ValueError(f'{d.get("name")} 고객의 전화번호가 없습니다.')
    return hits[0][0], d.get('name') or '', phone(d['phone'])


def add(who, body):
    body = str(body or '').strip()
    if not body or len(body) > 2000:
        raise ValueError('문자 내용을 확인하세요.')
    ensure_schema()
    with connect() as db:
        cid, name, number = _customer(db, who)
        rid = uid()
        db.execute("INSERT INTO sms_outbox VALUES (?,?,?,?,?,'queued',NULL,?,NULL)", (rid, cid, name, number, body, now()))
    return {'id': rid, 'name': name, 'phone_tail': number[-4:]}


def pending():
    ensure_schema()
    with connect() as db:
        return [dict(r) for r in db.execute(
            "SELECT id, customer_id, name, phone, body, created_at FROM sms_outbox WHERE status='queued' ORDER BY created_at")]


def result(rid, ok, error=None):
    with connect() as db:
        n = db.execute("UPDATE sms_outbox SET status=?, error=?, sent_at=? WHERE id=? AND status='queued'",
                       ('sent' if ok else ('cancelled' if error == 'cancelled' else 'failed'),
                        None if ok else str(error or '')[:200], now(), str(rid)[:40])).rowcount
    return {'ok': True, 'updated': n}


def listing(limit=200):
    ensure_schema()
    with connect() as db:
        return [dict(r) for r in db.execute('SELECT * FROM sms_outbox ORDER BY created_at DESC LIMIT ?', (limit,))]
