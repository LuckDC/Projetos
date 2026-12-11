import { createHash } from 'node:crypto';
import { getWorkspace, transaction, useQuota } from './database.js';

const limit = 1_500_000;
const capacity = 30_000_000;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function registerTaskMedia(app, db) {
  db.exec(`CREATE TABLE IF NOT EXISTS task_images (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    id TEXT NOT NULL, bytes BLOB NOT NULL, digest TEXT NOT NULL, created INTEGER NOT NULL,
    PRIMARY KEY(account_id,id), UNIQUE(account_id,digest)
  )`);
  app.post('/api/task-images', (req,res) => {
    const uid = req.account.id;
    if (!useQuota(db,'task-image:'+uid,45,3600000)) return res.status(429).json({error:'Aguarde antes de anexar outras imagens.'});
    const raw=req.body?.jpeg;
    if(typeof raw!=='string'||raw.length>Math.ceil(limit/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(raw))
      return res.status(400).json({error:'A imagem não está no formato esperado.'});
    const bytes=Buffer.from(raw,'base64');
    if(bytes.length<12||bytes.length>limit||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||bytes.at(-2)!==255||bytes.at(-1)!==217)
      return res.status(400).json({error:'Escolha uma foto JPEG válida de até 1,5 MB.'});
    const digest=createHash('sha256').update(bytes).digest('hex');
    const id=transaction(db,()=>{
      const old=db.prepare('SELECT id FROM task_images WHERE account_id=? AND digest=?').get(uid,digest);
      if(old)return old.id;
      db.prepare(`DELETE FROM task_images WHERE account_id=? AND created<? AND NOT EXISTS (
        SELECT 1 FROM workspaces, json_each(payload,'$.tasks.tasks') AS task
        WHERE workspaces.account_id=task_images.account_id AND json_extract(task.value,'$.imageId')=task_images.id
      )`).run(uid,Date.now()-86400000);
      if(db.prepare('SELECT coalesce(sum(length(bytes)),0) AS used FROM task_images WHERE account_id=?').get(uid).used+bytes.length>capacity)return null;
      const id=crypto.randomUUID();
      db.prepare('INSERT INTO task_images VALUES (?,?,?,?,?)').run(uid,id,bytes,digest,Date.now());
      return id;
    });
    if(!id)return res.status(413).json({error:'Limite de fotos da conta atingido (30 MB).'});
    res.status(201).json({id});
  });
  app.get('/api/task-images/:id', (req,res) => {
    const {id}=req.params, account=req.account.id;
    if(!uuid.test(id)||!getWorkspace(db,account).state.tasks.tasks.some(task=>task.imageId===id))return res.sendStatus(404);
    const row=db.prepare('SELECT bytes FROM task_images WHERE account_id=? AND id=?').get(account,id);
    if(!row)return res.sendStatus(404);
    res.set({'Content-Type':'image/jpeg','Content-Disposition':'inline; filename="foto-tarefa.jpg"','Cross-Origin-Resource-Policy':'same-origin'});
    res.send(Buffer.from(row.bytes));
  });
}
