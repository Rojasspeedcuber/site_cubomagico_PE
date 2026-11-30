"use client";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Film,
  Flag,
  Users,
} from "lucide-react";
import { api, useApi } from "./api";
import { useSite } from "./AppShell";
import MediaUpload from "./MediaUpload";
import ScrambleDiagram from "./ScrambleDiagram";
import { advancementLabel, attemptLabel, dateLabel, formatTime, parseTime, safeUrl } from "./frontend-utils";
import { attemptCount, formatName, MULTI_CUBE_MIN, puzzleName, resultKind, type Puzzle } from "../lib/modalities";
import { resultLabel, score } from "../lib/scoring";
import { Empty, ErrorBox, Loading, Notice, PageHeading, Status } from "./ui";
import type { Attempt, CubeEvent, Qualification, Round } from "./types";

const qualificationMessage: Record<Qualification, string> = {
  NOT_REGISTERED: "Você não está inscrito nesta modalidade.",
  AWAITING_RESULTS: "Aguardando a publicação dos resultados da rodada anterior.",
  NOT_QUALIFIED: "Você não se classificou para esta rodada.",
  ELIGIBLE: "Você está habilitado a participar desta rodada.",
};

function useCurrentTime() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function isRegistrationOpen(event: CubeEvent | null, time: number | null) {
  return event?.status === "OPEN" && time !== null &&
    time >= Date.parse(event.registrationOpen) && time < Date.parse(event.registrationClose);
}

export default function EventDetail({ id }: { id: string }) {
  const { user, sessionLoading } = useSite();
  if (sessionLoading) return <div className="container page-section"><Loading label="Verificando sua conta…" /></div>;
  return <EventPage key={`${id}:${user?.id || "visitor"}`} id={id} />;
}

