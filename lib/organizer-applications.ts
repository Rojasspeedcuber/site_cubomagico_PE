import { query, transaction, audit, camel } from './db.ts';
import { HttpError, type User } from './policy.ts';
import { parse, uuid } from './validation.ts';
import { z } from 'zod';

const decisionSchema=z.strictObject({
 status:z.enum(['APPROVED','REJECTED']),
 expectedRevision:z.number().int().positive(),
 reason:z.string().trim().max(1000).optional()
});
const fields='a.id,a.user_id,a.status,a.revision,a.reason,a.decided_by,a.created_at,a.decided_at';
export async function myOrganizerApplication(actor:User) {
 const [row]=await query(`SELECT ${fields} FROM organizer_applications a WHERE a.user_id=$1`,[actor.id]);
 return row ? camel(row) : null;
}
export async function requestOrganizerRole(actor:User) {
 return transaction(async db=>{
  const [user]=await query('SELECT role FROM users WHERE id=$1 FOR UPDATE',[actor.id],db);
  const [existing]=await query('SELECT id FROM organizer_applications WHERE user_id=$1',[actor.id],db);
  if(existing) throw new HttpError(409,'Você já enviou uma solicitação.');
  if(!user || user.role!=='COMPETITOR') throw new HttpError(403,'Somente competidores podem solicitar o papel de organizador.');
  const [row]=await query(`INSERT INTO organizer_applications(user_id) VALUES($1) ON CONFLICT (user_id) DO NOTHING RETURNING *`,[actor.id],db);
  if(!row) throw new HttpError(409,'Você já enviou uma solicitação.');
  await audit(db,actor.id,'ORGANIZER_APPLICATION_REQUESTED',row.id);
  return camel(row);
 });
}
export async function listOrganizerApplications() {
 return (await query(`SELECT ${fields},u.display_name,u.city FROM (
   SELECT * FROM organizer_applications WHERE status='PENDING'
   UNION ALL
   (SELECT * FROM organizer_applications WHERE status<>'PENDING' ORDER BY created_at DESC,id DESC LIMIT 500)
  ) a JOIN users u ON u.id=a.user_id ORDER BY CASE WHEN a.status='PENDING' THEN 0 ELSE 1 END,a.created_at DESC,a.id DESC`)).map(camel);
}
export async function decideOrganizerApplication(id:string, actor:User, payload:unknown) {
 parse(uuid,id);
 const data=parse(decisionSchema,payload);
 if(data.status==='REJECTED' && !data.reason) throw new HttpError(400,'Informe o motivo da rejeição.');
 return transaction(async db=>{
  // Serialize role changes against decisions; never trust a role captured before a competing request.
  const [reviewer]=await query('SELECT role FROM users WHERE id=$1 FOR UPDATE',[actor.id],db);
  if(reviewer?.role!=='ADMIN') throw new HttpError(403,'Acesso restrito a administradores.');
  const [application]=await query('SELECT user_id FROM organizer_applications WHERE id=$1',[id],db);
  if(!application) throw new HttpError(404,'Solicitação não encontrada.');
  const [candidate]=await query('SELECT role FROM users WHERE id=$1 FOR UPDATE',[application.user_id],db);
  const [current]=await query('SELECT * FROM organizer_applications WHERE id=$1 FOR UPDATE',[id],db);
  if(current.status!=='PENDING' || current.revision!==data.expectedRevision) throw new HttpError(409,'Solicitação já analisada ou desatualizada. Atualize a lista.');
  if(data.status==='APPROVED' && candidate?.role!=='COMPETITOR') throw new HttpError(409,'O papel do candidato mudou. Atualize a lista.');
  const [row]=await query('UPDATE organizer_applications SET status=$1,reason=$2,decided_by=$3,decided_at=clock_timestamp(),revision=revision+1 WHERE id=$4 RETURNING *',[data.status,data.status==='REJECTED'?data.reason:'',actor.id,id],db);
  if(data.status==='APPROVED') await query("UPDATE users SET role='ORGANIZER' WHERE id=$1",[current.user_id],db);
  await audit(db,actor.id,'ORGANIZER_APPLICATION_DECIDED',id,{userId:current.user_id,status:data.status,reason:row.reason});
  return camel(row);
 });
}
