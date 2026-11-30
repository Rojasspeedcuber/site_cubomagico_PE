"use client";
import { useState, type FormEvent } from 'react';
import { api } from './api';
import { formatTime, isoDate, localDate, parseTime } from './frontend-utils';
import { formatName, formatsFor, MULTI_CUBE_MAX, MULTI_CUBE_MIN, PUZZLE_IDS, puzzleName, resultKind, type Puzzle } from '../lib/modalities';
import { resultLabel, score } from '../lib/scoring';
import { Modal, Notice } from './ui';
import type { Advancement, CubeEvent, Round } from './types';

type Props = { event: CubeEvent; onChange: () => void; onEventDeleted?: () => void };

export default function EventLifecycleTools(props: Props) {
  return <LifecyclePanel key={props.event.id} {...props} />;
}

function LifecyclePanel({ event, onChange, onEventDeleted }: Props) {
  const [editing, setEditing] = useState<Round | null>(null);
  const [deleting, setDeleting] = useState<Round | 'event' | null>(null);
  const [removed, setRemoved] = useState(false);
  const editable = event.status === 'DRAFT' && !event.published && event.participantCount === 0 && !event.rounds.some(round => round.published);
  if (removed) return <Notice kind="success">Evento rascunho excluído.</Notice>;
  return <section className="panel" aria-label="Edição e exclusão do rascunho">
    <h3>Ajustes do rascunho</h3>
    <Notice>Somente rascunhos sem inscrições, envios ou resultados publicados podem ser alterados. Mudar a modalidade ou o formato gera novos embaralhamentos no servidor.</Notice>
    {event.rounds.map(round => <article className="admin-round" key={round.id}>
      <h4>{round.name}</h4>
      <div className="button-row">
        <button className="button secondary small" disabled={!editable} onClick={() => setEditing(round)}>Editar {round.name}</button>
        <button className="button danger-button small" disabled={!editable} onClick={() => setDeleting(round)}>Excluir {round.name}</button>
      </div>
    </article>)}
    <button className="button danger-button" disabled={!editable} onClick={() => setDeleting('event')}>Excluir evento rascunho</button>
    {!editable && <p className="caption">Edição e exclusão bloqueadas: o evento não é um rascunho vazio ou já possui resultados publicados.</p>}
    {editing && <Modal title="Editar rodada" onClose={() => setEditing(null)}>
      <RoundForm event={event} round={editing} onSaved={() => { setEditing(null); onChange(); }} />
    </Modal>}
    {deleting && <DeleteLifecycleConfirmation
      name={deleting === 'event' ? event.name : deleting.name}
      isEvent={deleting === 'event'}
      allowed={editable}
      path={deleting === 'event' ? `/admin/events/${event.id}` : `/admin/events/${event.id}/rounds/${deleting.id}`}
      onCancel={() => setDeleting(null)}
      onDeleted={() => { const eventDeleted=deleting === 'event'; if (eventDeleted) setRemoved(true); setDeleting(null); if(eventDeleted && onEventDeleted) onEventDeleted(); else onChange(); }}
    />}
  </section>;
}

function DeleteLifecycleConfirmation({ name, isEvent, allowed, path, onCancel, onDeleted }: {
  name: string; isEvent: boolean; allowed: boolean; path: string; onCancel: () => void; onDeleted: () => void;
}) {
  const [confirmation, setConfirmation] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!allowed || busy || confirmation !== 'EXCLUIR') return;
    setBusy(true); setError('');
    try { await api(path, 'DELETE'); onDeleted(); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <Modal title={isEvent ? 'Excluir evento rascunho?' : 'Excluir rodada?'} onClose={() => { if (!busy) onCancel(); }}>
    <p>Excluir “{name}”{isEvent ? ' e todas as suas rodadas' : ''}? Esta ação é permanente e não pode ser desfeita.</p>
    <p>O servidor verificará novamente se o rascunho permanece sem inscrições, envios ou resultados publicados.</p>
    <form onSubmit={remove}>
      <label className="field"><span>Digite EXCLUIR para confirmar</span><input value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" disabled={busy} /></label>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="button-row">
        <button type="button" className="button secondary" disabled={busy} onClick={onCancel}>Cancelar</button>
        <button className="button danger-button" disabled={!allowed || busy || confirmation !== 'EXCLUIR'}>{busy ? 'Excluindo…' : 'Confirmar exclusão'}</button>
      </div>
    </form>
  </Modal>;
}