function EventPage({ id }: { id: string }) {
  const event = useApi<CubeEvent>(`/events/${id}`);
  const { user } = useSite();
  const now = useCurrentTime();
  const [selected, setSelected] = useState<Puzzle[]>([]),
    [roundId, setRoundId] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [success, setSuccess] = useState("");
  const myPuzzles = event.data?.myPuzzles ?? [];
  const incompletePuzzles = event.data?.incompletePuzzles ?? [];
  const confirmed = (puzzle: Puzzle) => myPuzzles.includes(puzzle) && !incompletePuzzles.includes(puzzle);
  const puzzles = [...new Set(event.data?.rounds.map((round) => round.puzzle))];
  const additions = selected.filter((puzzle) => puzzles.includes(puzzle) && !confirmed(puzzle));
  const enrollmentOpen = isRegistrationOpen(event.data, now);
  const currentRound = event.data?.rounds.find((round) => round.id === roundId) ?? event.data?.rounds[0];
  async function register(e: FormEvent) {
    e.preventDefault();
    if (!isRegistrationOpen(event.data, Date.now()) || busy || additions.length === 0) return;
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      await api(`/events/${id}/register`, "POST", { puzzles: additions });
      setSelected([]);
      event.reload();
      setSuccess("Inscrição salva. Confira abaixo as rodadas e seus prazos.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const enrolled = !!user && myPuzzles.length > 0;
  return (
    <div className="container page-section">
      <Link href="/campeonatos" className="back-link">
        <ArrowLeft size={15} /> Todos os campeonatos
      </Link>
      {event.loading ? (
        <Loading label="Carregando campeonato…" />
      ) : event.error ? (
        <ErrorBox message={event.error} retry={event.reload} />
      ) : (
        event.data && (
          <>
            <PageHeading
              eyebrow="Campeonato online"
              title={event.data.name}
              description={event.data.description}
            >
              <Status status={event.data.status} />
            </PageHeading>
            <div className="event-detail-layout">
              <div>
                <section className="panel">
                  <h2>Antes de se inscrever</h2>
                  <p className="prose">
                    {event.data.rules ||
                      "A organização ainda não informou regras complementares."}
                  </p>
                  <div className="info-grid">
                    <div>
                      <CalendarDays size={18} />
                      <span>
                        Inscrições abrem
                        <strong>
                          {dateLabel(event.data.registrationOpen)}
                        </strong>
                      </span>
                    </div>
                    <div>
                      <Clock3 size={18} />
                      <span>
                        Inscrições encerram
                        <strong>
                          {dateLabel(event.data.registrationClose)}
                        </strong>
                      </span>
                    </div>
                    <div>
                      <Users size={18} />
                      <span>
                        Participantes
                        <strong>{event.data.participantCount}</strong>
                      </span>
                    </div>
                    <div>
                      <Flag size={18} />
                      <span>
                        Organização
                        <strong>
                          {event.data.organizerName || "Equipe organizadora"}
                        </strong>
                      </span>
                    </div>
                  </div>
                  <p className="caption">
                    Horários de Pernambuco (UTC−3). Esta competição não é um
                    evento oficial da WCA.
                  </p>
                </section>
                <section className="panel">
                  <h2>Rodadas e resultados</h2>
                  {!currentRound ? (
                    <Empty title="Nenhuma rodada publicada" />
                  ) : (
                    <>
                      <div
                        className="round-tabs"
                        aria-label="Selecionar rodada"
                      >
                        {event.data.rounds.map((r) => (
                          <button
                            key={r.id}
                            className={`chip ${currentRound.id === r.id ? "selected" : ""}`}
                            aria-pressed={currentRound.id === r.id}
                            onClick={() => setRoundId(r.id)}
                          >
                            {r.name}
                            <small>
                              {puzzleName[r.puzzle]} · Rodada {r.number} · {formatName[r.format]}
                            </small>
                          </button>
                        ))}
                      </div>
                      <RoundView
                        eventId={id}
                        roundId={currentRound.id}
                        key={currentRound.id}
                      />
                    </>
                  )}
                </section>
                {!!event.data.participants?.length && (
                  <section className="panel">
                    <h2>Quem participa</h2>
                    <ul className="participant-list">
                      {event.data.participants.map((p) => (
                        <li key={p.id}>
                          <span className="avatar">
                            {p.displayName.slice(0, 1).toUpperCase()}
                          </span>
                          <span>
                            <strong>{p.displayName}</strong>
                            <small>
                              {[p.city, p.wcaId].filter(Boolean).join(" · ") ||
                                "Participante"}
                            </small>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
              <aside>
                <section className="panel registration-panel">
                  <span className="panel-kicker">Sua participação</span>
                  <h2>
                    {enrolled ? "Você está inscrito" : "Vamos participar?"}
                  </h2>
                  {!user ? (
                    <>
                      <p>
                        Entre na sua conta para escolher as modalidades e enviar
                        seus resultados.
                      </p>
                      <Link
                        href={`/conta?next=${encodeURIComponent(`/campeonatos/${id}`)}`}
                        className="button primary"
                      >
                        Entrar ou criar conta
                      </Link>
                    </>
                  ) : (
                    <form onSubmit={register}>
                      <p>Escolha suas modalidades. As rodadas seguintes exigem classificação, sem nova inscrição.</p>
                      {!enrollmentOpen && <p className="caption">As inscrições não estão abertas.</p>}
                      {!puzzles.length && <p className="caption">Nenhuma modalidade disponível.</p>}
                      <fieldset disabled={busy || !enrollmentOpen}>
                        <legend className="sr-only">
                          Modalidades da inscrição
                        </legend>
                        {puzzles.map((puzzle) => (
                          <label className="checkbox-row" key={puzzle}>
                            <input
                              type="checkbox"
                              checked={confirmed(puzzle) || selected.includes(puzzle)}
                              disabled={confirmed(puzzle)}
                              onChange={(e) => {
                                const { checked } = e.target;
                                setSelected((current) => checked ? [...current, puzzle] : current.filter((x) => x !== puzzle));
                              }}
                            />
                            <span>
                              <strong>{puzzleName[puzzle]}</strong>
                              {confirmed(puzzle) && <small>Inscrição confirmada</small>}
                              {incompletePuzzles.includes(puzzle) && <small>Selecione para completar a inscrição nesta modalidade.</small>}
                            </span>
                          </label>
                        ))}
                      </fieldset>
                      <button
                        className="button primary full"
                        disabled={busy || !enrollmentOpen || additions.length === 0}
                      >
                        {busy
                          ? "Salvando…"
                          : enrolled
                            ? "Adicionar à inscrição"
                            : "Confirmar inscrição"}
                      </button>
                    </form>
                  )}
                  {error && <Notice kind="error">{error}</Notice>}
                  {success && <Notice kind="success">{success}</Notice>}
                </section>
                <div className="notice">
                  <Film size={22} />
                  <p>
                    Vídeos podem ser obrigatórios ou solicitados pela
                    organização. Use um link acessível à equipe e confira o
                    prazo de correção.
                  </p>
                </div>
              </aside>
            </div>
          </>
        )
      )}
    </div>
  );
}
function RoundView({ eventId, roundId }: { eventId: string; roundId: string }) {
  const round = useApi<Round>(`/events/${eventId}/rounds/${roundId}`),
    { user } = useSite();
  const waiting = round.data?.qualification === "AWAITING_RESULTS" ||
    (round.data?.qualification === "ELIGIBLE" && !round.data?.scrambles?.length && !round.data.published);
  useEffect(() => {
    if (!waiting) return;
    const reload = round.reload;
    const timer = setInterval(() => { if (!document.hidden) reload(); }, 30_000);
    return () => clearInterval(timer);
  }, [waiting, round.reload]);
  if (round.loading && !round.data) return <Loading label="Carregando rodada…" />;
  if (round.error)
    return <ErrorBox message={round.error} retry={round.reload} />;
  if (!round.data) return null;
  const r = round.data;
  const eligible = !!user && r.qualification === "ELIGIBLE";
  const showsAverage = !r.format.startsWith("BO");
  const request = r.videoRequest || r.mySubmission?.videoRequest;
  const requestMessage =
    typeof request === "string" ? request : request?.message;
  return (
    <>
      <div className="round-info">
        <span>
          {r.format === "AO5"
            ? "Ao5 · média de 5, excluindo melhor e pior"
            : formatName[r.format]}
        </span>
        <span>
          De {dateLabel(r.opensAt)} até {dateLabel(r.closesAt)}
        </span>
      </div>
      {r.advancement && (
        <p>{advancementLabel(r.puzzle, r.advancement)}</p>
      )}
      {user && r.qualification && <Notice>{qualificationMessage[r.qualification]}</Notice>}
      {requestMessage && (
        <Notice kind="warning">
          <Film size={20} />
          <div>
            <strong>A organização solicitou um vídeo</strong>
            <p>{requestMessage}</p>
          </div>
        </Notice>
      )}
      {eligible && r.scrambles?.length ? (
        <>
          <h3>Embaralhamentos</h3>
          <ol className="scramble-list">
            {r.scrambles.map((s, i) => (
              <li key={i}>
                <span>{i + 1}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  {(r.puzzle === "333mbf" ? s.split(/\r?\n/).filter(line => line.trim()) : [s]).map((scramble, cube) => (
                    <div key={cube}>
                      {r.puzzle === "333mbf" && <strong className="caption">Cubo {cube + 1}</strong>}
                      <code style={{ display: "block" }}>{scramble}</code>
                      <ScrambleDiagram puzzle={r.puzzle} scramble={scramble} label={`Diagrama da tentativa ${i + 1}${r.puzzle === "333mbf" ? `, cubo ${cube + 1}` : ""}`} />
                    </div>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <Notice>
          Os embaralhamentos ficam disponíveis para participantes habilitados após a abertura da rodada.
          {!user && " Entre e inscreva-se para participar."}
        </Notice>
      )}
      {waiting && <button type="button" className="text-button" onClick={round.reload} disabled={round.loading}>Atualizar rodada</button>}
      {eligible && (r.canSubmit || r.mySubmission) && (
        <SubmissionForm round={r} eventId={eventId} onSaved={round.reload} />
      )}
      <h3 className="subsection-title">
        Classificação {r.published ? "publicada" : "da rodada"}
      </h3>
      {!r.published && (
        <p className="muted">
          Os resultados só se tornam públicos após a revisão e publicação pela
          organização.
        </p>
      )}
      {r.results?.length ? (
        <div className="table-scroll">
          <table>
            <caption className="sr-only">Classificação de {r.name}</caption>
            <thead>
              <tr>
                <th scope="col">Pos.</th>
                <th scope="col">Participante</th>
                {showsAverage && <th scope="col">Média</th>}
                <th scope="col">Melhor</th>
                <th scope="col">Situação</th>
              </tr>
            </thead>
            <tbody>
              {r.results.map((result) => (
                <tr key={result.id}>
                  <td>{result.rank ?? "—"}</td>
                  <th scope="row">{result.displayName}</th>
                  {showsAverage && <td className="mono">{resultLabel(r.puzzle, result.averageCs)}</td>}
                  <td className="mono">{resultLabel(r.puzzle, result.bestCs)}</td>
                  <td>
                    <Status status={result.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="Nenhum resultado publicado" />
      )}
    </>
  );
}
function SubmissionForm({
  round,
  eventId,
  onSaved,
}: {
  round: Round;
  eventId: string;
  onSaved: () => void;
}) {
  const count = attemptCount(round.format);
  const kind = resultKind(round.puzzle);
  const previous = round.mySubmission;
  const [drafts, setDrafts] = useState(() => Array.from({ length: count }, (_, i) => {
    const attempt = previous?.attempts[i];
    return {
      time: attempt?.timeCs != null ? formatTime(attempt.timeCs) : "",
      penalty: attempt?.penalty ?? "NONE",
      moves: String(attempt?.moves ?? ""),
      solved: String(attempt?.solved ?? ""),
      attempted: String(attempt?.attempted ?? round.multiCubeCount),
    };
  }));
  type Draft = typeof drafts[number];
  function changeAttempt(i: number, patch: Partial<Draft>) {
    setDrafts(values => values.map((value, index) => index === i ? { ...value, ...patch } : value));
  }
  const [video, setVideo] = useState(previous?.videoUrl || ""),
    [error, setError] = useState(""),
    [saved, setSaved] = useState(false),
    [busy, setBusy] = useState(false);
  const now = useCurrentTime();
  const expired =
    !round.canSubmit || round.published ||
    (now !== null && now >= new Date(round.closesAt).getTime());
  const videoRequired =
    round.videoRequired || !!round.videoRequest || !!previous?.videoRequest;
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (expired || busy) return;
    setError("");
    setSaved(false);

    if (video && !safeUrl(video)) {
      setError("Informe um link de vídeo começando com https:// ou http://.");
      return;
    }
    try {
      const attempts: Attempt[] = drafts.map(draft => {
        const { penalty } = draft;
        if (penalty === "DNF") return { timeCs: null, penalty };
        if (kind === "moves") return { moves: Number(draft.moves), timeCs: null, penalty };
        const timeCs = parseTime(draft.time);
        if (timeCs === null) throw new Error("Informe um tempo válido para cada tentativa, como 12,34 ou 1:02,03, ou selecione DNF.");
        if (kind === "multi") {
          const solved = draft.solved === "" ? NaN : Number(draft.solved), attempted = Number(draft.attempted);
          if (attempted > round.multiCubeCount || solved > attempted) throw new Error("Informe a quantidade de cubos tentados e resolvidos, respeitando o limite da rodada.");
          return { attempted, solved, timeCs, penalty };
        }
        return { timeCs, penalty };
      });
      score(round.format, attempts, round.puzzle);
      setBusy(true);
      await api(`/events/${eventId}/rounds/${round.id}/submissions`, "POST", {
        attempts,
        videoUrl: video.trim() || undefined,
      });
      setSaved(true);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="submission-box">
      <div className="section-heading compact">
        <h3>{previous ? "Seu envio" : "Enviar suas tentativas"}</h3>
        {previous && <Status status={previous.status} />}
      </div>
      {previous?.reviewNote && (
        <Notice kind={previous.status === "REJECTED" ? "warning" : "info"}>
          <strong>Nota da organização:</strong> {previous.reviewNote}
        </Notice>
      )}
      {!expired && <p className="muted">
        {kind === "time" ? "Digite o tempo sem somar a penalidade. A opção +2 acrescenta dois segundos automaticamente."
          : kind === "moves" ? "Informe o número de movimentos da solução (1–80)."
          : `Informe quantos cubos tentou, quantos resolveu e o tempo total. Há até ${round.multiCubeCount} cubos por tentativa.`}{" "}
        DNF significa tentativa não concluída.
      </p>}
      {!expired && <form onSubmit={submit}>
        <fieldset disabled={expired || busy}>
          <legend className="sr-only">Resultados das tentativas</legend>
          <div className={kind === "multi" ? "form-grid" : "attempts-grid"}>
            {drafts.map((draft, i) => (
              <div className="attempt-field" key={i}>
                {kind === "moves" ? <>
                  <label htmlFor={`moves-${round.id}-${i}`}>Movimentos da tentativa {i + 1}</label>
                  <input id={`moves-${round.id}-${i}`} type="number" min={1} max={80} required disabled={draft.penalty === "DNF"} value={draft.moves} onChange={e => changeAttempt(i, { moves: e.target.value })} />
                </> : <>
                  {kind === "multi" && <>
                    <label htmlFor={`attempted-${round.id}-${i}`}>Cubos tentados na tentativa {i + 1}</label>
                    <input id={`attempted-${round.id}-${i}`} type="number" min={MULTI_CUBE_MIN} max={round.multiCubeCount} required disabled={draft.penalty === "DNF"} value={draft.attempted} onChange={e => changeAttempt(i, { attempted: e.target.value })} />
                    <label htmlFor={`solved-${round.id}-${i}`}>Cubos resolvidos na tentativa {i + 1}</label>
                    <input id={`solved-${round.id}-${i}`} type="number" min={0} max={draft.attempted || round.multiCubeCount} required disabled={draft.penalty === "DNF"} value={draft.solved} onChange={e => changeAttempt(i, { solved: e.target.value })} />
                  </>}
                  <label htmlFor={`time-${round.id}-${i}`}>
                    {kind === "multi" ? "Tempo da tentativa" : "Tentativa"} {i + 1}
                  </label>
                  <input
                  id={`time-${round.id}-${i}`}
                  inputMode="decimal"
                  placeholder="12,34"
                  value={draft.time}
                  disabled={draft.penalty === "DNF"}
                  onChange={(e) => changeAttempt(i, { time: e.target.value })}
                />
                </>}
                <label className="sr-only" htmlFor={`penalty-${round.id}-${i}`}>
                  Penalidade da tentativa {i + 1}
                </label>
                <select
                  id={`penalty-${round.id}-${i}`}
                  value={draft.penalty}
                  onChange={(e) => changeAttempt(i, { penalty: e.target.value as Attempt["penalty"] })}
                >
                  <option value="NONE">Sem penalidade</option>
                  {kind === "time" && <option value="PLUS2">+2 segundos</option>}
                  <option value="DNF">DNF</option>
                </select>
              </div>
            ))}
          </div>
          <label className="field">
            <span>
              Link do vídeo {videoRequired ? "(obrigatório)" : "(opcional)"}
            </span>
            <input
              type="url"
              required={videoRequired}
              value={video}
              onChange={(e) => setVideo(e.target.value)}
              placeholder="https://…"
            />
            <small>
              Cole um link acessível à organização ou envie o arquivo pelo controle abaixo.
              Não inclua documentos ou dados pessoais desnecessários na gravação.
            </small>
          </label>
          <MediaUpload kind="video" onUploaded={setVideo} />
          <button className="button primary" type="submit">
            {busy
              ? "Enviando…"
              : previous
                ? "Corrigir e reenviar"
                : "Enviar para revisão"}
          </button>
        </fieldset>
      </form>}
      {expired && previous && <ol className="attempt-tags" aria-label="Tentativas enviadas">
        {previous.attempts.map((attempt, i) => <li key={i}><code>{attemptLabel(round.puzzle, attempt)}</code></li>)}
      </ol>}
      <p className="caption">
        {expired
          ? "Não é mais possível substituir este envio."
          : `Você pode corrigir este envio até ${dateLabel(round.closesAt)}. Cada reenvio volta para análise.`}
      </p>
      {previous?.videoUrl && safeUrl(previous.videoUrl) && (
        <a
          className="text-button"
          href={safeUrl(previous.videoUrl)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Abrir vídeo enviado <ArrowUpRight size={15} />
        </a>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      {saved && (
        <Notice kind="success">
          <CheckCircle2 size={17} /> Envio salvo e aguardando revisão.
        </Notice>
      )}
    </div>
  );
}
