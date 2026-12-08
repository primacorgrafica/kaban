import { useEffect, useState, useCallback } from "react";
import { startOfWeek, endOfWeek, startOfMonth, endOfMonth, subDays } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { calcBusinessMs, computeDurationStats, DurationStats } from "@/lib/businessHours";
import { getOrderRevision } from "@/lib/orderRevision";

export type ReportPeriodType = "weekly" | "monthly";

export interface RevisionOrderItem {
  orderId: string;
  titulo: string;
  cliente: string;
  totalRevisoes: number;
}

export interface OperatorReportItem {
  operador: string;
  osPreparadas: number;
  tempoPreparo: DurationStats;
}

export interface PreimpressaoReportData {
  periodStart: Date;
  periodEnd: Date;
  osEntraram: number;
  osSairam: number;
  totalEntradasPreparacao: number;
  diferencaPreparacaoEntrada: number;
  provasProduzidas: number;
  revisoes: RevisionOrderItem[];
  totalRevisoesGeral: number;
  tempoEntradaAgAprovacao: DurationStats;
  tempoConfeccaoProva: DurationStats;
  tempoEntradaSaida: DurationStats;
  tempoAgAprovacao: DurationStats;
  operadores: OperatorReportItem[];
}

interface HistoryRow {
  order_id: string;
  status_anterior: string | null;
  status_novo: string | null;
  alterado_por?: string | null;
  created_at: string;
}

interface OrderRow {
  id: string;
  titulo: string;
  cliente: string;
  status: string;
  created_at: string;
  observacao?: string | null;
  responsavel?: string | null;
}

interface ProfileRow {
  user_id: string;
  nome: string | null;
}

