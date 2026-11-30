import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('account UI offers a single organizer request and shows persisted decision status',async()=>{
 const source=await readFile(new URL('../components/AccountView.tsx',import.meta.url),'utf8');
 assert.match(source,/useApi<OrganizerApplication \| null>\("\/organizer-application"\)/);
 assert.match(source,/api\("\/organizer-application", "POST"/);
 assert.match(source,/Solicitar acesso de organizador/);
 assert.match(source,/Solicitação pendente/);
 assert.match(source,/Solicitação rejeitada/);
 assert.match(source,/className="account-main"[\s\S]*?<ProfileForm[\s\S]*?<OrganizerRequest[\s\S]*?<\/div>\s*<aside/);
 assert.match(source,/Solicitação aprovada/);
});
test('admin UI displays pending and history, submits revision-bound decisions and reloads on conflicts',async()=>{
 const source=await readFile(new URL('../components/AdminView.tsx',import.meta.url),'utf8');
 assert.match(source,/admin\/organizer-applications/);
 assert.match(source,/expectedRevision: application.revision/);
 assert.match(source,/resource.reload\(\)/);
 assert.match(source,/Solicitações pendentes/);
 assert.match(source,/Histórico de solicitações/);
 assert.match(source,/Aprovar solicitação/);
 assert.match(source,/Rejeitar solicitação/);
});
