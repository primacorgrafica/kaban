import { supabase } from "@/integrations/supabase/client";
import { Order, STATUS_CONFIG, OrderStatus } from "@/types/order";
import { DEPARTMENT_MAP, Department } from "@/types/production";
import { cleanOsNumber, getSectorFriendlyLabel } from "@/lib/orderRelationsService";
import { getProvaStage, PROVA_STAGE_CONFIG, isProofDeliveryOrder } from "@/lib/provasService";

export interface OrderLocationInfo {
  sectorLabel: string;
  stageLabel: string;
  fullLabel: string;
  route: string;
  badgeClass: string;
}

const PRE_PRESS_STATUS_ALIASES: Record<string, OrderStatus> = {
  paralisado: "aguardando_novo_arquivo",
  operador_2: "preparando_arquivo",
  operador_3: "preparando_arquivo",
};

const DELIVERY_STATUS_LABELS: Record<string, string> = {
  pendente: "Pendente",
  atribuido: "Atribuída",
  em_rota: "Em Rota",
  no_local: "No Local",
  entregue: "Entregue",
  insucesso: "Insucesso",
};

/**
 * Resolve o setor, etapa atual, rota e estilo visual de qualquer O.S. do sistema.
 */
export function getOrderLocationInfo(order: Partial<Order>): OrderLocationInfo {
  if (order.arquivado) {
    const stageLabel = order.entregue_em ? "Entregue / Concluída" : "Arquivada";
    return {
      sectorLabel: "O.S. Concluídas",
      stageLabel,
      fullLabel: `O.S. Concluídas → ${stageLabel}`,
      route: "/arquivados",
      badgeClass: "bg-slate-500/15 text-slate-300 border-slate-500/40",
    };
  }

  const rawSector = (order.setor || "").toLowerCase().trim();

  // Gestão de Provas
  if (rawSector === "provas" || isProofDeliveryOrder(order)) {
    const stage = getProvaStage(order);
    const stageLabel = PROVA_STAGE_CONFIG[stage]?.label || "Em andamento";
    return {
      sectorLabel: "Gestão de Provas",
      stageLabel,
      fullLabel: `Gestão de Provas → ${stageLabel}`,
      route: "/expedicao/provas",
      badgeClass: "bg-cyan-500/15 text-cyan-300 border-cyan-500/40",
    };
  }

  // Pré-Impressão (sem setor ou setor legado desenvolvimento/pre_impressao)
  if (!rawSector || rawSector === "pre_impressao" || rawSector === "desenvolvimento") {
    const rawStatus = (order.status || "fila_de_entrada") as string;
    const normalizedStatus = PRE_PRESS_STATUS_ALIASES[rawStatus] || (rawStatus as OrderStatus);
    const stageLabel = STATUS_CONFIG[normalizedStatus]?.label || rawStatus;
    return {
      sectorLabel: "Pré-Impressão",
      stageLabel,
      fullLabel: `Pré-Impressão → ${stageLabel}`,
      route: "/pre",
      badgeClass: "bg-sky-500/15 text-sky-300 border-sky-500/40",
    };
  }

  const deptConfig = DEPARTMENT_MAP[rawSector as Department];
  const sectorLabel = deptConfig?.label || getSectorFriendlyLabel(rawSector, false);
  const rawSetorStatus = (order.setor_status || "entrada").trim();
  const matchedStatus = deptConfig?.statuses.find((s) => s.id === rawSetorStatus);
  let stageLabel = matchedStatus?.label || rawSetorStatus;

  if (rawSector === "expedicao" && order.status_entrega && DELIVERY_STATUS_LABELS[order.status_entrega]) {
    stageLabel = `${stageLabel} (${DELIVERY_STATUS_LABELS[order.status_entrega]})`;
  }
  if (order.maquina) {
    stageLabel = `${stageLabel} • ${order.maquina}`;
  }

  let route = "/producao";
  let badgeClass = "bg-indigo-500/15 text-indigo-300 border-indigo-500/40";

  switch (rawSector) {
    case "ctp":
      route = "/ctp";
      badgeClass = "bg-cyan-500/15 text-cyan-300 border-cyan-500/40";
      break;
    case "digital":
      route = "/digital";
      badgeClass = "bg-blue-500/15 text-blue-300 border-blue-500/40";
      break;
    case "qualidade":
      route = "/qualidade";
      badgeClass = "bg-rose-500/15 text-rose-300 border-rose-500/40";
      break;
    case "inspecao":
      route = "/inspecao";
      badgeClass = "bg-teal-500/15 text-teal-300 border-teal-500/40";
      break;
    case "expedicao":
      route = "/expedicao";
      badgeClass = "bg-violet-500/15 text-violet-300 border-violet-500/40";
      break;
    case "compras":
      route = "/compras";
      badgeClass = "bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/40";
      break;
    case "manutencao":
      route = "/manutencao";
      badgeClass = "bg-amber-500/15 text-amber-300 border-amber-500/40";
      break;
    default:
      route = "/producao";
      badgeClass = "bg-emerald-500/15 text-emerald-300 border-emerald-500/40";
      break;
  }

  return {
    sectorLabel,
    stageLabel,
    fullLabel: stageLabel ? `${sectorLabel} → ${stageLabel}` : sectorLabel,
    route,
    badgeClass,
  };
}

