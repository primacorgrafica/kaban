import { OrderStatus } from "@/types/order";

/**
 * Obtém o número da revisão da ordem.
 * Prioridade:
 * 1. Tag no campo `observacao` (ex: "[REV1]", "[REV2]" ou "[REV:1]")
 * 2. Campo explícito `revisao` (number >= 1)
 * 3. Default: 0 (Versão original / sem revisão)
 */
export function getOrderRevision(order?: { revisao?: number | null; observacao?: string | null } | null): number {
  if (!order) return 0;
  if (order.observacao) {
    const match = order.observacao.match(/\[REV:?(\d+)\]/i);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num >= 1) return num;
    }
  }
  if (typeof order.revisao === "number") {
    const rev = Math.floor(order.revisao);
    if (rev >= 1) return rev;
  }
  return 0;
}

/**
 * Limpa a tag de revisão do texto de observação para exibição limpa na interface.
 */
export function cleanObservationRevision(obs?: string | null): string {
  if (!obs) return "";
  return obs.replace(/\[REV:?\d+\]\s*/gi, "").trim();
}

/**
 * Atualiza ou insere a tag de revisão no texto de observação para persistência resiliente.
 */
export function setObservationRevision(obs: string | null | undefined, rev: number): string {
  const current = obs || "";
  const cleaned = cleanObservationRevision(current);
  if (rev < 1) return cleaned;
  const tag = `[REV${rev}]`;
  return cleaned ? `${tag} ${cleaned}` : tag;
}

/**
 * Determina se a movimentação de status representa um retorno para Preparação
 * (ex: vindo de Aguardando Aprovação, Produzindo Prova, Paralisado ou Arquivo Liberado).
 */
export function isReturnToPreparation(fromStatus: OrderStatus, toStatus: OrderStatus): boolean {
  return (
    toStatus === "preparando_arquivo" &&
    fromStatus !== "preparando_arquivo" &&
    fromStatus !== "fila_de_entrada"
  );
}

/**
 * Determina se o prazo anterior deve ser limpo ao transformar a O.S. em uma nova revisão (REV).
 */
export function shouldClearDeadlineOnRevision(
  fromStatus: OrderStatus,
  toStatus: OrderStatus,
  previousRev: number,
  nextRev: number
): boolean {
  return nextRev >= 1 && nextRev > previousRev && isReturnToPreparation(fromStatus, toStatus);
}

/**
 * Determina se a movimentação para "Produzindo Prova" envolve uma O.S. em revisão (REV >= 1),
 * exigindo a definição de um novo prazo (ou confirmação de sem prazo) para reiniciar a contagem.
 */
export function requiresNewDeadlineForProof(
  order: { revisao?: number | null; observacao?: string | null } | null | undefined,
  fromStatus: OrderStatus,
  toStatus: OrderStatus
): boolean {
  if (!order) return false;
  return (
    toStatus === "aguardando_prova" &&
    fromStatus !== "aguardando_prova" &&
    getOrderRevision(order) >= 1
  );
}

/**
 * Formata uma Date para string aceita por inputs `datetime-local` no fuso local (YYYY-MM-DDTHH:mm).
 */
export function toLocalDatetimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  return `${y}-${m}-${d}T${hh}:${mm}`;
}
