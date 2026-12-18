import sqlite3, json, os
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get('BYD_DATA_DIR', ROOT / 'data')).expanduser().resolve()
CATALOG = json.loads((ROOT/'backend/vehicle_catalog.json').read_text())
DEFAULTS = {
 'models':list(CATALOG), 'model_trims':CATALOG, 'trims':[], 'colors':['화이트','블랙','그레이'],
 'consultation_routes':[], 'sources':['동대문전시장','월계전시장','전화','SNS','기타'],
 'sns':['홈페이지','블로그','인스타그램'], 'auto_backup':True, 'backup_path':str(DATA / 'backups')
}
class ManagedConnection(sqlite3.Connection):
    def __exit__(self,*args):
        try:return super().__exit__(*args)
        finally:self.close()

def connect():
    DATA.mkdir(parents=True,exist_ok=True)
    try:DATA.chmod(0o700)
    except OSError:pass
    db=sqlite3.connect(DATA/'crm.sqlite3',timeout=30,factory=ManagedConnection)
    db.row_factory=sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON')
    db.execute('PRAGMA journal_mode=WAL')
    return db

def initialize():
    with connect() as db:
        db.executescript((ROOT/'backend/schema.sql').read_text())
        for k,v in DEFAULTS.items():
            db.execute('INSERT OR IGNORE INTO settings VALUES (?,?)',(k,json.dumps(v,ensure_ascii=False)))
        if not db.execute("SELECT 1 FROM settings WHERE key='catalog_20260922'").fetchone():
            current=settings(db)
            models=list(dict.fromkeys(current['models']+list(CATALOG)))
            db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',('models',json.dumps(models,ensure_ascii=False)))
            db.execute('INSERT INTO settings VALUES (?,?)',('catalog_20260922','true'))
        if not db.execute("SELECT 1 FROM settings WHERE key='catalog_20261006_sealion6_awd'").fetchone():
            current=settings(db)
            trims=current.get('model_trims',{})
            trims['SEALION 6 DM-i']=list(dict.fromkeys(trims.get('SEALION 6 DM-i',[])+CATALOG['SEALION 6 DM-i']))
            db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',('model_trims',json.dumps(trims,ensure_ascii=False)))
            db.execute('INSERT INTO settings VALUES (?,?)',('catalog_20261006_sealion6_awd','true'))
    (DATA/'files').mkdir(exist_ok=True)

def settings(db):
    return {r['key']:json.loads(r['value']) for r in db.execute('SELECT * FROM settings')}
