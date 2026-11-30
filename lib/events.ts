import { z } from 'zod';
import { query, transaction, audit, camel, type Db } from './db.ts';
import { HttpError, canManage, assertWindow, authenticated, type User } from './policy.ts';
import { parse, parsePatch, uuid, eventSchema, eventPatchSchema, roundSchema, submissionSchema } from './validation.ts';
import { generateScrambles } from './scrambles.ts';
import { attemptCount, score, rankResults } from './scoring.ts';
import { formatsFor, PUZZLE_IDS, type Puzzle } from './modalities.ts';
import { enqueueNotification } from './notifications.ts';
const id = (value:string) => parse(uuid,value);
export const roundFields = 'id,event_id,name,puzzle,format,opens_at,closes_at,video_required,published,number,previous_round_id,advancement,multi_cube_count';
export async function eventRow(eventId:string,user:User|null,db?:Db,manage=false,lock=false) {
 const [event]=await query(`SELECT e.*,u.display_name AS organizer_name FROM events e JOIN users u ON e.owner_id=u.id WHERE e.id=$1${lock?' FOR UPDATE OF e':''}`,[id(eventId)],db);
 if(!event) throw new HttpError(404,'Evento não encontrado.');
 if(manage && !canManage(user,event.owner_id)) throw new HttpError(403,'Você não pode gerir este evento.');
 if(!manage && event.status==='DRAFT' && !canManage(user,event.owner_id)) throw new HttpError(404,'Evento não encontrado.');
 return event;
}
async function roundRow(eventId:string,roundId:string,db?:Db,lock=false) {
 const [round]=await query(`SELECT * FROM rounds WHERE event_id=$1 AND id=$2${lock?' FOR UPDATE':''}`,[eventId,id(roundId)],db);
 if(!round) throw new HttpError(404,'Rodada não encontrada.');
 return round;
}
async function dbNow(db:Db) { return (await query('SELECT clock_timestamp() AS now',[],db))[0].now as Date; }
async function rankedResults(round:any,db?:Db) {
 const rows=await query("SELECT s.id,s.user_id,u.display_name,s.attempts,s.status,s.average_cs,s.best_cs FROM submissions s JOIN users u ON u.id=s.user_id WHERE s.round_id=$1 AND s.status='APPROVED' ORDER BY s.created_at,s.id",[round.id],db);
 return rankResults<{id:string; userId:string; averageCs:number|null; bestCs:number|null}>(rows.map(camel),round.format);
}
async function publicResults(round:any) {
 if(!round.published) return [];
 return (await query(`SELECT s.id,s.user_id,u.display_name,s.attempts,s.status,s.average_cs,s.best_cs,s.published_rank AS rank
  FROM submissions s JOIN users u ON u.id=s.user_id WHERE s.round_id=$1 AND s.status='APPROVED'
  ORDER BY s.published_rank,s.created_at,s.id`,[round.id])).map(camel);
}
async function memberPuzzles(eventId:string,userId:string,db?:Db):Promise<Puzzle[]> {
 const rows=await query('SELECT puzzle FROM modality_registrations WHERE event_id=$1 AND user_id=$2',[eventId,userId],db);
 return PUZZLE_IDS.filter(puzzle=>rows.some(row=>row.puzzle===puzzle));
}
async function eventDto(event:any,user:User|null,detail=false) {
 const rounds=await query(`SELECT ${roundFields} FROM rounds WHERE event_id=$1 ORDER BY opens_at,id`,[event.id]);
 const [{count}]=await query('SELECT count(*)::integer AS count FROM participants WHERE event_id=$1',[event.id]);
 const dto:any={id:event.id,name:event.name,description:event.description,rules:event.rules,organizerName:event.organizer_name,registrationOpen:event.registration_open,registrationClose:event.registration_close,status:event.status,published:event.published,rounds:await Promise.all(rounds.map(async r=>({...camel(r),...(detail?{results:await publicResults(r)}:{})}))),participantCount:count};
 if(detail) dto.participants=(await query('SELECT u.id,u.display_name,u.city,u.wca_id FROM participants p JOIN users u ON u.id=p.user_id WHERE p.event_id=$1 ORDER BY u.display_name,u.id',[event.id])).map(camel);
 if(detail && user) {
  dto.myPuzzles=await memberPuzzles(event.id,user.id);
  if(dto.myPuzzles.length) {
   const missing=await query(`SELECT DISTINCT r.puzzle FROM rounds r WHERE r.event_id=$1 AND r.previous_round_id IS NULL
    AND r.puzzle=ANY($3::text[]) AND NOT EXISTS(SELECT 1 FROM registrations rg WHERE rg.round_id=r.id AND rg.user_id=$2)`,[event.id,user.id,dto.myPuzzles]);
   dto.incompletePuzzles=missing.map(row=>row.puzzle);
  }
 }
 if(canManage(user,event.owner_id)) dto.ownerId=event.owner_id;
 return dto;
}
export async function listEvents(user:User|null,manage=false) {
 if(manage) authenticated(user);
 const rows=await query(`SELECT e.*,u.display_name AS organizer_name FROM events e JOIN users u ON u.id=e.owner_id
 WHERE ${manage ? (user!.role==='ADMIN' ? 'TRUE' : "e.owner_id=$1 AND $2='ORGANIZER'") : "e.status<>'DRAFT' OR e.owner_id=$1 AND $2 IN ('ADMIN','ORGANIZER') OR $2='ADMIN'"}
 ORDER BY e.registration_open DESC,e.created_at DESC`,manage && user!.role==='ADMIN'?[]:[user?.id || null,user?.role || null]);
 return Promise.all(rows.map(e=>eventDto(e,user)));
}
export async function getEvent(eventId:string,user:User|null) { return eventDto(await eventRow(eventId,user),user,true); }
export async function getRound(eventId:string,roundId:string,user:User|null) {
 const event=await eventRow(eventId,user);
 const [round]=await query(`SELECT r.*, clock_timestamp() AS now,
  EXISTS(SELECT 1 FROM registrations rg WHERE rg.round_id=r.id AND rg.user_id=$3) AS eligible,
  EXISTS(SELECT 1 FROM modality_registrations m WHERE m.event_id=r.event_id AND m.puzzle=r.puzzle AND m.user_id=$3) AS signed_up,
  COALESCE(p.published,false) AS previous_published
  FROM rounds r LEFT JOIN rounds p ON p.id=r.previous_round_id WHERE r.event_id=$1 AND r.id=$2`,[event.id,id(roundId),user?.id ?? null]);
 if(!round) throw new HttpError(404,'Rodada não encontrada.');
 const dto:any=camel(Object.fromEntries(roundFields.split(',').map(k=>[k,round[k]])));
 dto.scrambles=[]; dto.mySubmission=null; dto.results=await publicResults(round); dto.videoRequest=null;
 dto.canSubmit=false;
 if(user) {
  dto.qualification=round.eligible?'ELIGIBLE':!round.signed_up || !round.previous_round_id?'NOT_REGISTERED':round.previous_published?'NOT_QUALIFIED':'AWAITING_RESULTS';
  if(round.eligible && event.status!=='DRAFT' && round.now>=round.opens_at) {
   dto.scrambles=round.scrambles;
   dto.canSubmit=event.status!=='CLOSED' && !round.published && round.now<round.closes_at;
  }
  const [submission]=await query('SELECT id,attempts,video_url,status,review_note FROM submissions WHERE round_id=$1 AND user_id=$2',[round.id,user.id]);
  const [request]=await query('SELECT message,created_at FROM video_requests WHERE round_id=$1 AND user_id=$2',[round.id,user.id]);
  dto.mySubmission=submission?camel(submission):null;
  dto.videoRequest=request?camel(request):null;
  if(dto.mySubmission && request) dto.mySubmission.videoRequest=dto.videoRequest;
 }
 return dto;
}
export async function createEvent(user:User,payload:unknown) {
 if(user.role==='COMPETITOR') throw new HttpError(403,'Acesso restrito a organizadores.');
 const data=parse(eventSchema,payload);
 if(new Date(data.registrationOpen)>=new Date(data.registrationClose)) throw new HttpError(400,'Período de inscrição inválido.');
 const event=await transaction(async db=>{
  const [row]=await query('INSERT INTO events(owner_id,name,description,rules,registration_open,registration_close) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[user.id,data.name,data.description,data.rules,data.registrationOpen,data.registrationClose],db);
  await audit(db,user.id,'EVENT_CREATED',row.id); return {...row,organizer_name:user.displayName};
 });
 return eventDto(event,user);
}
export async function updateEvent(eventId:string,user:User,payload:unknown) {
 const data=parsePatch(eventPatchSchema,payload);
 await transaction(async db=>{
  const event=await eventRow(eventId,user,db,true,true);
  const open=data.registrationOpen ?? event.registration_open, close=data.registrationClose ?? event.registration_close;
  if(new Date(open)>=new Date(close)) throw new HttpError(400,'Período de inscrição inválido.');
  if(event.published && data.status==='DRAFT') throw new HttpError(409,'Evento com resultados publicados não pode virar rascunho.');
  await query('UPDATE events SET name=$1,description=$2,rules=$3,registration_open=$4,registration_close=$5,status=$6 WHERE id=$7',[data.name??event.name,data.description??event.description,data.rules??event.rules,open,close,data.status??event.status,event.id],db);
  await audit(db,user.id,'EVENT_UPDATED',event.id,{fields:Object.keys(data)});
 });
 return getEvent(eventId,user);
}
export async function createRound(eventId:string,user:User,payload:unknown) {
 const data=parse(roundSchema,payload);
 if(new Date(data.opensAt)>=new Date(data.closesAt)) throw new HttpError(400,'Período de rodada inválido.');
 if(!formatsFor(data.puzzle).includes(data.format)) throw new HttpError(400,'Formato indisponível para esta modalidade.');
 return transaction(async db=>{
  const event=await eventRow(eventId,user,db,true,true);
  if(event.status==='CLOSED' || event.published) throw new HttpError(409,'Não é possível adicionar rodadas a este evento.');
  const [previous]=await query(`SELECT id,number,opens_at,closes_at FROM rounds
    WHERE event_id=$1 AND puzzle=$2 ORDER BY number DESC,opens_at DESC,id DESC LIMIT 1 FOR UPDATE`,[event.id,data.puzzle],db);
  const number=previous ? previous.number+1 : 1;
  if(number>4) throw new HttpError(400,'Cada modalidade pode ter até quatro rodadas.');
  if(previous && !data.advancement) throw new HttpError(400,'Defina o critério de avanço para a rodada subsequente.');
  if(!previous && data.advancement) throw new HttpError(400,'A primeira rodada não pode ter critério de avanço.');
  if(previous && new Date(data.opensAt)<new Date(previous.closes_at)) throw new HttpError(400,'A rodada subsequente deve começar após o encerramento da anterior.');
  // Do not surprise competitors with a new criterion after the preceding round begins.
  if(previous && (await dbNow(db))>=new Date(previous.opens_at)) throw new HttpError(409,'Defina a próxima rodada antes da abertura da rodada anterior.');
  const multiCubeCount=data.puzzle==='333mbf'?(data.multiCubeCount??2):2;
  const scrambles=await generateScrambles(data.puzzle,data.format,multiCubeCount);
  const [round]=await query(`INSERT INTO rounds(event_id,name,puzzle,format,opens_at,closes_at,video_required,scrambles,number,previous_round_id,advancement,multi_cube_count)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11::jsonb,$12) RETURNING ${roundFields}`,[event.id,data.name,data.puzzle,data.format,data.opensAt,data.closesAt,data.videoRequired,JSON.stringify(scrambles),number,previous?.id??null,data.advancement??null,multiCubeCount],db);
  await audit(db,user.id,'ROUND_CREATED',round.id,{eventId:event.id,puzzle:data.puzzle,format:data.format,number,advancement:data.advancement??null});
  return camel(round);
 });
}
export async function register(eventId:string,user:User,payload:unknown) {
 const distinct=(ids: string[])=>new Set(ids).size===ids.length;
 const byPuzzle=z.object({puzzles:z.array(z.enum(PUZZLE_IDS)).min(1).max(PUZZLE_IDS.length).refine(distinct,'Modalidades duplicadas.')}).strict();
 // Accept older cached clients only for first-round IDs, never for a qualifier-only round.
 const byRound=z.object({roundIds:z.array(uuid).min(1).max(100).refine(distinct,'Rodadas duplicadas.')}).strict();
 const data=typeof payload==='object' && payload!==null && 'roundIds' in payload?parse(byRound,payload):parse(byPuzzle,payload);
 return transaction(async db=>{
  const event=await eventRow(eventId,user,db,false,true);
  if(event.status!=='OPEN') throw new HttpError(403,'Inscrições não estão abertas.');
  assertWindow(event.registration_open,event.registration_close,await dbNow(db));
  let rounds:{id:string;puzzle:Puzzle}[];
  if('roundIds' in data) {
   rounds=await query('SELECT id,puzzle FROM rounds WHERE event_id=$1 AND id=ANY($2::uuid[]) AND previous_round_id IS NULL FOR UPDATE',[event.id,data.roundIds],db) as typeof rounds;
   if(rounds.length!==data.roundIds.length) throw new HttpError(400,'Escolha as modalidades oferecidas pelo campeonato.');
  } else {
   const roots=await query('SELECT id,puzzle FROM rounds WHERE event_id=$1 AND puzzle=ANY($2::text[]) AND previous_round_id IS NULL ORDER BY opens_at,id FOR UPDATE',[event.id,data.puzzles],db);
   if(new Set(roots.map(round=>round.puzzle)).size!==data.puzzles.length) throw new HttpError(400,'Modalidade não oferecida neste campeonato.');
   // Legacy standalone rounds of the same modality may still be offered in parallel.
   rounds=roots as typeof rounds;
  }
  const puzzles=[...new Set(rounds.map(r=>r.puzzle))];
  await query('INSERT INTO participants(event_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[event.id,user.id],db);
  await query(`INSERT INTO modality_registrations(event_id,user_id,puzzle)
    SELECT $1::uuid,$2::uuid,unnest($3::text[]) ON CONFLICT DO NOTHING`,[event.id,user.id,puzzles],db);
  await query(`INSERT INTO registrations(event_id,round_id,user_id)
    SELECT $1::uuid,unnest($2::uuid[]),$3::uuid ON CONFLICT DO NOTHING`,[event.id,rounds.map(r=>r.id),user.id],db);
  await audit(db,user.id,'EVENT_REGISTERED',event.id,{puzzles});
  return {registered:true,puzzles:await memberPuzzles(event.id,user.id,db)};
 });
}
export async function submit(eventId:string,roundId:string,user:User,payload:unknown) {
 const data=parse(submissionSchema,payload);
 return transaction(async db=>{
  const event=await eventRow(eventId,user,db,false,true);
  const round=await roundRow(event.id,roundId,db,true);
  if(event.status==='DRAFT' || event.status==='CLOSED' || round.published) throw new HttpError(403,'Envios indisponíveis.');
  assertWindow(round.opens_at,round.closes_at,await dbNow(db));
  if(!(await query('SELECT 1 FROM registrations WHERE round_id=$1 AND user_id=$2',[round.id,user.id],db)).length) throw new HttpError(403,'Você precisa estar inscrito na modalidade e habilitado para esta rodada.');
  if(data.attempts.length!==attemptCount(round.format)) throw new HttpError(400,'Quantidade de tentativas incorreta.');
  const [videoRequest]=await query('SELECT 1 FROM video_requests WHERE round_id=$1 AND user_id=$2',[round.id,user.id],db);
  if((round.video_required || videoRequest) && !data.videoUrl) throw new HttpError(400,'O vídeo é obrigatório para este envio.');
  if(round.puzzle==='333mbf' && data.attempts.some(attempt=>(attempt.attempted??0)>round.multi_cube_count)) throw new HttpError(400,'O número de cubos não pode exceder os embaralhamentos da tentativa.');
  let scoring;
  try { scoring=score(round.format,data.attempts,round.puzzle); }
  catch (error) { throw new HttpError(400,error instanceof Error?error.message:'Tentativa inválida.'); }
  const [result]=await query(`INSERT INTO submissions(round_id,user_id,attempts,video_url,average_cs,best_cs) VALUES($1,$2,$3::jsonb,$4,$5,$6)
  ON CONFLICT(round_id,user_id) DO UPDATE SET attempts=EXCLUDED.attempts,video_url=EXCLUDED.video_url,average_cs=EXCLUDED.average_cs,best_cs=EXCLUDED.best_cs,status='PENDING',review_note='',revision=submissions.revision+1,updated_at=clock_timestamp()
  RETURNING id,attempts,video_url,status,review_note,revision`,[round.id,user.id,JSON.stringify(data.attempts),data.videoUrl,scoring.averageCs,scoring.bestCs],db);
  await audit(db,user.id,'SUBMISSION_SAVED',result.id,{roundId:round.id}); return camel(result);
 });
}
export async function adminSubmissions(eventId:string,user:User) {
 await eventRow(eventId,user,undefined,true);
 return (await query('SELECT s.id,s.revision,s.round_id,r.name AS round_name,r.puzzle,u.display_name,s.attempts,s.video_url,s.status,s.review_note FROM submissions s JOIN rounds r ON r.id=s.round_id JOIN users u ON u.id=s.user_id WHERE r.event_id=$1 ORDER BY r.opens_at,u.display_name,s.id',[eventId])).map(camel);
}
export async function review(submissionId:string,user:User,payload:unknown) {
 const data=parse(z.object({status:z.enum(['APPROVED','REJECTED']),reviewNote:z.string().trim().max(10000).default(''),expectedRevision:z.number().int().positive().max(2147483647)}),payload);
 return transaction(async db=>{
  const [reference]=await query('SELECT r.event_id,s.round_id FROM submissions s JOIN rounds r ON r.id=s.round_id WHERE s.id=$1',[id(submissionId)],db);
  if(!reference) throw new HttpError(404,'Envio não encontrado.');
  await eventRow(reference.event_id,user,db,true,true);
  const round=await roundRow(reference.event_id,reference.round_id,db,true);
  if(round.published) throw new HttpError(409,'Resultados publicados são imutáveis.');
  const [evidence]=await query('SELECT s.user_id,s.revision,s.video_url,EXISTS(SELECT 1 FROM video_requests vr WHERE vr.round_id=s.round_id AND vr.user_id=s.user_id) AS requested FROM submissions s WHERE s.id=$1 FOR UPDATE OF s',[submissionId],db);
  if(!evidence) throw new HttpError(404,'Envio não encontrado.');
  if(evidence.revision!==data.expectedRevision) throw new HttpError(409,'Este envio foi alterado. Recarregue os envios e confira os tempos e o vídeo antes de revisar novamente.');
  if(data.status==='APPROVED' && (round.video_required || evidence.requested) && !evidence.video_url) throw new HttpError(400,'O vídeo obrigatório deve ser anexado antes da aprovação.');
  const [row]=await query('UPDATE submissions SET status=$1,review_note=$2,revision=revision+1,updated_at=clock_timestamp() WHERE id=$3 RETURNING id,round_id,status,review_note,revision',[data.status,data.reviewNote,submissionId],db);
  if(!row) throw new HttpError(404,'Envio não encontrado.');
  await audit(db,user.id,'SUBMISSION_REVIEWED',submissionId,{status:data.status});
  await enqueueNotification(db,evidence.user_id,'SUBMISSION_REVIEW',`${row.id}:${row.revision}`,reference.event_id);
  return camel(row);
 });
}
export async function publish(eventId:string,roundId:string,user:User) {
 await transaction(async db=>{
  const event=await eventRow(eventId,user,db,true,true), round=await roundRow(event.id,roundId,db,true);
  const now=await dbNow(db);
  if(now.getTime()<new Date(round.closes_at).getTime()) throw new HttpError(409,'A rodada ainda não encerrou.');
  if(round.published) return;
  if((await query("SELECT 1 FROM submissions WHERE round_id=$1 AND status='PENDING' LIMIT 1",[round.id],db)).length) throw new HttpError(409,'Revise todos os envios pendentes antes da publicação.');
  if(event.status==='DRAFT') throw new HttpError(409,'Abra o evento antes de publicar resultados.');
  if(round.previous_round_id && !(await roundRow(event.id,round.previous_round_id,db)).published) throw new HttpError(409,'Publique primeiro os resultados da rodada anterior.');
  const ranked=await rankedResults(round,db);
  await query(`UPDATE submissions s SET published_rank=r.position FROM unnest($1::uuid[],$2::int[]) AS r(id,position)
    WHERE s.id=r.id`,[ranked.map(result=>result.id),ranked.map(result=>result.rank)],db);
  const [next]=await query('SELECT id,advancement,opens_at FROM rounds WHERE previous_round_id=$1 FOR UPDATE',[round.id],db);
  if(next) {
   const adv=next.advancement;
   const qualifiers=ranked.filter(result=>{
    if(result.bestCs===null) return false;
    if(adv.type==='RANK') return result.rank<=adv.value;
    const metric=round.format.startsWith('BO')?result.bestCs:result.averageCs;
    return metric!==null && metric<adv.value;
   }).map(result=>result.userId);
   await query(`INSERT INTO registrations(event_id,round_id,user_id)
     SELECT m.event_id,$2::uuid,m.user_id FROM modality_registrations m
     WHERE m.event_id=$1 AND m.puzzle=$4 AND m.user_id=ANY($3::uuid[]) ON CONFLICT DO NOTHING`,[event.id,next.id,qualifiers,round.puzzle],db);
   const delayMs=now.getTime()-new Date(next.opens_at).getTime();
   if(delayMs>0) {
    // Move the entire remaining chain by the same amount to retain its submission windows and gaps.
    await query(`WITH RECURSIVE following(id) AS (
      SELECT $1::uuid UNION ALL SELECT r.id FROM rounds r JOIN following f ON r.previous_round_id=f.id
     ) UPDATE rounds r SET opens_at=r.opens_at+$2::double precision*interval '1 millisecond',
      closes_at=r.closes_at+$2::double precision*interval '1 millisecond' FROM following f WHERE r.id=f.id`,[next.id,delayMs],db);
    await audit(db,user.id,'ROUND_SCHEDULE_SHIFTED',next.id,{eventId:event.id,delayMs});
   }
  }
  await query('UPDATE rounds SET published=true WHERE id=$1',[round.id],db);
  await query('UPDATE events SET published=true WHERE id=$1',[event.id],db);
  await audit(db,user.id,'ROUND_PUBLISHED',round.id,{eventId:event.id});
 });
 return getRound(eventId,roundId,user);
}
export async function videoRequest(eventId:string,userId:string,user:User,payload:unknown) {
 const data=parse(z.object({roundId:uuid,message:z.string().trim().min(1).max(5000)}),payload);
 return transaction(async db=>{
  const event=await eventRow(eventId,user,db,true,true), round=await roundRow(event.id,data.roundId,db,true);
  if(round.published || (await dbNow(db)).getTime()>=new Date(round.closes_at).getTime()) throw new HttpError(409,'Solicite o vídeo antes do encerramento da rodada.');
  if(!(await query('SELECT 1 FROM registrations WHERE round_id=$1 AND user_id=$2',[round.id,id(userId)],db)).length) throw new HttpError(404,'Participante não inscrito nesta rodada.');
  const [request]=await query('INSERT INTO video_requests(round_id,user_id,actor_id,message) VALUES($1,$2,$3,$4) ON CONFLICT(round_id,user_id) DO UPDATE SET message=EXCLUDED.message,actor_id=EXCLUDED.actor_id,created_at=clock_timestamp() RETURNING (extract(epoch FROM created_at)*1000000)::bigint::text AS notification_revision',[round.id,userId,user.id,data.message],db);
  await query("UPDATE submissions SET status='PENDING',review_note='',revision=revision+1,updated_at=clock_timestamp() WHERE round_id=$1 AND user_id=$2",[round.id,userId],db);
  await audit(db,user.id,'VIDEO_REQUESTED',userId,{eventId:event.id,roundId:round.id});
  await enqueueNotification(db,userId,'VIDEO_REQUEST',`${round.id}:${request.notification_revision}`,event.id);
  return {roundId:round.id,userId,message:data.message};
 });
}
export async function participants(eventId:string,user:User) {
 await eventRow(eventId,user,undefined,true);
 return (await query(`SELECT u.id,u.display_name,u.city,u.wca_id,
  ARRAY(SELECT r.round_id FROM registrations r WHERE r.user_id=p.user_id AND r.event_id=p.event_id ORDER BY r.round_id) AS round_ids,
  ARRAY(SELECT m.puzzle FROM modality_registrations m WHERE m.user_id=p.user_id AND m.event_id=p.event_id ORDER BY m.puzzle) AS puzzles
  FROM participants p JOIN users u ON u.id=p.user_id WHERE p.event_id=$1 ORDER BY u.display_name,u.id`,[eventId])).map(camel);
}
export async function removeParticipant(eventId:string,userId:string,user:User) {
 await transaction(async db=>{
  const event=await eventRow(eventId,user,db,true,true);
  const [{published}]=await query('SELECT EXISTS(SELECT 1 FROM registrations r JOIN rounds rd ON rd.id=r.round_id WHERE r.event_id=$1 AND r.user_id=$2 AND rd.published) AS published',[event.id,id(userId)],db);
  if(published) throw new HttpError(409,'Participante com resultados publicados não pode ser removido.');
  const rows=await query('DELETE FROM participants WHERE event_id=$1 AND user_id=$2 RETURNING user_id',[event.id,userId],db);
  if(!rows.length) throw new HttpError(404,'Participante não encontrado.');
  await audit(db,user.id,'PARTICIPANT_REMOVED',userId,{eventId:event.id});
 });
 return {removed:true};
}
