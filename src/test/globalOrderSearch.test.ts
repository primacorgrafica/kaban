import { describe, it, expect } from "vitest";
import {
  getOrderLocationInfo,
  sanitizePostgrestSearch,
  rankGlobalSearchResults,
} from "@/lib/globalOrderSearch";
import type { Order } from "@/types/order";

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: "id-1",
    titulo: "74051",
    descricao: "3.000 LIVRETOS",
    cliente: "VBR ARTES GRAFICAS",
    observacao: null,
    status: "fila_de_entrada",
    arquivado: false,
    criado_por: null,
    atualizado_por: null,
    created_at: "2026-12-23T10:00:00.000Z",
    updated_at: "2026-12-24T08:08:00.000Z",
    posicao: 0,
    saida_direta: false,
    prova_digital: false,
    prova_email: false,
    prioridade: "normal",
    endereco_entrega: null,
    destinatario: null,
    entregue_para: null,
    entregue_por: null,
    entregue_em: null,
    urgente: false,
    digital_color: false,
    digital_pb: false,
    urgente_prova: false,
    urgente_impressao: false,
    urgente_acabamento: false,
    urgente_expedicao: false,
    prazo: null,
    setor: null,
    setor_status: "entrada",
    maquina: null,
    pausado: false,
    pausado_em: null,
    tempo_pausado_ms: 0,
    vendedor: null,
    operador: null,
    tipo_trabalho: null,
    equipamentos: [],
    acabamentos: [],
    processos: [],
    nf: null,
    protocolo: null,
    empresa_entrega: null,
    obs_entrega: null,
    obs_prova: null,
    parent_order_id: null,
    tipo_entrega: [],
    entrega_para: null,
    entrega_endereco: null,
    entrega_ac: null,
    entrega_data_limite: null,
    fat_cnpj_ok: false,
    fat_cnpj_obs: null,
    fat_retencao_iss_ok: false,
    fat_retencao_iss_obs: null,
    fat_retencoes_federais_ok: false,
    fat_retencoes_federais_obs: null,
    fat_limite_emissao_ok: false,
    fat_limite_emissao_obs: null,
    fat_envio_nf_ok: false,
    fat_envio_nf_obs: null,
    fat_ocpp_ok: false,
    fat_ocpp_obs: null,
    fat_restricao_credito_ok: false,
    fat_restricao_credito_obs: null,
    fat_cnpj_pendente: false,
    fat_retencao_iss_pendente: false,
    fat_retencoes_federais_pendente: false,
    fat_limite_emissao_pendente: false,
    fat_envio_nf_pendente: false,
    fat_ocpp_pendente: false,
    fat_restricao_credito_pendente: false,
    om_numero: null,
    categoria_manut: null,
    equipamento_manut: null,
    setor_manut: null,
    solucao: null,
    fornecedor_manut: null,
    endereco_manut: null,
    responsavel_manut: null,
    oc_numero: null,
    categoria_compra: null,
    responsavel_compra: null,
    fornecedor_compra: null,
    vendedor_compra: null,
    endereco_compra: null,
    nc_numero: null,
    reclamante_nc: null,
    categoria_nc: null,
    endereco_nc: null,
    os_ref_nc: null,
    ...overrides,
  };
}

describe("globalOrderSearch helpers", () => {
  it("resolves exact sector, stage, and route for orders anywhere in the system", () => {
    expect(getOrderLocationInfo(makeOrder({ setor: null, status: "aguardando_prova" }))).toMatchObject({
      sectorLabel: "Pré-Impressão",
      stageLabel: "Produzindo Prova",
      route: "/pre",
    });

    expect(getOrderLocationInfo(makeOrder({ setor: "ctp", setor_status: "producao" }))).toMatchObject({
      sectorLabel: "CTP",
      stageLabel: "Produção",
      route: "/ctp",
    });

    expect(getOrderLocationInfo(makeOrder({ setor: "digital", setor_status: "entrada" }))).toMatchObject({
      sectorLabel: "Digital",
      stageLabel: "Entrada",
      route: "/digital",
    });

    expect(getOrderLocationInfo(makeOrder({ setor: "offset", setor_status: "producao", maquina: "Komori" }))).toMatchObject({
      route: "/producao",
      stageLabel: "producao • Komori",
    });

    expect(getOrderLocationInfo(makeOrder({ setor: "expedicao", setor_status: "rota_manha", status_entrega: "em_rota" }))).toMatchObject({
      sectorLabel: "Expedição",
      stageLabel: "Rota Manhã (Em Rota)",
      route: "/expedicao",
    });

    expect(getOrderLocationInfo(makeOrder({ setor: "compras", setor_status: "cotacao" }))).toMatchObject({
      sectorLabel: "Compras",
      stageLabel: "Cotação",
      route: "/compras",
    });

    expect(getOrderLocationInfo(makeOrder({ setor: "inspecao", setor_status: "inspecao" }))).toMatchObject({
      sectorLabel: "Inspeção",
      stageLabel: "Inspeção",
      route: "/inspecao",
    });

    expect(getOrderLocationInfo(makeOrder({ arquivado: true, entregue_em: "2026-12-24T08:00:00Z" }))).toMatchObject({
      sectorLabel: "O.S. Concluídas",
      stageLabel: "Entregue / Concluída",
      route: "/arquivados",
    });
  });

  it("sanitizes unsafe PostgREST characters", () => {
    expect(sanitizePostgrestSearch("74051, (teste)*")).toBe("74051 teste");
  });

  it("ranks exact O.S. number matches and active orders first", () => {
    const partial = makeOrder({ id: "1", titulo: "740510", arquivado: false, updated_at: "2026-12-24T09:00:00Z" });
    const archivedExact = makeOrder({ id: "2", titulo: "74051", arquivado: true, updated_at: "2026-12-20T09:00:00Z" });
    const activeExact = makeOrder({ id: "3", titulo: "74051", arquivado: false, updated_at: "2026-12-24T08:00:00Z" });
    const subOrderExact = makeOrder({ id: "4", titulo: "74051", arquivado: false, parent_order_id: "3", updated_at: "2026-12-24T09:30:00Z" });

    const ranked = rankGlobalSearchResults([partial, archivedExact, subOrderExact, activeExact, activeExact], "74051");
    expect(ranked.map((r) => r.id)).toEqual(["3", "4", "2", "1"]);
  });
});
