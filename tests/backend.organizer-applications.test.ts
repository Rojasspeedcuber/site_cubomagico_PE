import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { handleApi } from '../lib/api.ts';
import { query, pool } from '../lib/db.ts';
const origin=process.env.APP_URL || 'http://localhost:3000';
async function call(path:string,method='GET',data?:unknown,cookie?:string,requestOrigin=origin) {
 const response=await handleApi(new Request(`${origin}/api/${path}`,{method,headers:{origin:requestOrigin,...(cookie?{cookie}:{})},body:data===undefined?undefined:JSON.stringify(data)}));
 const result=await response.json();return {status:response.status,data:result.data,error:result.error,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
test('organizer application: single request, private status, authorized decisions, stale race, audit and role', {skip:!process.env.DATABASE_URL},async()=>{
 const ids:string[]=[];
 try {
  async function account(role='COMPETITOR') {
   const r=await call('auth/register','POST',{displayName:'Candidato teste',email:`app-${randomUUID()}@example.test`,password:'long-test-passphrase'});
   assert.equal(r.status,201);ids.push(r.data.id);
   if(role!=='COMPETITOR') await query('UPDATE users SET role=$1 WHERE id=$2',[role,r.data.id]);
   return {id:r.data.id,cookie:r.cookie!};
  }
  const candidate=await account(),other=await account(),organizer=await account('ORGANIZER'),admin=await account('ADMIN');
  assert.equal((await call('organizer-application','GET')).status,401);
  assert.equal((await call('organizer-application','POST',{},candidate.cookie,'https://attacker.example')).status,403);
  assert.equal((await call('organizer-application','POST',{},organizer.cookie)).status,403);
  assert.equal((await call('admin/organizer-applications','GET',undefined,organizer.cookie)).status,403);
  assert.equal((await call('organizer-application','GET',undefined,candidate.cookie)).data,null);
  const requests=await Promise.all([call('organizer-application','POST',{},candidate.cookie),call('organizer-application','POST',{},candidate.cookie)]);
  assert.deepEqual(requests.map(r=>r.status).sort(),[201,409]);
  const application=requests.find(r=>r.status===201)!.data;
  assert.equal(application.status,'PENDING');
  assert.equal((await call('session','GET',undefined,candidate.cookie)).data.role,'COMPETITOR');
  assert.equal((await call('organizer-application','GET',undefined,other.cookie)).data,null);
  const listing=await call('admin/organizer-applications','GET',undefined,admin.cookie);
  assert.equal(listing.status,200);
  assert.ok(listing.data.some((item:any)=>item.id===application.id && item.status==='PENDING' && item.displayName==='Candidato teste'));
  const endpoint=`admin/organizer-applications/${application.id}`;
  assert.equal((await call(endpoint,'PATCH',{status:'APPROVED',expectedRevision:1},organizer.cookie)).status,403);
  assert.equal((await call(endpoint,'PATCH',{status:'APPROVED',expectedRevision:1},candidate.cookie)).status,403);
  assert.equal((await call(endpoint,'PATCH',{status:'INVALID',expectedRevision:1},admin.cookie)).status,400);
  assert.equal((await call(endpoint,'PATCH',{status:'REJECTED',expectedRevision:1},admin.cookie)).status,400,'rejection needs reason');
  assert.equal((await call(`admin/organizer-applications/${randomUUID()}`,'PATCH',{status:'APPROVED',expectedRevision:1},admin.cookie)).status,404);
  const decisions=await Promise.all([
   call(endpoint,'PATCH',{status:'APPROVED',expectedRevision:application.revision},admin.cookie),
   call(endpoint,'PATCH',{status:'REJECTED',reason:'Não atende aos critérios.',expectedRevision:application.revision},admin.cookie)
  ]);
  assert.deepEqual(decisions.map(r=>r.status).sort(),[200,409]);
  const decided=(await call('organizer-application','GET',undefined,candidate.cookie)).data;
  assert.equal(decided.revision,2);
  assert.equal((await call(endpoint,'PATCH',{status:'APPROVED',expectedRevision:1},admin.cookie)).status,409);
  assert.equal((await call('organizer-application','POST',{},candidate.cookie)).status,409);
  assert.equal((await call('session','GET',undefined,candidate.cookie)).data.role,decided.status==='APPROVED'?'ORGANIZER':'COMPETITOR');
  assert.ok((await call('admin/organizer-applications','GET',undefined,admin.cookie)).data.some((item:any)=>item.id===application.id && item.status===decided.status));
  const actions=(await call('admin/audit','GET',undefined,admin.cookie)).data.filter((a:any)=>a.targetId===application.id);
  assert.equal(actions.filter((a:any)=>a.action==='ORGANIZER_APPLICATION_REQUESTED').length,1);
  assert.equal(actions.filter((a:any)=>a.action==='ORGANIZER_APPLICATION_DECIDED').length,1);
  const rejected=await account();
  const req=await call('organizer-application','POST',{},rejected.cookie);
  assert.equal((await call(`admin/organizer-applications/${req.data.id}`,'PATCH',{status:'REJECTED',reason:'  Falta experiência  ',expectedRevision:1},admin.cookie)).status,200);
  assert.equal((await call('organizer-application','GET',undefined,rejected.cookie)).data.reason,'Falta experiência');
  assert.equal((await call('session','GET',undefined,rejected.cookie)).data.role,'COMPETITOR');
  assert.equal((await call('organizer-application','POST',{},rejected.cookie)).status,409);
  const promoted=await account();
  const pending=await call('organizer-application','POST',{},promoted.cookie);
  await query("UPDATE users SET role='ORGANIZER' WHERE id=$1",[promoted.id]);
  assert.equal((await call(`admin/organizer-applications/${pending.data.id}`,'PATCH',{status:'APPROVED',expectedRevision:1},admin.cookie)).status,409);
  assert.equal((await call(`admin/organizer-applications/${pending.data.id}`,'PATCH',{status:'REJECTED',reason:'Papel alterado por outro administrador.',expectedRevision:1},admin.cookie)).status,200);
  assert.equal((await call('session','GET',undefined,promoted.cookie)).data.role,'ORGANIZER');
 } finally {if(ids.length) await query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);await pool.end();}
});