/**
 * Sanitiza a string de busca para uso seguro dentro de filtros PostgREST `.or(...)`.
 */
export function sanitizePostgrestSearch(raw: string): string {
  return raw.replace(/[,()\\*]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Ordena e remove duplicatas dos resultados globais priorizando correspondência exata no número da O.S.
 * e ordens ativas antes das arquivadas.
 */
export function rankGlobalSearchResults(rows: Order[], rawQuery: string): Order[] {
  const q = rawQuery.trim().toLowerCase();
  const numericQuery = q.replace(/\D/g, "");
  const uniqueMap = new Map<string, Order>();

  for (const row of rows) {
    if (row?.id && !uniqueMap.has(row.id)) {
      uniqueMap.set(row.id, row);
    }
  }

  return Array.from(uniqueMap.values()).sort((a, b) => {
    const aNum = cleanOsNumber(a.titulo || "");
    const bNum = cleanOsNumber(b.titulo || "");
    const aExact = Boolean(numericQuery && (aNum === numericQuery || (a.titulo || "").trim().toLowerCase() === q));
    const bExact = Boolean(numericQuery && (bNum === numericQuery || (b.titulo || "").trim().toLowerCase() === q));
    if (aExact !== bExact) return aExact ? -1 : 1;

    if (Boolean(a.arquivado) !== Boolean(b.arquivado)) {
      return a.arquivado ? 1 : -1;
    }

    // Card principal antes de sub-ordem quando ambos dão match
    if (Boolean(a.parent_order_id) !== Boolean(b.parent_order_id)) {
      return a.parent_order_id ? 1 : -1;
    }

    return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
  });
}

/**
 * Busca global de O.S. em toda a tabela `orders` (todos os setores, etapas e arquivadas),
 * incluindo busca por número, cliente, descrição, vendedor, operador, O.S. anterior, observações e processos.
 */
export async function searchOrdersGlobally(rawQuery: string, limit = 60): Promise<Order[]> {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const sanitized = sanitizePostgrestSearch(trimmed);
  if (!sanitized) return [];

  const cleanNumeric = /^\d+$/.test(trimmed.replace(/^#+/, ""))
    ? trimmed.replace(/^#+/, "")
    : null;

  const orClauses = [
    `titulo.ilike.%${sanitized}%`,
    `cliente.ilike.%${sanitized}%`,
    `descricao.ilike.%${sanitized}%`,
    `vendedor.ilike.%${sanitized}%`,
    `operador.ilike.%${sanitized}%`,
    `os_anterior.ilike.%${sanitized}%`,
    `observacao.ilike.%${sanitized}%`,
    `entrega_para.ilike.%${sanitized}%`,
    `fornecedor_compra.ilike.%${sanitized}%`,
    `equipamento_manut.ilike.%${sanitized}%`,
  ];

  if (cleanNumeric) {
    const numVal = Number(cleanNumeric);
    if (Number.isSafeInteger(numVal)) {
      orClauses.push(`om_numero.eq.${numVal}`);
      orClauses.push(`oc_numero.eq.${numVal}`);
      orClauses.push(`nc_numero.eq.${numVal}`);
    }
  }

  const textQueryPromise = supabase
    .from("orders")
    .select("*")
    .or(orClauses.join(","))
    .order("arquivado", { ascending: true })
    .order("updated_at", { ascending: false })
    .limit(limit);

  // Busca também em `processos` nas ordens ativas (ex: PANTONE, FACA, CLICHE, LAM, CVM)
  const lower = trimmed.toLowerCase();
  const activeProcessQueryPromise = supabase
    .from("orders")
    .select("*")
    .eq("arquivado", false)
    .not("processos", "is", null)
    .order("updated_at", { ascending: false })
    .limit(400);

  const [textRes, procRes] = await Promise.all([textQueryPromise, activeProcessQueryPromise]);

  const combined: Order[] = [];
  if (!textRes.error && Array.isArray(textRes.data)) {
    combined.push(...(textRes.data as unknown as Order[]));
  }
  if (!procRes.error && Array.isArray(procRes.data)) {
    for (const row of procRes.data as unknown as Order[]) {
      if (
        Array.isArray(row.processos) &&
        row.processos.some((p) => String(p).toLowerCase().includes(lower))
      ) {
        combined.push(row);
      }
    }
  }

  return rankGlobalSearchResults(combined, trimmed).slice(0, limit);
}
