"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowRight, LockKeyhole, ShieldCheck, UserRound } from "lucide-react";
import { api, useApi } from "./api";
import type { OrganizerApplication } from "./types";
import { SignOut, useSite } from "./AppShell";
import { ErrorBox, Loading, Notice, PageHeading } from "./ui";
import { safeReturnTo, safeUrl } from "./frontend-utils";
import { AuthTools } from "./AuthTools";
import WcaLogin from './WcaLogin';
import MediaUpload from './MediaUpload';
import PrivacyTools from './PrivacyTools';
import NotificationPreferences from './NotificationPreferences';
export default function AccountView() {
  const { user, sessionLoading, sessionError, refreshSession } = useSite();
  const [mode, setMode] = useState<"login" | "register">("login"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const router = useRouter(),
    params = useSearchParams();
  async function authenticate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    try {
      await api(`/auth/${mode}`, "POST", {
        email: f.get("email"),
        password: f.get("password"),
        ...(mode === "register"
          ? {
              displayName: f.get("displayName"),
              city: f.get("city"),
              wcaId: f.get("wcaId"),
            }
          : {}),
      });
      refreshSession();
      const next = safeReturnTo(params.get("next"), window.location.origin);
      if (next) router.push(next);
      else router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="container page-section account-page">
      {sessionLoading && !user ? (
        <Loading label="Verificando sua sessão…" />
      ) : user ? (
        <>
          <PageHeading
            eyebrow="Seu espaço"
            title="Minha conta"
            description="Mantenha seu perfil atualizado para participar dos campeonatos."
          />
          <div className="account-layout">
            <div className="account-main">
              <ProfileForm key={user.id} />
              <OrganizerRequest key={`organizer-${user.id}`} role={user.role} />
            </div>
            <aside className="panel">
              <div className="profile-avatar">
                {safeUrl(user.photoUrl) ? (
                  <img src={safeUrl(user.photoUrl)} alt="Sua foto" />
                ) : (
                  <UserRound size={35} />
                )}
              </div>
              <h2>{user.displayName}</h2>
              <p className="muted">{user.city || "Cidade não informada"}</p>
              <p className="badge">
                {user.role === "ADMIN"
                  ? "Administrador"
                  : user.role === "ORGANIZER"
                    ? "Organizador"
                    : "Competidor"}
              </p>
              {["ADMIN", "ORGANIZER"].includes(user.role) && (
                <Link href="/admin" className="button primary full">
                  <ShieldCheck size={17} /> Administração
                </Link>
              )}
              <div className="sidebar-divider" />
              <SignOut />
              <p className="caption">
                Favoritos e casos aprendidos continuam salvos apenas no
                navegador.
              </p>
            </aside>
          </div>
        </>
      ) : (
        <div className="auth-layout">
          <div className="auth-intro">
            <p className="eyebrow">
              <span />
              Bom ter você por aqui
            </p>
            <h1>
              Seu próximo desafio
              <br />
              começa com um giro.
            </h1>
            <p>
              Crie uma conta para se inscrever nos campeonatos, enviar suas
              tentativas e acompanhar a revisão.
            </p>
            <div className="auth-benefit">
              <LockKeyhole size={23} />
              <span>
                Seu e-mail é usado para acesso.
                <br />
                Ele não aparece no perfil público.
              </span>
            </div>
            <Link href="/algoritmos" className="text-button">
              Só quero explorar o acervo <ArrowRight size={16} />
            </Link>
          </div>
          <section className="panel auth-panel">
            <div className="auth-tabs">
              <button
                onClick={() => {
                  setMode("login");
                  setError("");
                }}
                className={mode === "login" ? "selected" : ""}
                aria-pressed={mode === "login"}
              >
                Entrar
              </button>
              <button
                onClick={() => {
                  setMode("register");
                  setError("");
                }}
                className={mode === "register" ? "selected" : ""}
                aria-pressed={mode === "register"}
              >
                Criar conta
              </button>
            </div>
            <h2>
              {mode === "login" ? "Bem-vindo de volta" : "Vamos nos conhecer?"}
            </h2>
            <p className="muted">
              {mode === "login"
                ? "Use o e-mail e a senha do seu cadastro."
                : "Preencha seus dados. Os campos opcionais podem ficar para depois."}
            </p>
            {sessionError && (
              <Notice kind="error">
                {sessionError}
                <button className="text-button" onClick={refreshSession}>
                  Tentar novamente
                </button>
              </Notice>
            )}
            <form onSubmit={authenticate} key={mode}>
              {mode === "register" && (
                <label className="field">
                  <span>Nome de exibição</span>
                  <input
                    name="displayName"
                    autoComplete="name"
                    required
                    minLength={2}
                    maxLength={100}
                  />
                </label>
              )}
              <label className="field">
                <span>E-mail</span>
                <input
                  type="email"
                  name="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                />
              </label>
              <label className="field">
                <span>Senha</span>
                <input
                  type="password"
                  name="password"
                  autoComplete={
                    mode === "login" ? "current-password" : "new-password"
                  }
                  required
                  minLength={mode === "register" ? 12 : 1}
                  maxLength={256}
                />
                {mode === "register" && (
                  <small>
                    Use pelo menos 12 caracteres. Não reutilize uma senha de
                    outro serviço.
                  </small>
                )}
              </label>
              {mode === "register" && (
                <div className="form-grid">
                  <label className="field">
                    <span>Cidade (opcional)</span>
                    <input
                      name="city"
                      autoComplete="address-level2"
                      maxLength={100}
                    />
                  </label>
                  <label className="field">
                    <span>ID WCA (opcional)</span>
                    <input
                      name="wcaId"
                      placeholder="2010ABCD01"
                      pattern="[0-9]{4}[A-Z]{4}[0-9]{2}"
                      maxLength={10}
                    />
                  </label>
                </div>
              )}
              {error && <Notice kind="error">{error}</Notice>}
              <button className="button primary full" disabled={busy}>
                {busy
                  ? "Aguarde…"
                  : mode === "login"
                    ? "Entrar na conta"
                    : "Criar minha conta"}
                <ArrowRight size={17} />
              </button>
            </form>
            <WcaLogin />
            <p className="caption">
              A conta é destinada à participação neste site. Não é uma conta da
              WCA.
            </p>
          </section>
        </div>
      )}
      <AuthTools signedIn={!!user} onSessionChange={refreshSession} />
      {user && <NotificationPreferences key={user.id} />}
      {user && <PrivacyTools onDeleted={refreshSession} />}
    </div>
  );
}
function OrganizerRequest({ role }: { role: "ADMIN" | "ORGANIZER" | "COMPETITOR" }) {
  const resource = useApi<OrganizerApplication | null>("/organizer-application");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function request() {
    setBusy(true); setError("");
    try {
      await api("/organizer-application", "POST", {});
      resource.reload();
    } catch (e) { setError((e as Error).message); resource.reload(); }
    finally { setBusy(false); }
  }
  return <section className="panel">
    <h2>Organização da comunidade</h2>
    {resource.loading ? <Loading /> : resource.error ? <ErrorBox message={resource.error} retry={resource.reload} /> : resource.data ? <>
      <p className="badge">{resource.data.status === "PENDING" ? "Solicitação pendente" : resource.data.status === "APPROVED" ? "Solicitação aprovada" : "Solicitação rejeitada"}</p>
      {resource.data.reason && <p className="muted">Motivo: {resource.data.reason}</p>}
      <p className="caption">A solicitação é única. O acesso só é concedido após aprovação pela administração.</p>
    </> : role === "COMPETITOR" ? <>
      <p className="muted">Solicite uma vez o papel de organizador. A administração analisará seu pedido antes de liberar o acesso.</p>
      <button type="button" className="button secondary" disabled={busy} onClick={request}>{busy ? "Enviando…" : "Solicitar acesso de organizador"}</button>
    </> : <p className="muted">Você já tem acesso à equipe.</p>}
    {error && <Notice kind="error">{error}</Notice>}
  </section>;
}
function ProfileForm() {
  const { user, refreshSession } = useSite();
  const [photo, setPhoto] = useState(user?.photoUrl || "");
  const [error, setError] = useState(""),
    [success, setSuccess] = useState(false),
    [busy, setBusy] = useState(false);
  if (!user) return null;
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setError("");
    setSuccess(false);
    setBusy(true);
    try {
      await api(
        "/profile",
        "PATCH",
        Object.fromEntries(
          ["displayName", "city", "photoUrl", "wcaId"].map((k) => [
            k,
            f.get(k),
          ]),
        ),
      );
      refreshSession();
      setSuccess(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <h2>Seu perfil</h2>
      <p className="muted">
        Seu nome, cidade e ID WCA podem ser exibidos nos campeonatos.
      </p>
      <form onSubmit={save}>
        <label className="field">
          <span>Nome de exibição</span>
          <input
            name="displayName"
            required
            minLength={2}
            maxLength={100}
            defaultValue={user.displayName}
          />
        </label>
        <div className="form-grid">
          <label className="field">
            <span>Cidade</span>
            <input
              name="city"
              autoComplete="address-level2"
              defaultValue={user.city || ""}
              maxLength={100}
            />
          </label>
          <label className="field">
            <span>ID WCA (opcional)</span>
            <input
              name="wcaId"
              pattern="[0-9]{4}[A-Z]{4}[0-9]{2}"
              defaultValue={user.wcaId || ""}
              maxLength={10}
            />
          </label>
        </div>
        <label className="field">
          <span>URL da foto (opcional)</span>
          <input
            name="photoUrl"
            type="url"
            value={photo}
            onChange={event => setPhoto(event.target.value)}
            placeholder="https://…"
          />
          <small>
            Informe um endereço público de imagem. Deixe em branco para usar o
            avatar padrão.
          </small>
        </label>
        <MediaUpload kind="photo" onUploaded={setPhoto} />
        {error && <Notice kind="error">{error}</Notice>}
        {success && <Notice kind="success">Perfil atualizado.</Notice>}
        <button disabled={busy} className="button primary">
          {busy ? "Salvando…" : "Salvar perfil"}
        </button>
      </form>
    </section>
  );
}
