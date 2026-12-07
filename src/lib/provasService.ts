import { supabase } from "@/integrations/supabase/client";
import type { Order } from "@/types/order";
import type { VeiculoCategoria } from "@/types/delivery";
import { cleanOsNumber } from "@/lib/orderRelationsService";

export type ProvaStage =
  | "aguardando_envio"
  | "atribuido_ida"
  | "em_rota_ida"
  | "com_cliente"
  | "aguardando_retorno"
  | "devolvida";

export interface ProvaStageConfig {
  id: ProvaStage;
  label: string;
  badgeClass: string;
}

export const PROVA_STAGE_CONFIG: Record<ProvaStage, ProvaStageConfig> = {
  aguardando_envio: {
    id: "aguardando_envio",
    label: "Aguardando Envio",
    badgeClass: "bg-slate-500/15 text-slate-300 border-slate-500/40",
  },
  atribuido_ida: {
    id: "atribuido_ida",
    label: "Ida Atribuída",
    badgeClass: "bg-sky-500/15 text-sky-300 border-sky-500/40",
  },
  em_rota_ida: {
    id: "em_rota_ida",
    label: "Em Rota (Ida)",
    badgeClass: "bg-amber-500/15 text-amber-300 border-amber-500/40",
  },
  com_cliente: {
    id: "com_cliente",
    label: "Com o Cliente",
    badgeClass: "bg-indigo-500/20 text-indigo-300 border-indigo-400/50",
  },
  aguardando_retorno: {
    id: "aguardando_retorno",
    label: "Retorno (Coleta)",
    badgeClass: "bg-purple-500/20 text-purple-300 border-purple-400/50",
  },
  devolvida: {
    id: "devolvida",
    label: "Devolvida / Concluída",
    badgeClass: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
  },
};

function normalizeTipoEntrega(tipo?: string[] | string | null): string[] {
  if (Array.isArray(tipo)) return tipo.map((t) => String(t).toLowerCase());
  if (typeof tipo === "string" && tipo.trim()) return [tipo.trim().toLowerCase()];
  return [];
}

/**
 * Identifica de forma estrita se o registro em `orders` é uma entrega de PROVA
 * (sub-ordem P..., marcada com is_prova_entrega, setor 'provas' ou gestao_prova),
 * mantendo as O.S. principais de serviços prontos 100% isoladas.
 */
export function isProofDeliveryOrder(order: Partial<Order> | any): boolean {
  if (!order) return false;
  const te = normalizeTipoEntrega(order.tipo_entrega);
  const titleUpper = String(order.titulo || "").trim().toUpperCase();

  if (order.setor === "provas") return true;
  if (Boolean(order.is_prova_entrega)) return true;
  if (te.includes("gestao_prova")) return true;
  if (te.includes("prova_digital") && (Boolean(order.parent_order_id) || titleUpper.startsWith("P"))) {
    return true;
  }
  if (Boolean(order.parent_order_id) && titleUpper.startsWith("P")) return true;
  return false;
}

/**
 * Calcula a etapa atual do ciclo Ida e Volta da Prova.
 */
export function getProvaStage(order: Partial<Order> | any): ProvaStage {
  if (!order) return "aguardando_envio";
  const st = order.setor_status;
  const deliv = order.status_entrega || "pendente";
  const te = normalizeTipoEntrega(order.tipo_entrega);
  const isReturnLeg = st === "aguardando_retorno" || te.includes("coleta_prova");

  if (st === "devolvida" || order.arquivado) return "devolvida";
  if (isReturnLeg) {
    return deliv === "entregue" ? "devolvida" : "aguardando_retorno";
  }
  if (st === "com_cliente" || deliv === "entregue") return "com_cliente";
  if (deliv === "em_rota" || deliv === "no_local") return "em_rota_ida";
  if (deliv === "atribuido") return "atribuido_ida";
  return "aguardando_envio";
}

/**
 * Retorna informações visuais para o Quadro de Rotas e App Entregador.
 */
export function getProofRouteBadge(order: Partial<Order> | any): {
  isReturn: boolean;
  label: string;
  badgeClass: string;
} | null {
  if (!isProofDeliveryOrder(order)) return null;
  const stage = getProvaStage(order);
  const te = normalizeTipoEntrega(order.tipo_entrega);
  const isReturn = stage === "aguardando_retorno" || te.includes("coleta_prova");

  if (isReturn) {
    return {
      isReturn: true,
      label: "PROVA • RETIRAR VOLTA",
      badgeClass: "bg-purple-500/20 text-purple-300 border-purple-500/40",
    };
  }
  return {
    isReturn: false,
    label: "PROVA • IDA",
    badgeClass: "bg-sky-500/20 text-sky-300 border-sky-500/40",
  };
}

/**
 * Busca dados de uma O.S. principal pelo número para preencher automaticamente o cadastro de Prova.
 */
export async function lookupMainOrderByOsNumber(osNumber: string): Promise<Order | null> {
  const clean = cleanOsNumber(osNumber).replace(/^0+/, "") || osNumber.trim();
  if (!clean) return null;

  const { data } = await supabase
    .from("orders")
    .select("*")
    .is("parent_order_id", null)
    .ilike("titulo", `%${clean}%`)
    .order("created_at", { ascending: false })
    .limit(10);

  if (!data || data.length === 0) return null;
  const list = data as unknown as Order[];
  const exact = list.find((o) => (cleanOsNumber(o.titulo).replace(/^0+/, "") || o.titulo) === clean);
  return exact || list[0];
}