export function RoundForm({ event, round, onSaved }: { event: CubeEvent; round?: Round; onSaved: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [puzzle, setPuzzle] = useState<Puzzle>(round?.puzzle ?? '333');
  const [format, setFormat] = useState(round?.format ?? formatsFor(puzzle)[0]);
  const [criterion, setCriterion] = useState<Advancement['type']>(round?.advancement?.type ?? 'RANK');
  const sameModality = event.rounds.filter(r => r.puzzle === puzzle);
  const previous = round
    ? event.rounds.find(r => r.id === round.previousRoundId)
    : [...sameModality].sort((a, b) => b.number - a.number || b.opensAt.localeCompare(a.opensAt))[0];
  const number = round?.number ?? (previous ? previous.number + 1 : 1);
  const puzzleLocked = !!round && (!!round.previousRoundId || event.rounds.some(r => r.previousRoundId === round.id));
  const kind = resultKind(puzzle);
  const savedAdvancement = round?.advancement;
  function changePuzzle(value: Puzzle) {
    setPuzzle(value);
    if (!formatsFor(value).includes(format)) setFormat(formatsFor(value)[0]);
    setCriterion('RANK');
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || number > 4) return;
    const form = new FormData(e.currentTarget);
    setBusy(true); setError('');
    try {
      let advancement: Advancement | null = null;
      if (previous) {
        const raw = String(form.get('threshold') ?? '').trim();
        let value: number | null;
        if (criterion === 'RANK' || kind === 'moves') value = /^\d+$/.test(raw) ? Number(raw) : null;
        else if (kind === 'time') value = parseTime(raw);
        else {
          const multi = raw.match(/^(\d+)\s*\/\s*(\d+)\s+em\s+(\d+:\d{2})$/i);
          const timeCs = multi ? parseTime(multi[3]) : null;
          value = multi && timeCs !== null
            ? score('BO1', [{ penalty: 'NONE', solved: Number(multi[1]), attempted: Number(multi[2]), timeCs }], puzzle).bestCs : null;
        }
        if (value == null || !Number.isInteger(value) || value <= 0 || value > 2_147_483_647) throw new Error('Informe um critério de avanço válido.');
        advancement = { type: criterion, value };
      }
      const opensAt = isoDate(String(form.get('opensAt'))), closesAt = isoDate(String(form.get('closesAt')));
      const path = `/admin/events/${event.id}/rounds`;
      await api(round ? `${path}/${round.id}` : path, round ? 'PATCH' : 'POST', {
        name: form.get('name'), puzzle, format, advancement, opensAt, closesAt,
        videoRequired: form.get('videoRequired') === 'on',
        ...(kind === 'multi' ? { multiCubeCount: Number(form.get('multiCubeCount')) } : {}),
      });
      onSaved();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit}>
    <fieldset disabled={busy}>
      <label className="field"><span>Nome da rodada</span><input name="name" required minLength={2} maxLength={160} defaultValue={round?.name} placeholder="Ex.: 3×3 — primeira rodada" /></label>
      <div className="form-grid">
        <label className="field"><span>Modalidade</span><select name="puzzle" value={puzzle} disabled={puzzleLocked} onChange={e => changePuzzle(e.target.value as Puzzle)}>
          {PUZZLE_IDS.map(id => <option key={id} value={id} disabled={!!round && id !== round.puzzle && event.rounds.some(r => r.puzzle === id)}>{puzzleName[id]}</option>)}
        </select></label>
        <label className="field"><span>Formato</span><select name="format" value={format} onChange={e => setFormat(e.target.value as Round['format'])}>
          {formatsFor(puzzle).map(value => <option key={value} value={value}>{formatName[value]} ({value})</option>)}
        </select></label>
        <label className="field"><span>Abertura (Pernambuco)</span><input type="datetime-local" name="opensAt" required defaultValue={localDate(round?.opensAt)} min={previous && localDate(previous.closesAt)} /></label>
        <label className="field"><span>Encerramento (Pernambuco)</span><input type="datetime-local" name="closesAt" required defaultValue={localDate(round?.closesAt)} /></label>
        {kind === 'multi' && <label className="field"><span>Cubos por tentativa</span><input type="number" name="multiCubeCount" min={MULTI_CUBE_MIN} max={MULTI_CUBE_MAX} required defaultValue={round?.multiCubeCount ?? MULTI_CUBE_MIN} /></label>}
      </div>
      {number <= 4 && <p className="caption">Rodada {number} de {puzzleName[puzzle]}{previous && ` · após ${previous.name}`}.</p>}
      {number > 4 && <Notice kind="warning">Esta modalidade já tem quatro rodadas.</Notice>}
      {previous && number <= 4 && <div className="form-grid">
        <label className="field"><span>Critério de avanço</span><select value={criterion} onChange={e => setCriterion(e.target.value as Advancement['type'])}>
          <option value="RANK">Melhores posições</option><option value="RESULT">Resultado a superar</option>
        </select></label>
        <label className="field" key={`${puzzle}:${criterion}`}>
          <span>{criterion === 'RANK' ? 'Última posição que avança' : kind === 'time' ? 'Tempo a superar' : kind === 'moves' ? 'Número de movimentos a superar' : 'Resultado a superar'}</span>
          <input name="threshold" required inputMode={criterion === 'RANK' || kind === 'moves' ? 'numeric' : kind === 'time' ? 'decimal' : 'text'}
            type={criterion === 'RANK' || kind === 'moves' ? 'number' : 'text'} min={1} step={1}
            placeholder={criterion === 'RANK' ? '8' : kind === 'time' ? '12,34 ou 1:02,03' : kind === 'moves' ? '30' : '2/2 em 8:00'}
            defaultValue={savedAdvancement?.type === criterion ? (criterion === 'RANK' || kind === 'moves' ? savedAdvancement.value : kind === 'time' ? formatTime(savedAdvancement.value) : resultLabel(puzzle, savedAdvancement.value)) : undefined} />
          <small>{criterion === 'RANK' ? 'Empates na última posição avançam juntos.' : `Só avança quem superar ${previous.format.startsWith('BO') ? 'a melhor tentativa' : 'a média'} de referência na rodada anterior.`}</small>
        </label>
      </div>}
      <label className="checkbox-row"><input type="checkbox" name="videoRequired" defaultChecked={round?.videoRequired} /><span>Exigir vídeo em todos os envios</span></label>
      <p className="caption">Horários de Pernambuco (UTC−3). Somente rodadas de rascunhos sem participação podem ser editadas ou excluídas.</p>
      {error && <Notice kind="error">{error}</Notice>}
      <button className="button primary" disabled={busy || number > 4}>{busy ? 'Salvando…' : round ? 'Salvar rodada' : 'Criar rodada'}</button>
    </fieldset>
  </form>;
}