export function usePreimpressaoReport(periodType: ReportPeriodType, referenceDate: Date, enabled: boolean) {
  const [data, setData] = useState<PreimpressaoReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    setError(null);

    try {
      const periodStart =
        periodType === "weekly"
          ? startOfWeek(referenceDate, { weekStartsOn: 1 })
          : startOfMonth(referenceDate);
      const periodEnd =
        periodType === "weekly"
          ? endOfWeek(referenceDate, { weekStartsOn: 1 })
          : endOfMonth(referenceDate);

      // Janela de lookback de 45 dias para capturar entradas de O.S. que saíram no período
      const lookbackStart = subDays(periodStart, 45).toISOString();
      const periodStartIso = periodStart.toISOString();
      const periodEndIso = periodEnd.toISOString();

      const [
        { data: histRows, error: histErr },
        { data: orderRows, error: ordErr },
        { data: profileRows },
      ] = await Promise.all([
        supabase
          .from("order_status_history")
          .select("order_id, status_anterior, status_novo, alterado_por, created_at")
          .gte("created_at", lookbackStart)
          .lte("created_at", periodEndIso)
          .order("created_at", { ascending: true })
          .limit(10000),
        supabase
          .from("orders")
          .select("id, titulo, cliente, status, created_at, observacao, responsavel")
          .gte("updated_at", lookbackStart)
          .limit(5000),
        supabase
          .from("profiles")
          .select("user_id, nome"),
      ]);

      if (histErr) throw histErr;
      if (ordErr) throw ordErr;

      const history = (histRows || []) as HistoryRow[];
      const orders = (orderRows || []) as OrderRow[];
      const profileMap = new Map<string, string>();
      for (const p of (profileRows || []) as ProfileRow[]) {
        if (p.user_id && p.nome) profileMap.set(p.user_id, p.nome);
      }
      const orderMap = new Map<string, OrderRow>();
      for (const o of orders) {
        orderMap.set(o.id, o);
      }

      // Agrupa histórico por O.S.
      const histByOrder = new Map<string, HistoryRow[]>();
      for (const h of history) {
        if (!histByOrder.has(h.order_id)) histByOrder.set(h.order_id, []);
        histByOrder.get(h.order_id)!.push(h);
      }

      const inPeriod = (iso: string) => iso >= periodStartIso && iso <= periodEndIso;

      // 1. O.S. que entraram no período (criadas no período ou movidas para "entrada")
      const enteredOrderIds = new Set<string>();
      for (const o of orders) {
        if (inPeriod(o.created_at)) enteredOrderIds.add(o.id);
      }
      for (const h of history) {
        if (inPeriod(h.created_at) && h.status_novo === "entrada") {
          enteredOrderIds.add(h.order_id);
        }
      }

      // 2. O.S. que saíram no período (arquivo_liberado)
      const exitedOrderIds = new Set<string>();
      for (const h of history) {
        if (inPeriod(h.created_at) && h.status_novo === "arquivo_liberado") {
          exitedOrderIds.add(h.order_id);
        }
      }

      // 3. Total de vezes que O.S. entrou em preparação no período
      let totalEntradasPreparacao = 0;
      for (const h of history) {
        if (inPeriod(h.created_at) && h.status_novo === "preparacao") {
          totalEntradasPreparacao++;
        }
      }

      // 4. Provas produzidas (saídas de aguardando_prova ou entradas se concluídas)
      let provasProduzidas = 0;
      for (const h of history) {
        if (inPeriod(h.created_at) && h.status_anterior === "aguardando_prova" && h.status_novo !== "aguardando_prova") {
          provasProduzidas++;
        }
      }

      // 5. Revisões (retornos para preparação no período)
      const revCountInPeriod = new Map<string, number>();
      for (const h of history) {
        if (
          inPeriod(h.created_at) &&
          h.status_novo === "preparacao" &&
          h.status_anterior &&
          h.status_anterior !== "entrada" &&
          h.status_anterior !== "preparacao"
        ) {
          revCountInPeriod.set(h.order_id, (revCountInPeriod.get(h.order_id) || 0) + 1);
        }
      }

      const revisoes: RevisionOrderItem[] = [];
      let totalRevisoesGeral = 0;
      for (const [orderId, count] of revCountInPeriod.entries()) {
        const ord = orderMap.get(orderId);
        const obsRev = ord?.observacao ? getOrderRevision(ord.observacao) : 0;
        const revTotal = Math.max(count, obsRev);
        totalRevisoesGeral += revTotal;
        revisoes.push({
          orderId,
          titulo: ord?.titulo || orderId.slice(0, 8),
          cliente: ord?.cliente || "—",
          totalRevisoes: revTotal,
        });
      }
      revisoes.sort((a, b) => b.totalRevisoes - a.totalRevisoes);

      // 6. Tempos (Horário Comercial) e Operadores
      const durEntradaAgAprovacao: number[] = [];
      const durConfeccaoProva: number[] = [];
      const durEntradaSaida: number[] = [];
      const durAgAprovacao: number[] = [];

      const opStatsMap = new Map<string, { osIds: Set<string>; durations: number[] }>();

      for (const [orderId, events] of histByOrder.entries()) {
        const ord = orderMap.get(orderId);
        const firstEntradaAt =
          events.find((e) => e.status_novo === "entrada")?.created_at || ord?.created_at || events[0]?.created_at;

        for (let i = 0; i < events.length; i++) {
          const ev = events[i];
          const nextEv = events[i + 1];

          // Entrada -> Ag. Aprovação
          if (ev.status_novo === "aguardando_aprovacao" && inPeriod(ev.created_at) && firstEntradaAt) {
            durEntradaAgAprovacao.push(calcBusinessMs(firstEntradaAt, ev.created_at));
          }

          // Entrada -> Saída (arquivo_liberado)
          if (ev.status_novo === "arquivo_liberado" && inPeriod(ev.created_at) && firstEntradaAt) {
            durEntradaSaida.push(calcBusinessMs(firstEntradaAt, ev.created_at));
          }

          // Confecção de Prova (aguardando_prova -> próximo status)
          if (ev.status_novo === "aguardando_prova" && nextEv && inPeriod(nextEv.created_at)) {
            durConfeccaoProva.push(calcBusinessMs(ev.created_at, nextEv.created_at));
          }

          // Tempo em Aguardando Aprovação
          if (ev.status_novo === "aguardando_aprovacao" && nextEv && inPeriod(nextEv.created_at)) {
            durAgAprovacao.push(calcBusinessMs(ev.created_at, nextEv.created_at));
          }

          // Operadores: Preparação (preparacao -> próximo status)
          if (ev.status_novo === "preparacao" && nextEv && inPeriod(nextEv.created_at)) {
            const opId = nextEv.alterado_por || ev.alterado_por;
            const opName = ((opId ? profileMap.get(opId) : null) || ord?.responsavel || "Não identificado").trim();
            if (!opStatsMap.has(opName)) {
              opStatsMap.set(opName, { osIds: new Set(), durations: [] });
            }
            const entry = opStatsMap.get(opName)!;
            entry.osIds.add(orderId);
            entry.durations.push(calcBusinessMs(ev.created_at, nextEv.created_at));
          }
        }
      }

      const operadores: OperatorReportItem[] = Array.from(opStatsMap.entries())
        .map(([operador, info]) => ({
          operador,
          osPreparadas: info.osIds.size,
          tempoPreparo: computeDurationStats(info.durations),
        }))
        .sort((a, b) => b.osPreparadas - a.osPreparadas);

      setData({
        periodStart,
        periodEnd,
        osEntraram: enteredOrderIds.size,
        osSairam: exitedOrderIds.size,
        totalEntradasPreparacao,
        diferencaPreparacaoEntrada: totalEntradasPreparacao - enteredOrderIds.size,
        provasProduzidas,
        revisoes,
        totalRevisoesGeral,
        tempoEntradaAgAprovacao: computeDurationStats(durEntradaAgAprovacao),
        tempoConfeccaoProva: computeDurationStats(durConfeccaoProva),
        tempoEntradaSaida: computeDurationStats(durEntradaSaida),
        tempoAgAprovacao: computeDurationStats(durAgAprovacao),
        operadores,
      });
    } catch (err: any) {
      setError(err?.message || "Erro ao carregar relatório de Pré-Impressão.");
    } finally {
      setLoading(false);
    }
  }, [periodType, referenceDate, enabled]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  return { data, loading, error, reload: loadReport };
}
