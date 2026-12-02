export type MuralTipo = "urgente" | "importante" | "info";

export interface MuralAlerta {
  id: string;
  titulo: string;
  mensagem: string;
  tipo: MuralTipo;
  ativo: boolean;
  criado_por?: string | null;
  autor_nome?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface MuralAlertaInput {
  titulo: string;
  mensagem: string;
  tipo?: MuralTipo;
  ativo?: boolean;
  created_at?: string;
}

export type StatusSetorKey = "pre_impressao" | "digital" | "producao" | "expedicao";
export type StatusAlertaNivel = "amarelo" | "vermelho";
export type StatusPrazoTipo = "horas" | "dias" | "manual";

export const STATUS_SETORES: Array<{ key: StatusSetorKey; label: string }> = [
  { key: "pre_impressao", label: "PRÉ-IMPRESSÃO" },
  { key: "digital", label: "DIGITAL" },
  { key: "producao", label: "PRODUÇÃO" },
  { key: "expedicao", label: "EXPEDIÇÃO" },
];

export interface ParsedStatusAlerta {
  alerta: MuralAlerta;
  setor: StatusSetorKey;
  setorLabel: string;
  nivel: StatusAlertaNivel;
  motivo: string;
  expiresAt: string | null; // ISO string ou null se manual
}

const STATUS_PREFIX_REGEX = /^\[STATUS_SETOR:([^|\]]+)\|([^|\]]+)\|([^\]]+)\]/;

export function buildStatusAlertaTitle(
  setor: StatusSetorKey,
  nivel: StatusAlertaNivel,
  expiresAt: string | null
): string {
  return `[STATUS_SETOR:${setor}|${nivel}|${expiresAt || "MANUAL"}]`;
}

export function buildStatusAlertaMessage(setor: StatusSetorKey, motivo: string): string {
  const label = STATUS_SETORES.find((s) => s.key === setor)?.label || setor.toUpperCase();
  return `${label} — ${motivo.trim()}`;
}

export function parseStatusAlerta(alerta: MuralAlerta): ParsedStatusAlerta | null {
  const match = (alerta.titulo || "").match(STATUS_PREFIX_REGEX);
  if (!match) return null;

  const setor = match[1] as StatusSetorKey;
  const nivel = match[2] as StatusAlertaNivel;
  const rawExp = match[3];
  const expiresAt = rawExp && rawExp !== "MANUAL" ? rawExp : null;

  const setorLabel = STATUS_SETORES.find((s) => s.key === setor)?.label || setor.toUpperCase();
  const msgPrefix = `${setorLabel} — `;
  const motivo = alerta.mensagem.startsWith(msgPrefix)
    ? alerta.mensagem.slice(msgPrefix.length)
    : alerta.mensagem;

  return {
    alerta,
    setor,
    setorLabel,
    nivel,
    motivo,
    expiresAt,
  };
}

export function isStatusAlertaExpired(parsed: ParsedStatusAlerta, now = new Date()): boolean {
  if (!parsed.expiresAt) return false;
  const expTime = new Date(parsed.expiresAt).getTime();
  if (isNaN(expTime)) return false;
  return now.getTime() >= expTime;
}
