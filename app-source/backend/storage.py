import json,sqlite3,zipfile,io,shutil,os,tempfile,threading
from pathlib import Path
from datetime import datetime
from xml.sax.saxutils import escape
from .database import DATA,connect,settings
from .sync import now
LOCK=threading.RLock()
def backup():
 with LOCK:
  with connect() as db:
   folder=Path(settings(db)['backup_path']).expanduser().resolve();folder.mkdir(parents=True,exist_ok=True)
   if folder==DATA/'files' or DATA/'files' in folder.parents:raise ValueError('첨부파일 폴더 안에는 백업을 저장할 수 없습니다.')
   filename=folder/('byd-'+datetime.now().strftime('%Y%m%d-%H%M%S-%f')+'.zip')
   with tempfile.TemporaryDirectory() as tmp:
    target=sqlite3.connect(Path(tmp)/'crm.sqlite3');db.backup(target);target.close()
    with zipfile.ZipFile(str(filename)+'.tmp','w',zipfile.ZIP_DEFLATED) as z:
     z.write(Path(tmp)/'crm.sqlite3','crm.sqlite3')
     for p in (DATA/'files').iterdir():
      if p.is_file():z.write(p,'files/'+p.name)
     z.writestr('manifest.json',json.dumps({'app':'BYD CRM','format':1,'created_at':now()}))
   os.replace(str(filename)+'.tmp',filename)
   db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',('last_backup',json.dumps(now())))
  return filename

def restore(content):
 with LOCK:
  with tempfile.TemporaryDirectory(dir=DATA) as tmp:
   target=Path(tmp)
   with zipfile.ZipFile(io.BytesIO(content)) as z:
    if sum(x.file_size for x in z.infolist())>2*1024**3:raise ValueError('백업 크기가 제한을 초과합니다.')
    manifest=json.loads(z.read('manifest.json'))
    if manifest.get('app')!='BYD CRM' or manifest.get('format')!=1:raise ValueError('BYD CRM 백업 파일이 아닙니다.')
    for item in z.infolist():
     dest=(target/item.filename).resolve()
     if target.resolve() not in dest.parents:raise ValueError('안전하지 않은 백업 경로입니다.')
     if item.filename not in ['crm.sqlite3','manifest.json'] and not item.filename.startswith('files/'):raise ValueError('잘못된 백업 내용입니다.')
    z.extractall(target)
   test=sqlite3.connect(target/'crm.sqlite3')
   if test.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise ValueError('손상된 데이터베이스입니다.')
   for table in ['records','phones','settings','operations','files','changes']:test.execute('SELECT 1 FROM '+table+' LIMIT 1')
   test.close();before=backup()
   with connect() as db:db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
   for suffix in ['-wal','-shm']:(DATA/('crm.sqlite3'+suffix)).unlink(missing_ok=True)
   os.replace(target/'crm.sqlite3',DATA/'crm.sqlite3')
   old=DATA/'files-before-restore';shutil.rmtree(old,ignore_errors=True)
   (DATA/'files').rename(old)
   if (target/'files').exists():(target/'files').rename(DATA/'files')
   else:(DATA/'files').mkdir()
   shutil.rmtree(old)
   # A restored database is a new sync generation; old device queues must be reviewed.
   with connect() as db:
    import uuid
    db.execute('INSERT OR REPLACE INTO settings VALUES (?,?)',('sync_generation',json.dumps(str(uuid.uuid4()))))
   return before

def xlsx():
 with connect() as db:records=[json.loads(r[0]) for r in db.execute('SELECT data FROM records')]
 columns={'customer':['id','name','phone','email','birth_date','gender','region','address','source','sns','registration_date','system_created_at','memo','custom_consultation_checks','consultation_checklist','created_at','deleted_at'], 'case':['id','customer_id','model','trim','model2','trim2','color','purchase_method','purchase_date','purchase_timing','status'], 'consultation':['id','customer_id','case_id','number','date','content','test_drive','test_model','quote','consultation_checks','followup_content','followup_date','followup_time','created_at','deleted_at'], 'contract':['id','customer_id','case_id','model','trim','color','purchase_method','price','vin','plate','contract_date','status','delivery_date','ownership','cancel_date','cancel_reason','sale_date','sale_method','sale_content','checklist','expected_registration','expected_delivery','discount','net_price','registrant_type','registrant_name','registrant_phone','registrant_email','registrant_address','business_number','corporation_number','contract_memo','contract_progress','contract_check_items','archived_contract_checks'], 'activity':['id','customer_id','case_id','date','content','contract_id','contract_note','deleted_at'],'schedule':['id','customer_id','case_id','date','time','content','target','completed','completed_at','google_status','consultation_id','contract_id','contract_note_id','contract_milestone','google_event_key'],'aftercare':['id','customer_id','contract_id','date','content']}
 names=['고객','구매건','상담','계약출고','타임라인','일정','사후관리'];out=io.BytesIO()
 with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
  z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+''.join(f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' for i in range(1,8))+'</Types>')
  z.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
  z.writestr('xl/workbook.xml','<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'+''.join(f'<sheet name="{name}" sheetId="{i}" r:id="rId{i}"/>' for i,name in enumerate(names,1))+'</sheets></workbook>')
  z.writestr('xl/_rels/workbook.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+''.join(f'<Relationship Id="rId{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i}.xml"/>' for i in range(1,8))+'</Relationships>')
  for i,(kind,cols) in enumerate(columns.items(),1):
   rows=[cols]+[[r.get(c,'') for c in cols] for r in records if r['kind']==kind]
   xml='<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
   for row in rows:
    xml+='<row>'+''.join('<c t="inlineStr"><is><t xml:space="preserve">'+escape(json.dumps(v,ensure_ascii=False) if isinstance(v,(dict,list)) else str(v))+'</t></is></c>' for v in row)+'</row>'
   z.writestr(f'xl/worksheets/sheet{i}.xml',xml+'</sheetData></worksheet>')
 return out.getvalue()
