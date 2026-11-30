import { resultKind, type Puzzle } from "../lib/modalities";
import { resultLabel, type Attempt } from "../lib/scoring";
import type { Advancement } from "./types";

export function parseTime(value: string): number | null {
  const match = /^(?:(\d+):([0-5]\d)|(\d+))(?:[.,](\d{1,2}))?$/.exec(
    value.trim(),
  );
  if (!match) return null;
  const seconds = match[1]
    ? Number(match[1]) * 60 + Number(match[2])
    : Number(match[3]);
  const result = seconds * 100 + Number((match[4] || "").padEnd(2, "0"));
  return Number.isSafeInteger(result) && result > 0 ? result : null;
}
export function formatTime(cs: number | null | undefined): string {
  if (cs == null) return "DNF";
  const seconds = Math.floor(cs / 100);
  return `${seconds >= 60 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : seconds},${String(cs % 100).padStart(2, "0")}`;
}
export function advancementLabel(puzzle: Puzzle, advancement: Advancement): string {
  if (advancement.type === "RANK") {
    if (advancement.value === 1) return "Avança quem ficou em primeiro lugar na rodada anterior, incluindo empates.";
    return `Avançam os ${advancement.value} primeiros da rodada anterior, incluindo empates na última posição elegível.`;
  }
  const value = resultKind(puzzle) === "time" ? formatTime(advancement.value) : resultLabel(puzzle, advancement.value);
  return `Avança quem obtiver um resultado melhor que ${value} na rodada anterior.`;
}

export function attemptLabel(puzzle: Puzzle, attempt: Attempt): string {
  if (attempt.penalty === "DNF") return "DNF";
  if (resultKind(puzzle) === "moves") return resultLabel(puzzle, attempt.moves ?? null);
  if (resultKind(puzzle) === "multi") {
    if (attempt.solved === undefined || attempt.attempted === undefined || attempt.timeCs == null) return "DNF";
    const time = resultLabel("333", attempt.timeCs);
    return `${attempt.solved}/${attempt.attempted} em ${time}`;
  }
  if (attempt.timeCs == null) return "DNF";
  const penalized = attempt.penalty === "PLUS2";
  return `${resultLabel(puzzle, attempt.timeCs + (penalized ? 200 : 0))}${penalized ? " (+2)" : ""}`;
}

export function safeReturnTo(value: string | null, origin: string): string | undefined {
  if (!value?.startsWith("/") || /[\u0000-\u001f\u007f\\]/.test(value)) return undefined;
  try {
    const base = new URL(origin);
    const url = new URL(value, base.origin);
    if (url.origin !== base.origin || !["http:", "https:"].includes(url.protocol)) return undefined;
    // A path beginning // would become a network-path redirect when reused.
    if (url.pathname.startsWith("//")) return undefined;
    return url.pathname + url.search + url.hash;
  } catch {
    return undefined;
  }
}

export function safeUrl(value?: string): string | undefined {
  try {
    const url = new URL(value || "");
    return ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}
export function contactHref(value?: string): string | undefined {
  if (!value) return undefined;
  const url = safeUrl(value);
  if (url) return url;
  const email = value.startsWith("mailto:") ? value.slice(7) : value;
  return /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email)
    ? `mailto:${email}`
    : undefined;
}
export function filterAlgorithms<
  T extends {
    name: string;
    category: string;
    algorithm: string;
    notes?: string;
  },
>(items: T[], query: string, category: string): T[] {
  const normalize = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  return items.filter(
    (item) =>
      (category === "ALL" || item.category === category) &&
      normalize(`${item.name} ${item.algorithm} ${item.notes || ""}`).includes(
        normalize(query.trim()),
      ),
  );
}
export function dateLabel(value?: string): string {
  if (!value) return "Data a definir";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Data a definir"
    : new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "America/Recife",
      }).format(date);
}
export function localDate(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - 3 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 16);
}
export function isoDate(value: string): string {
  return new Date(`${value}:00-03:00`).toISOString();
}