/**
 * Cria uma entrega de Prova isolada vinculada ao número da O.S., sem alterar a entrega final do serviço.
 */
export async function createProvaDelivery(params: {
  numeroOs: string;
  cliente: string;
  descricao?: string;
  enderecoProva: string;
  destinatarioAc?: string;
  obsProva?: string;
  vendedor?: string | null;
  tipoVeiculo?: VeiculoCategoria | "retira" | null;
  dataLimite?: string | null;
  parentOrderId?: string | null;
  userId?: string | null;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const clean = cleanOsNumber(params.numeroOs) || params.numeroOs.trim().replace(/^P/i, "");
    const proofTitulo = `P${clean}`;
    const veiculoTag = params.tipoVeiculo || "moto";

    const { error } = await (supabase.from("orders") as any).insert({
      titulo: proofTitulo,
      cliente: params.cliente.trim().toUpperCase(),
      descricao: params.descricao?.trim()
        ? `Prova Digital - ${params.descricao.trim()}`
        : `Prova Digital - O.S. ${clean}`,
      vendedor: params.vendedor || null,
      entrega_endereco: params.enderecoProva.trim() || null,
      destinatario: params.destinatarioAc?.trim() || null,
      obs_prova: params.obsProva?.trim() || null,
      tipo_veiculo_entrega: veiculoTag === "carro" ? "carro" : "moto",
      tipo_entrega: ["gestao_prova", "prova_digital", veiculoTag],
      entrega_data_limite: params.dataLimite || null,
      parent_order_id: params.parentOrderId || null,
      prova_digital: true,
      status_entrega: "pendente",
      setor: "provas",
      setor_status: "aguardando_envio",
      status: "arquivo_liberado",
      arquivado: false,
      posicao: 9999,
      criado_por: params.userId || null,
      atualizado_por: params.userId || null,
    });

    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao cadastrar entrega de prova." };
  }
}

/**
 * Solicita o retorno físico da prova que está com o cliente, abrindo uma nova perna de coleta para rota.
 */
export async function requestProvaReturn(
  orderId: string,
  currentTipoEntrega?: string[] | string | null
): Promise<{ success: boolean; error?: string }> {
  try {
    const baseTags = normalizeTipoEntrega(currentTipoEntrega).filter((t) => t !== "coleta_prova");
    if (!baseTags.includes("gestao_prova")) baseTags.push("gestao_prova");
    baseTags.push("coleta_prova");

    const { error } = await (supabase.from("orders") as any)
      .update({
        setor_status: "aguardando_retorno",
        status_entrega: "pendente",
        tipo_entrega: baseTags,
        rota_numero: null,
        rota_sequencia: null,
        entregador_id: null,
        entregue_em: null,
        entregue_para: null,
      })
      .eq("id", orderId);

    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao solicitar retorno da prova." };
  }
}

/**
 * Marca que a prova foi entregue ao cliente (sem precisar esperar atualização manual).
 */
export async function markProvaComCliente(orderId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await (supabase.from("orders") as any)
      .update({
        setor_status: "com_cliente",
        status_entrega: "entregue",
        entregue_em: new Date().toISOString(),
      })
      .eq("id", orderId);

    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao atualizar status da prova." };
  }
}

/**
 * Conclui o ciclo da prova (prova devolvida à gráfica ou aprovada sem necessidade de coleta física).
 */
export async function completeProvaCycle(orderId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await (supabase.from("orders") as any)
      .update({
        setor_status: "devolvida",
        status_entrega: "entregue",
        arquivado: true,
        entregue_em: new Date().toISOString(),
      })
      .eq("id", orderId);

    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao encerrar prova." };
  }
}

/**
 * Permite alterar manualmente a etapa de uma prova para qualquer estágio (Ida e Volta),
 * útil quando os entregadores não utilizarem o app no celular.
 */
export async function setProvaStageManual(
  orderId: string,
  stage: ProvaStage,
  currentTipoEntrega?: string[] | string | null
): Promise<{ success: boolean; error?: string }> {
  try {
    const baseTags = normalizeTipoEntrega(currentTipoEntrega).filter((t) => t !== "coleta_prova");
    if (!baseTags.includes("gestao_prova")) baseTags.push("gestao_prova");
    if (stage === "aguardando_retorno") {
      baseTags.push("coleta_prova");
    }

    const nowIso = new Date().toISOString();
    const payload: Record<string, any> = {
      setor_status: stage,
      tipo_entrega: baseTags,
      updated_at: nowIso,
    };

    if (stage === "aguardando_envio") {
      payload.status_entrega = "pendente";
      payload.arquivado = false;
      payload.entregue_em = null;
    } else if (stage === "atribuido_ida") {
      payload.status_entrega = "atribuido";
      payload.arquivado = false;
      payload.entregue_em = null;
    } else if (stage === "em_rota_ida") {
      payload.status_entrega = "em_rota";
      payload.arquivado = false;
      payload.entregue_em = null;
    } else if (stage === "com_cliente") {
      payload.status_entrega = "entregue";
      payload.arquivado = false;
      payload.entregue_em = nowIso;
    } else if (stage === "aguardando_retorno") {
      payload.status_entrega = "pendente";
      payload.arquivado = false;
      payload.entregue_em = null;
    } else if (stage === "devolvida") {
      payload.status_entrega = "entregue";
      payload.arquivado = true;
      payload.entregue_em = nowIso;
    }

    const { error } = await (supabase.from("orders") as any)
      .update(payload)
      .eq("id", orderId);

    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao atualizar etapa da prova." };
  }
}
