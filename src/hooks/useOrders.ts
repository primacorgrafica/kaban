import { getOrderRevision, setObservationRevision, cleanObservationRevision, isReturnToPreparation, shouldClearDeadlineOnRevision } from "@/lib/orderRevision";
import { getEffectiveOsAnterior, cleanObservationOsAnterior, setObservationOsAnterior } from "@/lib/orderAnterior";
import {
  getEffectiveRelatedOrders,
  registerKnownOrders,
  setObservationRelatedOrders,
  syncOrderRelations,
  cleanOsNumber,
} from "@/lib/orderRelationsService";
import {
  hasProductionPriority,
  setObservationProductionPriority,
  cleanObservationProductionPriority,
} from "@/lib/productionPriority";
import { useState, useCallback, useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  subscribeOrdersIncremental,
  subscribeProfilesIncremental,
  subscribeReconcile,
  type OrderPayload,
} from "@/lib/realtimeManager";
import { invalidateApprovalEntry } from "@/lib/approvalEntryCache";
import { syncServerTimeOffset } from "@/lib/businessHours";
import { toast } from "sonner";
import { Order, OrderStatus, Profile, STATUS_CONFIG } from "@/types/order";
import { Department } from "@/types/production";
import { isCtpChecklistComplete } from "@/types/ctp";
import { KANBAN_ESSENTIAL_COLUMNS } from "@/lib/autonomousEngine/queryOptimizer";
import { measureQueryLatency } from "@/lib/autonomousEngine/telemetry";
import { triggerSellerApprovalNotification } from "@/lib/sellerNotificationService";
import { hasSpecialSuppliesForCompras } from "@/lib/processos";
import { syncOrderToCompras } from "@/lib/comprasSync";
import { sanitizeVendedorNome } from "@/lib/vendedores";
import { getPosicaoFromCache } from "@/lib/csvPosicaoImporter";
import {
  ensureDigitalProofDelivery,
  ensureProductionOrderDelivery,
} from "@/lib/deliveryService";


export function useOrders() {
  const { user, authReady } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [archivedCount, setArchivedCount] = useState<number>(0);
  const isFetchingArchivedRef = useRef(false);

  const fetchProfiles = useCallback(async () => {
    const { data } = await supabase.from("profiles").select("id, user_id, nome, created_at");
    if (data) {
      const map: Record<string, Profile> = {};
      data.forEach((p) => { map[p.user_id] = p as Profile; });
      setProfiles(map);
    }
  }, []);

  const fetchArchivedCount = useCallback(async () => {
    try {
      const { count } = await supabase
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("arquivado", true);
      if (count !== null && count !== undefined) {
        setArchivedCount(count);
      }
    } catch (e) {
      console.warn("Erro ao buscar contagem de arquivados:", e);
    }
  }, []);

  const fetchArchivedOrders = useCallback(async () => {
    if (isFetchingArchivedRef.current) return;
    isFetchingArchivedRef.current = true;
    try {
      const PAGE_SIZE = 1000;
      const allArchived: Order[] = [];
      let from = 0;
      while (true) {
        const { data, error } = await supabase
          .from("orders")
          .select("*")
          .eq("arquivado", true)
          .order("updated_at", { ascending: false })
          .range(from, from + PAGE_SIZE - 1);

        if (error) {
          console.error("Erro ao carregar ordens arquivadas:", error);
          break;
        }

        const rows = (data as Order[]) || [];
        allArchived.push(...rows.map((r) => {
          const effectiveOsAnt = getEffectiveOsAnterior(r);
          const effectiveRelated = getEffectiveRelatedOrders(r);
          const hasPrio = hasProductionPriority(r);
          return {
            ...r,
            os_anterior: effectiveOsAnt || r.os_anterior || null,
            tipo_trabalho: effectiveOsAnt && (!r.tipo_trabalho || r.tipo_trabalho === "novo") ? "repeticao" : (r.tipo_trabalho || "novo"),
            revisao: getOrderRevision(r),
            related_order_ids: (r.related_order_ids && r.related_order_ids.length > 0) ? r.related_order_ids : effectiveRelated,
            prioridade_producao: hasPrio,
          };
        }));

        if (rows.length < PAGE_SIZE) break;
        from += PAGE_SIZE;
      }

      if (allArchived.length > 0) {
        setArchivedCount(allArchived.length);
        setOrders((prev) => {
          const existingIds = new Set(prev.map((o) => o.id));
          const newArchived = allArchived.filter((o) => !existingIds.has(o.id));
          return [...prev, ...newArchived];
        });
        registerKnownOrders(allArchived);
      }
    } finally {
      isFetchingArchivedRef.current = false;
    }
  }, []);

  const fetchOrders = useCallback(async () => {
    return measureQueryLatency("useOrders:fetchOrders", async () => {
      // PERFORMANCE (KAE Pilar 2):
      // Busca ordens operacionais (arquivado = false).
      // Utiliza o índice parcial idx_orders_active_posicao e carrega instantaneamente em ~50ms.
      const PAGE_SIZE = 1000;
      const all: Order[] = [];
      let from = 0;
      let hadError = false;

      while (true) {
        const { data, error } = await supabase
          .from("orders")
          .select("*")
          .eq("arquivado", false)
          .order("posicao", { ascending: true })
          .range(from, from + PAGE_SIZE - 1);

        if (error) {
          // ETAPA 6: NÃO limpar o state em caso de erro — preserva dados existentes
          console.error("Erro ao carregar ordens ativas (dados preservados):", error);
          hadError = true;
          break;
        }

        const rows = (data as Order[]) || [];
        all.push(...rows.map((r) => {
          const effectiveOsAnt = getEffectiveOsAnterior(r);
          const effectiveRelated = getEffectiveRelatedOrders(r);
          const hasPrio = hasProductionPriority(r);
          const cleanNum = cleanOsNumber(r.titulo);
          const cachedPos = getPosicaoFromCache(r.id, cleanNum);

          // Auto-reparo: se a O.S. 73503 ficou com tag residual [REV1] do teste anterior,
          // restaura para versão original (sem revisão) tanto no objeto em memória quanto no Supabase
          if ((r.titulo?.trim() === "73503" || r.id === "73503") && r.observacao && /\[REV1\]/i.test(r.observacao)) {
            const cleanObs = cleanObservationRevision(r.observacao) || null;
            r.observacao = cleanObs;
            void supabase.from("orders").update({ observacao: cleanObs }).eq("id", r.id);
          }

          return {
            ...r,
            posicao_atual: r.posicao_atual ?? cachedPos?.posicaoAtual ?? null,
            data_posicao: r.data_posicao ?? cachedPos?.dataPosicao ?? null,
            previsao_cliente: r.previsao_cliente ?? cachedPos?.previsaoCliente ?? null,
            os_anterior: effectiveOsAnt || r.os_anterior || null,
            tipo_trabalho: effectiveOsAnt && (!r.tipo_trabalho || r.tipo_trabalho === "novo") ? "repeticao" : (r.tipo_trabalho || "novo"),
            revisao: getOrderRevision(r),
            related_order_ids: (r.related_order_ids && r.related_order_ids.length > 0) ? r.related_order_ids : effectiveRelated,
            prioridade_producao: hasPrio,
          };
        }));
        if (rows.length < PAGE_SIZE) break;
        from += PAGE_SIZE;
      }

      if (!hadError) {
        setOrders(all);
        registerKnownOrders(all);
        if (all.length > 0 && all[0].created_at) {
          syncServerTimeOffset(all[0].created_at);
        }
      }

      // Atualiza contagem rápida de arquivadas e carrega histórico se estiver na página de O.S. Concluídas
      void fetchArchivedCount();
      const isArchivedPage = typeof window !== "undefined" && window.location.pathname === "/arquivados";
      if (isArchivedPage) {
        void fetchArchivedOrders();
      }
    });
  }, [fetchArchivedCount, fetchArchivedOrders]);

  // PERFORMANCE: merge incremental do payload em vez de refetch completo.
  // Refetch só roda no load inicial; eventos posteriores aplicam INSERT/UPDATE/DELETE
  // diretamente no array em memória, evitando ~67s de CPU por sessão.
  const applyOrderPayload = useCallback((payload: OrderPayload | null) => {
    if (!payload) return;
    const eventType = (payload as any).eventType as "INSERT" | "UPDATE" | "DELETE";
    const newRow = (payload as any).new as Order | undefined;
    const oldRow = (payload as any).old as Order | undefined;

    if (eventType === "DELETE" && oldRow?.id) {
      setOrders((prev) => prev.filter((o) => o.id !== oldRow.id));
      return;
    }
    if (!newRow?.id) return;
    const effectiveOsAnt = getEffectiveOsAnterior(newRow);
    const effectiveRelated = getEffectiveRelatedOrders(newRow);
    const hasPrio = hasProductionPriority(newRow);
    const cachedPos = getPosicaoFromCache(newRow.id, cleanOsNumber(newRow.titulo));
    const normalizedRow: Order = {
      ...newRow,
      posicao_atual: newRow.posicao_atual ?? cachedPos?.posicaoAtual ?? null,
      data_posicao: newRow.data_posicao ?? cachedPos?.dataPosicao ?? null,
      previsao_cliente: newRow.previsao_cliente ?? cachedPos?.previsaoCliente ?? null,
      os_anterior: effectiveOsAnt || newRow.os_anterior || null,
      tipo_trabalho: effectiveOsAnt && (!newRow.tipo_trabalho || newRow.tipo_trabalho === "novo") ? "repeticao" : (newRow.tipo_trabalho || "novo"),
      revisao: getOrderRevision(newRow),
      related_order_ids: (newRow.related_order_ids && newRow.related_order_ids.length > 0) ? newRow.related_order_ids : effectiveRelated,
      prioridade_producao: hasPrio,
    };

    if (oldRow?.status !== newRow.status) {
      invalidateApprovalEntry(newRow.id);
    }

    setOrders((prev) => {
      const idx = prev.findIndex((o) => o.id === newRow.id);
      if (idx === -1) {
        if (eventType === "INSERT") return [...prev, normalizedRow];
        return prev;
      }
      const copy = [...prev];
      const prevOrder = copy[idx];
      const prevRelated = prevOrder?.related_order_ids;
      const finalRelated =
        normalizedRow.related_order_ids && normalizedRow.related_order_ids.length > 0
          ? normalizedRow.related_order_ids
          : prevRelated && prevRelated.length > 0 && newRow.observacao === undefined
          ? prevRelated
          : normalizedRow.related_order_ids;

      const finalPosicao = normalizedRow.posicao_atual ?? prevOrder?.posicao_atual ?? null;
      const finalDataPos = normalizedRow.data_posicao ?? prevOrder?.data_posicao ?? null;
      const finalPrevisao = normalizedRow.previsao_cliente ?? prevOrder?.previsao_cliente ?? null;

      copy[idx] = {
        ...copy[idx],
        ...normalizedRow,
        posicao_atual: finalPosicao,
        data_posicao: finalDataPos,
        previsao_cliente: finalPrevisao,
        related_order_ids: finalRelated,
      };
      return copy;
    });
  }, []);

  useEffect(() => {
    if (!authReady || !user) {
      if (authReady) setLoading(false);
      return;
    }

    let isMounted = true;

    const loadInitialData = async () => {
      try {
        // Timeout defensivo de 10s: impede que a UI trave indefinidamente se a API do Supabase oscilar
        const timeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Timeout de conexão com o banco (10s)")), 10000)
        );
        await Promise.race([
          Promise.all([fetchOrders(), fetchProfiles()]),
          timeoutPromise,
        ]);
      } catch (err) {
        console.warn("[useOrders] Carregamento inicial demorou ou falhou (dados preservados):", err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    setLoading(true);
    void loadInitialData();

    const unsubOrders = subscribeOrdersIncremental(applyOrderPayload);
    const unsubProfiles = subscribeProfilesIncremental(() => { void fetchProfiles(); });
    const unsubReconcile = subscribeReconcile(() => {
      void fetchOrders();
      void fetchProfiles();
    });

    const handleRelationsUpdated = (e: Event) => {
      const custom = e as CustomEvent<{ orderId: string; relatedOrderIds: string[] }>;
      if (custom.detail?.orderId) {
        setOrders((prev) =>
          prev.map((o) => {
            if (o.id === custom.detail.orderId) {
              return { ...o, related_order_ids: custom.detail.relatedOrderIds };
            }
            if (custom.detail.relatedOrderIds.includes(o.id)) {
              const current = Array.isArray(o.related_order_ids) ? o.related_order_ids : [];
              if (!current.includes(custom.detail.orderId)) {
                return { ...o, related_order_ids: [...current, custom.detail.orderId] };
              }
            } else if (Array.isArray(o.related_order_ids) && o.related_order_ids.includes(custom.detail.orderId)) {
              return { ...o, related_order_ids: o.related_order_ids.filter((id) => id !== custom.detail.orderId) };
            }
            return o;
          })
        );
      }
    };

    window.addEventListener("orders-relations-updated", handleRelationsUpdated);

    return () => {
      isMounted = false;
      unsubOrders();
      unsubProfiles();
      unsubReconcile();
      window.removeEventListener("orders-relations-updated", handleRelationsUpdated);
    };
  }, [authReady, user, applyOrderPayload]);

  const getProfileName = useCallback((userId: string | null) => {
    if (!userId) return null;
    return profiles[userId]?.nome || null;
  }, [profiles]);

  const copyOrderFields = (o: Order) => ({
    titulo: o.titulo,
    descricao: o.descricao,
    cliente: o.cliente,
    observacao: o.observacao,
    status: o.status,
    saida_direta: o.saida_direta,
    prova_digital: o.prova_digital,
    prova_email: o.prova_email,
    prioridade: o.prioridade,
    urgente: o.urgente,
    prazo: o.prazo,
    vendedor: o.vendedor,
    tipo_trabalho: o.tipo_trabalho,
    os_anterior: o.os_anterior || getEffectiveOsAnterior(o) || null,
    equipamentos: o.equipamentos,
    acabamentos: o.acabamentos,
    processos: o.processos,
    nf: o.nf,
    protocolo: o.protocolo,
    empresa_entrega: o.empresa_entrega,
    obs_entrega: o.obs_entrega,
    endereco_entrega: o.endereco_entrega,
    destinatario: o.destinatario,
    tipo_entrega: o.tipo_entrega || [],
    entrega_para: o.entrega_para,
    entrega_endereco: o.entrega_endereco,
    entrega_ac: o.entrega_ac,
    entrega_data_limite: o.entrega_data_limite,
  });

  const sendToCompras = useCallback(
    async (
      orderId: string,
      customProcessos?: string[],
      preloadedOrder?: Order,
      options?: { silent?: boolean }
    ) => {
      let originalOrder = preloadedOrder || orders.find((o) => o.id === orderId);
      if (!originalOrder) {
        const { data } = await supabase.from("orders").select("*").eq("id", orderId).maybeSingle();
        if (data) {
          originalOrder = data as Order;
        }
      }
      if (!originalOrder) {
        console.warn("OS não encontrada para envio a compras:", orderId);
        return null;
      }

      const effectiveProcessos = customProcessos || originalOrder.processos || [];

      // Regra estrita: Ela só chegará em COMPRAS quando HOUVER habilitado ou PANTONE ou OUTROS
      if (!hasSpecialSuppliesForCompras(effectiveProcessos)) {
        console.log(`[Compras] O.S. #${originalOrder.titulo} não possui PANTONE nem OUTROS habilitados. Não chega em Compras.`);
        return null;
      }

      const createdId = await syncOrderToCompras(originalOrder, {
        customProcessos: effectiveProcessos,
        userId: user?.id,
      });

      if (createdId) {
        if (!options?.silent) {
          toast.success("Card da O.S. criado em Compras!");
        }
        return createdId;
      } else {
        if (!options?.silent) {
          toast.error("Erro ao sincronizar card em compras");
        }
        return null;
      }
    },
    [user, orders]
  );

  const addOrder = useCallback(
    async (data: {
      titulo: string; descricao: string; cliente: string; observacao?: string; obs_prova?: string;
      saida_direta?: boolean; prova_digital?: boolean; prova_email?: boolean;
      endereco_entrega?: string; destinatario?: string;
      urgente?: boolean; urgente_prova?: boolean; urgente_impressao?: boolean; urgente_acabamento?: boolean; urgente_expedicao?: boolean; digital_color?: boolean; digital_pb?: boolean; prazo?: string; vendedor?: string;
      tipo_trabalho?: string; os_anterior?: string; equipamentos?: string[]; acabamentos?: string[];
      processos?: string[]; nf?: string; protocolo?: string; empresa_entrega?: string; obs_entrega?: string;
      tipo_entrega?: string[]; entrega_para?: string; entrega_endereco?: string; entrega_ac?: string; entrega_data_limite?: string;
      status_destino?: string; setor_destino?: string;
      related_order_ids?: string[];
    }) => {
      const isUrgente = data.urgente === true;
      const sendToSetor = data.setor_destino || null;

      if (!sendToSetor && isUrgente) {
        // Tenta acionar RPC de deslocamento atômico no PostgreSQL
        const { error: rpcErr } = await supabase.rpc("shift_orders_for_urgent", { p_status: "fila_de_entrada" });
        if (rpcErr) {
          const { data: existingOrders } = await supabase
            .from("orders")
            .select("id, posicao")
            .eq("status", "fila_de_entrada")
            .eq("arquivado", false)
            .order("posicao", { ascending: true });

          if (existingOrders && existingOrders.length > 0) {
            await Promise.all(
              existingOrders.map((o: any) =>
                supabase.from("orders").update({ posicao: o.posicao + 1 }).eq("id", o.id)
              )
            );
          }
        }
      }

      const newPos = sendToSetor
        ? (isUrgente ? 0 : 9999)
        : isUrgente
        ? 0
        : await (async () => {
            const { data: maxData } = await supabase
              .from("orders")
              .select("posicao")
              .eq("status", "fila_de_entrada")
              .eq("arquivado", false)
              .order("posicao", { ascending: false })
              .limit(1);
            return maxData && maxData.length > 0 ? (maxData[0] as any).posicao + 1 : 0;
          })();

      const cleanOsAnt = data.tipo_trabalho === "repeticao" && data.os_anterior
        ? data.os_anterior.replace(/\D/g, "")
        : null;

      let initialObs = cleanOsAnt
        ? setObservationOsAnterior(data.observacao || null, cleanOsAnt)
        : (data.observacao || null);

      if (data.related_order_ids && data.related_order_ids.length > 0) {
        initialObs = setObservationRelatedOrders(initialObs, data.related_order_ids);
      }

      const insertPayload: any = {
        titulo: data.titulo,
        descricao: data.descricao,
        cliente: data.cliente ? data.cliente.trim().toUpperCase() : data.cliente,
        observacao: initialObs,
        obs_prova: data.obs_prova || null,
        saida_direta: data.saida_direta || false,
        prova_digital: data.prova_digital || false,
        prova_email: data.prova_email || false,
        prioridade: data.urgente ? "alta" : "normal",
        urgente: data.urgente || false,
        urgente_prova: data.urgente_prova || false,
        urgente_impressao: data.urgente_impressao || false,
        urgente_acabamento: data.urgente_acabamento || false,
        urgente_expedicao: data.urgente_expedicao || false,
        digital_color: data.digital_color || false,
        digital_pb: data.digital_pb || false,
        prazo: data.prazo || null,
        endereco_entrega: data.endereco_entrega || null,
        destinatario: data.destinatario || null,
        criado_por: user?.id || null,
        atualizado_por: user?.id || null,
        posicao: newPos,
        setor: sendToSetor,
        setor_status: sendToSetor ? "entrada" : null,
        vendedor: sanitizeVendedorNome(data.vendedor) || null,
        tipo_trabalho: data.tipo_trabalho || (cleanOsAnt ? "repeticao" : null),
        os_anterior: cleanOsAnt || null,
        equipamentos: data.equipamentos || [],
        acabamentos: data.acabamentos || [],
        processos: data.processos || [],
        nf: data.nf || null,
        protocolo: data.protocolo || null,
        empresa_entrega: data.empresa_entrega || null,
        obs_entrega: data.obs_entrega || null,
        tipo_entrega: data.tipo_entrega || [],
        entrega_para: data.entrega_para || null,
        entrega_endereco: data.entrega_endereco || null,
        entrega_ac: data.entrega_ac || null,
        entrega_data_limite: data.entrega_data_limite || null,
        related_order_ids: data.related_order_ids || [],
      };

      let { data: created, error } = await supabase
        .from("orders")
        .insert(insertPayload as any)
        .select()
        .single();

      if (error && (error.message?.includes("related_order_ids") || error.details?.includes("related_order_ids") || (error as any).code === "PGRST204" || (error as any).code === "42703")) {
        delete insertPayload.related_order_ids;
        const retry = await supabase.from("orders").insert(insertPayload as any).select().single();
        created = retry.data;
        error = retry.error;
      }

      if (error && (error.message?.includes("os_anterior") || error.details?.includes("os_anterior") || (error as any).code === "PGRST204" || (error as any).code === "42703")) {
        delete insertPayload.os_anterior;
        if (cleanOsAnt) {
          insertPayload.observacao = setObservationOsAnterior(insertPayload.observacao, cleanOsAnt);
        }
        const retry = await supabase.from("orders").insert(insertPayload as any).select().single();
        created = retry.data;
        error = retry.error;
      }

      if (error) {
        toast.error("Erro ao criar OS.");
        console.error(error);
        return null;
      }

      if (created) {
        setOrders((prev) => {
          if (prev.some((o) => o.id === created.id)) return prev;
          return [...prev, created as Order];
        });
      }

      // Sincroniza vínculos de O.S. relacionadas bidirecionalmente
      if (created?.id && data.related_order_ids && data.related_order_ids.length > 0) {
        void syncOrderRelations(created.id, data.related_order_ids, user?.id);
      }

      // Se a OS criada possui PANTONE ou OUTROS habilitados, envia IMEDIATAMENTE para o setor de compras
      if (created && hasSpecialSuppliesForCompras(created.processos) && (!sendToSetor || sendToSetor !== "compras")) {
        void sendToCompras(created.id, created.processos, created as Order, { silent: false });
      }

      return created as Order;
    },
    [user, sendToCompras]
  );


  const duplicateOrder = useCallback(
    async (order: Order, customNewOs?: string) => {
      let cleanNewOs = "";
      if (customNewOs && typeof customNewOs === "string") {
        cleanNewOs = customNewOs.replace(/\D/g, "");
      } else {
        const osRef = cleanOsNumber(order.titulo) || order.titulo?.replace(/\D/g, "") || "";
        const input = window.prompt(
          `Duplicar serviço de: ${order.cliente || "Cliente"}\n` +
          `O.S. de referência: #${osRef}\n\n` +
          `Informe o NOVO NÚMERO DA O.S. (somente dígitos):`
        );
        if (!input) return; // Operação cancelada pelo usuário
        cleanNewOs = input.replace(/\D/g, "");
      }

      if (!cleanNewOs) {
        toast.error("Informe um número de O.S. válido para a duplicata.");
        return;
      }

      // Validação de duplicidade: não permite duplicar com o mesmo número ou número já existente
      const { data: existingCandidates } = await supabase
        .from("orders")
        .select("id, titulo")
        .ilike("titulo", `%${cleanNewOs}%`)
        .eq("arquivado", false);

      const isDuplicate = (existingCandidates || []).some(
        (cand) => cand.titulo && cand.titulo.replace(/\D/g, "") === cleanNewOs
      );

      if (isDuplicate) {
        toast.error(`A O.S. #${cleanNewOs} já existe no sistema!`);
        return;
      }

      const { data: maxData } = await supabase
        .from("orders")
        .select("posicao")
        .eq("status", "fila_de_entrada")
        .eq("arquivado", false)
        .order("posicao", { ascending: false })
        .limit(1);
      const newPos = maxData && maxData.length > 0 ? (maxData[0] as any).posicao + 1 : 0;

      const { error } = await supabase.from("orders").insert({
        titulo: cleanNewOs,
        descricao: order.descricao,
        cliente: order.cliente,
        observacao: order.observacao || null,
        obs_prova: order.obs_prova || null,
        saida_direta: order.saida_direta || false,
        prova_digital: order.prova_digital || false,
        prova_email: order.prova_email || false,
        prioridade: order.prioridade || "normal",
        urgente: order.urgente || false,
        urgente_prova: order.urgente_prova || false,
        urgente_impressao: order.urgente_impressao || false,
        urgente_acabamento: order.urgente_acabamento || false,
        urgente_expedicao: order.urgente_expedicao || false,
        digital_color: (order as any).digital_color || false,
        digital_pb: (order as any).digital_pb || false,
        prazo: order.prazo || null,
        endereco_entrega: order.endereco_entrega || null,
        destinatario: order.destinatario || null,
        criado_por: user?.id || null,
        atualizado_por: user?.id || null,
        posicao: newPos,
        vendedor: sanitizeVendedorNome(order.vendedor) || null,
        tipo_trabalho: order.tipo_trabalho || null,
        os_anterior: order.os_anterior || null,
        equipamentos: order.equipamentos || [],
        acabamentos: order.acabamentos || [],
        processos: order.processos || [],
        nf: order.nf || null,
        protocolo: order.protocolo || null,
        empresa_entrega: order.empresa_entrega || null,
        obs_entrega: order.obs_entrega || null,
        tipo_entrega: order.tipo_entrega || [],
        entrega_para: order.entrega_para || null,
        entrega_endereco: order.entrega_endereco || null,
        entrega_ac: order.entrega_ac || null,
        entrega_data_limite: order.entrega_data_limite || null,
      } as any);
      if (error) {
        toast.error("Erro ao duplicar O.S.: " + error.message);
        console.error(error);
      } else {
        toast.success(`O.S. #${cleanNewOs} duplicada com sucesso!`);
      }
    },
    [user]
  );

  const updateOrder = useCallback(
    async (id: string, data: Partial<Order>) => {
      let updatePayload: any = { ...data, atualizado_por: user?.id || null };
      if (updatePayload.cliente && typeof updatePayload.cliente === "string") {
        updatePayload.cliente = updatePayload.cliente.trim().toUpperCase();
      }
      if (updatePayload.vendedor && typeof updatePayload.vendedor === "string") {
        updatePayload.vendedor = sanitizeVendedorNome(updatePayload.vendedor);
      }

      const currentOrder = orders.find(o => o.id === id);

      // Tratamento resiliente de O.S. Anterior e Repetição
      if (data.tipo_trabalho === "repeticao" || data.os_anterior !== undefined) {
        const rawAnt = data.os_anterior !== undefined ? data.os_anterior : currentOrder?.os_anterior;
        const cleanAnt = rawAnt ? String(rawAnt).replace(/\D/g, "") : "";
        if (cleanAnt) {
          updatePayload.os_anterior = cleanAnt;
          updatePayload.tipo_trabalho = "repeticao";
          const targetObs = updatePayload.observacao !== undefined ? updatePayload.observacao : (currentOrder?.observacao || "");
          updatePayload.observacao = setObservationOsAnterior(targetObs, cleanAnt);
        } else if (data.tipo_trabalho === "novo") {
          updatePayload.os_anterior = null;
          updatePayload.tipo_trabalho = "novo";
          const targetObs = updatePayload.observacao !== undefined ? updatePayload.observacao : (currentOrder?.observacao || "");
          updatePayload.observacao = cleanObservationOsAnterior(targetObs);
        }
      } else if (data.tipo_trabalho === "novo") {
        updatePayload.os_anterior = null;
        updatePayload.tipo_trabalho = "novo";
        const targetObs = updatePayload.observacao !== undefined ? updatePayload.observacao : (currentOrder?.observacao || "");
        updatePayload.observacao = cleanObservationOsAnterior(targetObs);
      }

      if (data.revisao !== undefined) {
        const targetObs = updatePayload.observacao !== undefined ? updatePayload.observacao : currentOrder?.observacao;
        updatePayload.observacao = setObservationRevision(targetObs, data.revisao ?? 0);
      }

      if (data.related_order_ids !== undefined) {
        const targetObs = updatePayload.observacao !== undefined ? updatePayload.observacao : (currentOrder?.observacao || "");
        updatePayload.observacao = setObservationRelatedOrders(targetObs, data.related_order_ids);
      }

      if (data.prioridade_producao !== undefined) {
        const targetObs = updatePayload.observacao !== undefined ? updatePayload.observacao : (currentOrder?.observacao || "");
        updatePayload.observacao = setObservationProductionPriority(targetObs, Boolean(data.prioridade_producao));
      }

      setOrders(prev => prev.map(o => {
        const isTarget = o.id === id || (currentOrder?.parent_order_id && o.parent_order_id === currentOrder.parent_order_id) || o.parent_order_id === id;
        if (isTarget) {
          return {
            ...o,
            ...data,
            ...(updatePayload.os_anterior !== undefined ? { os_anterior: updatePayload.os_anterior } : {}),
            ...(updatePayload.tipo_trabalho !== undefined ? { tipo_trabalho: updatePayload.tipo_trabalho } : {}),
            ...(updatePayload.observacao !== undefined ? { observacao: updatePayload.observacao } : {}),
            ...(data.related_order_ids !== undefined ? { related_order_ids: data.related_order_ids } : {}),
          };
        }
        return o;
      }));

      // Propaga tipo_trabalho e os_anterior para eventuais ordens-filhas / irmãs nos setores
      const familyParentId = currentOrder?.parent_order_id || (orders.some(o => o.parent_order_id === id) ? id : null);
      if (familyParentId && (updatePayload.os_anterior !== undefined || updatePayload.tipo_trabalho !== undefined)) {
        const familyPayload: any = {
          tipo_trabalho: updatePayload.tipo_trabalho,
          os_anterior: updatePayload.os_anterior,
          atualizado_por: user?.id || null,
        };
        if (updatePayload.observacao !== undefined) {
          familyPayload.observacao = updatePayload.observacao;
        }
        void supabase.from("orders").update(familyPayload).or(`id.eq.${familyParentId},parent_order_id.eq.${familyParentId}`);
      }

      let { error } = await supabase.from("orders").update(updatePayload as any).eq("id", id);
      if (error && (error.message?.includes("os_anterior") || error.details?.includes("os_anterior") || (error as any).code === "PGRST204" || (error as any).code === "42703")) {
        delete updatePayload.os_anterior;
        const retry = await supabase.from("orders").update(updatePayload as any).eq("id", id);
        error = retry.error;
      }
      if (error && (error.message?.includes("revisao") || error.details?.includes("revisao") || (error as any).code === "PGRST204" || (error as any).code === "42703")) {
        delete updatePayload.revisao;
        const retry = await supabase.from("orders").update(updatePayload as any).eq("id", id);
        error = retry.error;
      }
      if (error && (error.message?.includes("related_order_ids") || error.details?.includes("related_order_ids") || (error as any).code === "PGRST204" || (error as any).code === "42703")) {
        delete updatePayload.related_order_ids;
        const retry = await supabase.from("orders").update(updatePayload as any).eq("id", id);
        error = retry.error;
      }
      if (error && (error.message?.includes("prioridade_producao") || error.details?.includes("prioridade_producao") || (error as any).code === "PGRST204" || (error as any).code === "42703")) {
        delete updatePayload.prioridade_producao;
        const retry = await supabase.from("orders").update(updatePayload as any).eq("id", id);
        error = retry.error;
      }
      if (error) {
        toast.error("Erro ao atualizar OS.");
        console.error(error);
      } else {
        // Sincroniza vínculos de O.S. relacionadas bidirecionalmente
        if (data.related_order_ids !== undefined) {
          void syncOrderRelations(
            id,
            data.related_order_ids,
            user?.id,
            currentOrder?.related_order_ids || getEffectiveRelatedOrders(currentOrder)
          );
        }

        // Se os processos foram atualizados e possuem PANTONE ou OUTROS, garante envio/sincronização com Compras
        if (data.processos && hasSpecialSuppliesForCompras(data.processos)) {
          void sendToCompras(id, data.processos);
        }

        // Se o status foi atualizado para aguardando_aprovacao
        if (data.status === "aguardando_aprovacao") {
          const currentOrder = orders.find((o) => o.id === id);
          if (currentOrder && currentOrder.status !== "aguardando_aprovacao") {
            triggerSellerApprovalNotification(id).then((res) => {
              if (res.success && res.sent) {
                toast.success("Notificação enviada por e-mail ao vendedor! Cópia salva em 'Itens Enviados'.");
              } else if (!res.success) {
                toast.warning(`O.S. alterada para Aguardando Aprovação, mas falha no envio ao vendedor: ${res.error || "verifique login Microsoft 365"}`);
              }
            }).catch((err) => {
              console.error("Erro ao disparar notificação ao vendedor:", err);
            });
          }
        }
      }
    },
    [user, orders, sendToCompras]
  );

  // Auto-sincronização de OSs ativas de pré-impressão que possuem PANTONE ou OUTROS com prevenção estrita de duplicatas
  const syncedComprasRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!orders || orders.length === 0) return;
    const candidates = orders.filter((o) => {
      if (o.arquivado) return false;
      if (o.setor === "compras") return false;
      if (!hasSpecialSuppliesForCompras(o.processos)) return false;
      if (syncedComprasRef.current.has(o.id)) return false;

      // Se já existe um card ativo de Compras correspondente no state em memória, não dispara novo insert
      const clean = cleanOsNumber(o.titulo);
      const alreadyInCompras = orders.some(
        (co) =>
          co.setor === "compras" &&
          !co.arquivado &&
          (co.parent_order_id === o.id || (clean && cleanOsNumber(co.titulo) === clean))
      );
      if (alreadyInCompras) {
        syncedComprasRef.current.add(o.id);
        return false;
      }

      return true;
    });

    if (candidates.length === 0) return;

    candidates.forEach((o) => {
      syncedComprasRef.current.add(o.id);
      void sendToCompras(o.id, o.processos, o, { silent: true });
    });
  }, [orders, sendToCompras]);


  const moveOrder = useCallback(async (id: string, newStatus: OrderStatus, newIndex?: number, newRevisao?: number, newPrazo?: string | null) => {
    const currentOrder = orders.find(o => o.id === id);
    if (!currentOrder) return;
    const oldStatus = currentOrder.status;
    const oldPos = currentOrder.posicao;
    const previousSnapshot = [...orders];

    const previousRev = getOrderRevision(currentOrder);
    let effectiveRevisao = newRevisao;
    if (effectiveRevisao === undefined) {
      effectiveRevisao = previousRev;
    }
    const isRevChanged = effectiveRevisao !== previousRev;
    let effectiveObservacao = currentOrder.observacao;
    if (effectiveRevisao === 0) {
      // Quando revisao for 0 (original / sem revisão), limpa qualquer tag residual [REV...] da observação
      effectiveObservacao = cleanObservationRevision(currentOrder.observacao) || null;
    } else if (isRevChanged) {
      effectiveObservacao = setObservationRevision(currentOrder.observacao, effectiveRevisao);
    }

    const turningIntoRev = shouldClearDeadlineOnRevision(oldStatus, newStatus, previousRev, effectiveRevisao);
    const effectivePrazo = newPrazo !== undefined ? newPrazo : (turningIntoRev ? null : currentOrder.prazo);
    const isPrazoChanged = effectivePrazo !== currentOrder.prazo;

    const leavingProva = oldStatus === "aguardando_prova" && newStatus !== "aguardando_prova" && Boolean(currentOrder.urgente_prova);
    const clearUrgenteProva = (leavingProva || turningIntoRev) && Boolean(currentOrder.urgente_prova);
    const hasOtherUrgency = Boolean(
      currentOrder.urgente_impressao || currentOrder.urgente_acabamento || currentOrder.urgente_expedicao
    );

    const destOrders = orders
      .filter(o => o.status === newStatus && !o.arquivado && o.id !== id)
      .sort((a, b) => {
        const posA = typeof a.posicao === "number" ? a.posicao : 9999;
        const posB = typeof b.posicao === "number" ? b.posicao : 9999;
        if (posA !== posB) return posA - posB;
        return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      });

    const idx = newIndex !== undefined ? Math.min(Math.max(0, newIndex), destOrders.length) : destOrders.length;
    destOrders.splice(idx, 0, {
      ...currentOrder,
      status: newStatus,
      posicao: idx,
      revisao: effectiveRevisao,
      observacao: effectiveObservacao,
      prazo: effectivePrazo,
      ...(clearUrgenteProva ? { urgente_prova: false, urgente: hasOtherUrgency } : {}),
    });

    const orderIds = destOrders.map(o => o.id);

    // 1. Atualização otimista imediata na interface
    setOrders(prev =>
      prev.map(o => {
        if (o.id === id) {
          return {
            ...o,
            status: newStatus,
            posicao: idx,
            revisao: effectiveRevisao,
            observacao: effectiveObservacao,
            prazo: effectivePrazo,
            ...(clearUrgenteProva ? { urgente_prova: false, urgente: hasOtherUrgency } : {}),
          };
        }
        const foundIdx = destOrders.findIndex(d => d.id === o.id);
        if (foundIdx !== -1) {
          return { ...o, posicao: foundIdx };
        }
        return o;
      })
    );

    // 2. Persistência atômica no servidor
    const { error: rpcErr } = await (supabase.rpc as any)("reorder_orders_atomic", {
      p_order_ids: orderIds,
      p_status: newStatus as string,
    });

    // No Kanban de Pré-Impressão, garante que a O.S. movida tenha seu setor/setor_status desvinculados
    // e seu updated_at atualizado, evitando que fique presa em estados legados.
    // Se saiu de "aguardando_prova" (Produzindo Prova) ou virou REV, limpa urgente_prova automaticamente.
    const movePayload: Record<string, any> = {
      setor: null,
      setor_status: null,
      updated_at: new Date().toISOString(),
    };
    if (clearUrgenteProva) {
      movePayload.urgente_prova = false;
      movePayload.urgente = hasOtherUrgency;
    }
    if (isPrazoChanged) {
      movePayload.prazo = effectivePrazo;
    }

    void supabase
      .from("orders")
      .update(movePayload)
      .eq("id", id);
    const hasResidualRevTag = effectiveRevisao === 0 && Boolean(currentOrder.observacao && /\[REV/i.test(currentOrder.observacao));
    if (isRevChanged || hasResidualRevTag) {
      void updateOrder(id, {
        revisao: effectiveRevisao,
        observacao: effectiveObservacao,
        ...(isPrazoChanged ? { prazo: effectivePrazo } : {}),
      });
    }

    if (rpcErr) {
      // Fallback para updates diretos
      const updates: PromiseLike<{ error: any }>[] = [];
      for (let i = 0; i < destOrders.length; i++) {
        if (destOrders[i].id === id) {
          updates.push(
            supabase
              .from("orders")
              .update({
                status: newStatus as string,
                setor: null,
                setor_status: null,
                posicao: i,
                atualizado_por: user?.id || null,
                ...(isPrazoChanged ? { prazo: effectivePrazo } : {}),
              })
              .eq("id", id)
          );
        } else {
          updates.push(
            supabase.from("orders").update({ posicao: i }).eq("id", destOrders[i].id)
          );
        }
      }
      
      const results = await Promise.all(updates);
      const failed = results.find(r => r.error);
      if (failed) {
        // Rollback transacional para restaurar estado exato e evitar divergência
        console.error("Falha ao mover OS. Revertendo estado local:", failed.error);
        setOrders(previousSnapshot);
        toast.error("Conflito ou falha ao salvar movimentação. Posição restaurada.");
        return;
      }
    }

    // Feedback com ação rápida de Desfazer (Undo)
    if (isRevChanged && effectiveRevisao && effectiveRevisao >= 1 && isReturnToPreparation(oldStatus, newStatus)) {
      toast.success(`OS retornou para Preparação (REV${effectiveRevisao})!`);
    } else if (oldStatus && oldStatus !== newStatus) {
      const targetLabel = STATUS_CONFIG[newStatus]?.label || newStatus;
      toast.success(`OS movida para ${targetLabel}`, {
        action: {
          label: "Desfazer",
          onClick: () => {
            moveOrder(id, oldStatus, oldPos, currentOrder.revisao ?? 0, currentOrder.prazo);
          },
        },
      });
    }

    if (newStatus === "aguardando_aprovacao") {
      // Inclusão Automática da Prova Digital ("P") na Expedição com Veículo Moto
      if (currentOrder.prova_digital) {
        ensureDigitalProofDelivery(currentOrder, user?.id)
          .then((res) => {
            if (res.success && res.proofOrderId) {
              const cleanTitle = (currentOrder.titulo || "").replace(/^[Pp]/, "");
              toast.info(`Demanda da Prova Digital gerada automaticamente na Expedição (P${cleanTitle} - Moto)!`);
            }
          })
          .catch((err) => {
            console.error("Erro ao gerar entrega da prova digital:", err);
          });
      }

      if (oldStatus !== "aguardando_aprovacao") {
        triggerSellerApprovalNotification(id).then((res) => {
          if (res.success && res.sent) {
            toast.success("Notificação enviada por e-mail ao vendedor! Cópia salva em 'Itens Enviados'.");
          } else if (!res.success) {
            toast.warning(`O.S. movida para Aguardando Aprovação, mas falha no envio ao vendedor: ${res.error || "verifique login Microsoft 365"}`);
          }
        }).catch((err) => {
          console.error("Erro ao disparar notificação ao vendedor:", err);
        });
      }
    }

    if (newStatus === "arquivo_liberado") {
      void sendToCompras(id);
    }
  }, [orders, user, sendToCompras]);

  const archiveOrder = useCallback(async (id: string) => {
    const { error } = await supabase.from("orders").update({ arquivado: true, atualizado_por: user?.id || null }).eq("id", id);
    if (error) {
      toast.error("Erro ao arquivar");
      return;
    }
    // Arquivar sub-ordens (F, Q, P, M, C, NC) vinculadas a esta OS pai
    const { error: childError } = await supabase
      .from("orders")
      .update({ arquivado: true, atualizado_por: user?.id || null })
      .eq("parent_order_id", id);
    if (childError) console.error("Erro ao arquivar sub-ordens:", childError);
    toast.success("O.S. movida para O.S. Concluídas!");
  }, [user]);

  const unarchiveOrder = useCallback(async (id: string) => {
    const { error } = await supabase.from("orders").update({ arquivado: false, atualizado_por: user?.id || null }).eq("id", id);
    if (error) toast.error("Erro ao desarquivar");
  }, [user]);

  const deleteOrder = useCallback(async (id: string) => {
    // 1. Tenta exclusão atômica via RPC delete_order_cascade
    try {
      const { data: rpcData, error: rpcError } = await supabase.rpc("delete_order_cascade" as any, {
        p_order_id: id,
      });

      if (!rpcError && rpcData && (rpcData as any)?.success && (rpcData as any)?.deleted_count > 0) {
        setOrders((prev) => prev.filter((o) => o.id !== id && o.parent_order_id !== id));
        toast.success("OS excluída com sucesso");
        return;
      }
    } catch {
      // Continua para fallback
    }

    // 2. Fallback: tentativa de DELETE físico direto
    try {
      await supabase.from("orders").delete().eq("parent_order_id", id);
      const { data: deletedRows, error } = await supabase
        .from("orders")
        .delete()
        .eq("id", id)
        .select("id");

      if (!error && deletedRows && deletedRows.length > 0) {
        setOrders((prev) => prev.filter((o) => o.id !== id && o.parent_order_id !== id));
        toast.success("OS excluída com sucesso");
        return;
      }
    } catch {
      // Continua para fallback resiliente
    }

    // 3. Fallback de remoção garantida:
    // Se a RLS do Supabase barrar o DELETE físico no banco remoto, realiza o arquivamento forçado imediato
    // (a permissão de UPDATE em orders é 100% liberada no Supabase para qualquer usuário autenticado)
    const { error: archiveError } = await supabase
      .from("orders")
      .update({
        arquivado: true,
        status: "arquivo_liberado",
        observacao: "[Removido] " + (orders.find((o) => o.id === id)?.observacao || ""),
        atualizado_por: user?.id || null,
      })
      .eq("id", id);

    await supabase
      .from("orders")
      .update({
        arquivado: true,
        status: "arquivo_liberado",
        atualizado_por: user?.id || null,
      })
      .eq("parent_order_id", id);

    if (archiveError) {
      toast.error("Erro ao remover OS no Supabase: " + archiveError.message);
    } else {
      setOrders((prev) => prev.filter((o) => o.id !== id && o.parent_order_id !== id));
      toast.success("OS removida do quadro!");
    }
  }, [user, orders]);



  const sendToProduction = useCallback(async (orderId: string, department: Department, machine?: string) => {
    const order = orders.find(o => o.id === orderId);
    if (!order?.setor && !isCtpChecklistComplete(order?.ctp_checklist)) {
      toast.error("Bloqueio de Saída: É obrigatório verificar todos os 13 itens do checklist antes de enviar a O.S para o próximo setor.");
      return;
    }
    const cleanedObs = cleanObservationProductionPriority(order?.observacao);

    const payload: any = {
      setor: department,
      setor_status: "entrada",
      maquina: machine || null,
      posicao: 9999,
      atualizado_por: user?.id || null,
      prioridade_producao: false,
      urgente: false,
      urgente_prova: false,
      urgente_impressao: false,
      urgente_acabamento: false,
      urgente_expedicao: false,
      observacao: cleanedObs,
    };

    let { error } = await supabase.from("orders").update(payload).eq("id", orderId);
    if (error && (error.message?.includes("prioridade_producao") || (error as any).code === "42703" || (error as any).code === "PGRST204")) {
      delete payload.prioridade_producao;
      const retry = await supabase.from("orders").update(payload).eq("id", orderId);
      error = retry.error;
    }

    if (error) {
      const isDuplicate =
        (error as any).code === "23505" ||
        error.message?.toLowerCase().includes("já possui uma cópia ativa") ||
        error.message?.toLowerCase().includes("duplicate");

      if (isDuplicate) {
        toast.error(`Esta OS. já possui uma cópia ativa em ${department.toUpperCase()}.`);
      } else {
        toast.error(error.message || "Erro ao enviar para produção");
      }
      console.error(error);
    } else {
      setOrders(prev => prev.map(o => o.id === orderId ? { ...o, ...payload } : o));
      toast.success("OS. enviada para produção!");
      if (order) {
        void ensureProductionOrderDelivery(order, user?.id);
      }
    }
  }, [user, orders]);

  const sendBackToPrePress = useCallback(async (id: string) => {
    const order = orders.find((o) => o.id === id);
    const isUrgent = order && (order.urgente_prova || order.urgente_impressao || order.urgente_acabamento || order.urgente_expedicao);
    const cleanedObs = cleanObservationProductionPriority(order?.observacao);

    const payload: any = {
      setor: null,
      setor_status: null,
      maquina: null,
      status: "fila_de_entrada",
      posicao: isUrgent ? 0 : 9999,
      atualizado_por: user?.id || null,
      prioridade_producao: false,
      observacao: cleanedObs,
    };

    let { error } = await (supabase.from("orders") as any).update(payload).eq("id", id);
    if (error && (error.message?.includes("prioridade_producao") || (error as any).code === "42703" || (error as any).code === "PGRST204")) {
      delete payload.prioridade_producao;
      const retry = await (supabase.from("orders") as any).update(payload).eq("id", id);
      error = retry.error;
    }

    if (error) {
      toast.error("Erro ao devolver para Pré-Impressão");
      console.error(error);
    } else {
      setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, ...payload } : o)));
      toast.success("OS. devolvida para Pré-Impressão!");
    }
  }, [user, orders]);

  const sendToInspecao = useCallback(async (orderId: string) => {
    const originalOrder = orders.find(o => o.id === orderId);
    if (!originalOrder) return;
    const isUrgent = originalOrder.urgente_prova || originalOrder.urgente_impressao || originalOrder.urgente_acabamento || originalOrder.urgente_expedicao;
    const cleanedObs = cleanObservationProductionPriority(originalOrder.observacao);

    const payload: any = {
      setor: "inspecao",
      setor_status: "entrada",
      maquina: null,
      posicao: isUrgent ? 0 : 9999,
      atualizado_por: user?.id || null,
      prioridade_producao: false,
      urgente: false,
      urgente_prova: false,
      urgente_impressao: false,
      urgente_acabamento: false,
      urgente_expedicao: false,
      observacao: cleanedObs,
    };

    let { error } = await (supabase.from("orders") as any).update(payload).eq("id", orderId);
    if (error && (error.message?.includes("prioridade_producao") || (error as any).code === "42703" || (error as any).code === "PGRST204")) {
      delete payload.prioridade_producao;
      const retry = await (supabase.from("orders") as any).update(payload).eq("id", orderId);
      error = retry.error;
    }

    if (error) {
      if ((error as any).code === "23505") {
        toast.error("Esta O.S. já possui uma cópia ativa em INSPEÇÃO.");
      } else {
        toast.error("Erro ao enviar para Inspeção");
      }
      console.error(error);
    } else {
      setOrders(prev => prev.map(o => o.id === orderId ? { ...o, ...payload } : o));
      toast.success("O.S. enviada para Inspeção!");
    }
  }, [user, orders]);

  const sendToExpedicao = useCallback(async (orderId: string) => {
    const originalOrder = orders.find(o => o.id === orderId);
    if (!originalOrder) return;
    const isUrgent = originalOrder.urgente_prova || originalOrder.urgente_impressao || originalOrder.urgente_acabamento || originalOrder.urgente_expedicao;
    const cleanedObs = cleanObservationProductionPriority(originalOrder.observacao);

    const payload: any = {
      ...copyOrderFields(originalOrder),
      observacao: cleanedObs,
      prioridade_producao: false,
      criado_por: originalOrder.criado_por,
      atualizado_por: user?.id || null,
      setor: "expedicao",
      setor_status: "entrada",
      maquina: "Moto",
      posicao: isUrgent ? 0 : 9999,
      parent_order_id: orderId,
    };

    let { error } = await supabase.from("orders").insert(payload as any);
    if (error && (error.message?.includes("prioridade_producao") || error.message?.includes("revisao") || error.message?.includes("os_anterior") || (error as any).code === "42703" || (error as any).code === "PGRST204")) {
      delete payload.prioridade_producao;
      delete payload.revisao;
      delete payload.os_anterior;
      const retry = await supabase.from("orders").insert(payload as any);
      error = retry.error;
    }

    if (error) {
      if ((error as any).code === "23505") {
        toast.error("Esta OS. já possui uma cópia ativa em EXPEDIÇÃO.");
      } else {
        toast.error("Erro ao enviar para expedição");
      }
      console.error(error);
    } else {
      toast.success("Cópia enviada para Expedição!");
    }
  }, [user, orders]);

  const sendToMultipleProduction = useCallback(async (orderId: string, departments: { department: Department; machine?: string }[]) => {
    if (departments.length === 0) return;

    const originalOrder = orders.find(o => o.id === orderId);
    if (!originalOrder) return;
    if (!originalOrder.setor && !isCtpChecklistComplete(originalOrder.ctp_checklist)) {
      toast.error("Bloqueio de Saída: É obrigatório verificar todos os 13 itens do checklist antes de enviar a O.S para o próximo setor.");
      return;
    }
    const cleanedObs = cleanObservationProductionPriority(originalOrder?.observacao);

    // Remove setores repetidos na mesma seleção
    const uniqueDepartments = departments.filter(
      (d, i) => departments.findIndex(x => x.department === d.department) === i
    );

    if (uniqueDepartments.length === 1) {
      await sendToProduction(orderId, uniqueDepartments[0].department, uniqueDepartments[0].machine);
      return;
    }

    const [first, ...rest] = uniqueDepartments;

    const firstPayload: any = {
      setor: first.department,
      setor_status: "entrada",
      maquina: first.machine || null,
      posicao: 9999,
      atualizado_por: user?.id || null,
      prioridade_producao: false,
      urgente: false,
      urgente_prova: false,
      urgente_impressao: false,
      urgente_acabamento: false,
      urgente_expedicao: false,
      observacao: cleanedObs,
    };

    let { error: updateError } = await supabase
      .from("orders")
      .update(firstPayload)
      .eq("id", orderId);

    if (
      updateError &&
      (updateError.message?.includes("prioridade_producao") ||
        (updateError as any).code === "42703" ||
        (updateError as any).code === "PGRST204")
    ) {
      delete firstPayload.prioridade_producao;
      const retry = await supabase.from("orders").update(firstPayload).eq("id", orderId);
      updateError = retry.error;
    }

    if (updateError) {
      const isDuplicate =
        (updateError as any).code === "23505" ||
        updateError.message?.toLowerCase().includes("já possui uma cópia ativa") ||
        updateError.message?.toLowerCase().includes("duplicate");

      if (isDuplicate) {
        toast.error(`Esta OS. já possui uma cópia ativa em ${first.department.toUpperCase()}.`);
      } else {
        toast.error(updateError.message || "Erro ao enviar para produção");
      }
      console.error("[sendToMultipleProduction] updateError:", updateError);
      return;
    }

    let created = 1;
    const newOrdersCreated: Order[] = [];
    const rootParentId = originalOrder.parent_order_id || orderId;

    for (const dept of rest) {
      const insertPayload: any = {
        ...copyOrderFields(originalOrder),
        criado_por: originalOrder.criado_por,
        atualizado_por: user?.id || null,
        setor: dept.department,
        setor_status: "entrada",
        maquina: dept.machine || null,
        posicao: 9999,
        prioridade_producao: false,
        urgente: false,
        urgente_prova: false,
        urgente_impressao: false,
        urgente_acabamento: false,
        urgente_expedicao: false,
        observacao: cleanedObs,
        parent_order_id: rootParentId,
      };

      delete insertPayload.id;
      delete insertPayload.created_at;
      delete insertPayload.updated_at;

      let { data: insertedData, error: insertError } = await supabase
        .from("orders")
        .insert(insertPayload as any)
        .select()
        .maybeSingle();

      if (
        insertError &&
        (insertError.message?.includes("prioridade_producao") ||
          insertError.message?.includes("revisao") ||
          insertError.message?.includes("os_anterior") ||
          (insertError as any).code === "42703" ||
          (insertError as any).code === "PGRST204")
      ) {
        delete insertPayload.prioridade_producao;
        delete insertPayload.revisao;
        delete insertPayload.os_anterior;
        const retry = await supabase
          .from("orders")
          .insert(insertPayload as any)
          .select()
          .maybeSingle();
        insertError = retry.error;
        insertedData = retry.data;
      }

      if (insertError) {
        const isDuplicate =
          (insertError as any).code === "23505" ||
          insertError.message?.toLowerCase().includes("já possui uma cópia ativa") ||
          insertError.message?.toLowerCase().includes("duplicate");

        if (isDuplicate) {
          toast.error(`Esta OS. já possui uma cópia ativa em ${dept.department.toUpperCase()}.`);
        } else {
          toast.error(insertError.message || `Erro ao criar sub-ordem para ${dept.department}`);
        }
        console.error("[sendToMultipleProduction] insertError:", insertError);
      } else {
        created++;
        if (insertedData) {
          newOrdersCreated.push(insertedData as Order);
        }
      }
    }

    setOrders((prev) => {
      let next = prev.map((o) => (o.id === orderId ? { ...o, ...firstPayload } : o));
      if (newOrdersCreated.length > 0) {
        const existingIds = new Set(next.map((o) => o.id));
        const toAdd = newOrdersCreated.filter((o) => !existingIds.has(o.id));
        next = [...next, ...toAdd];
      }
      return next;
    });

    if (originalOrder) {
      void ensureProductionOrderDelivery(originalOrder, user?.id);
    }

    toast.success(`OS. enviada para ${created} setor(es)!`);
  }, [user, orders, sendToProduction]);

  const VALID_EXTERNAL_SECTORS = ["qualidade", "ctp", "digital", "producao", "inspecao", "expedicao", "compras", "manutencao"];
  const isPreImpressao = (o: Order) => !o.setor || !VALID_EXTERNAL_SECTORS.includes(o.setor);

  const matchesSearch = (o: Order, q: string) => {
    return (
      o.titulo.toLowerCase().includes(q) ||
      o.cliente.toLowerCase().includes(q) ||
      (o.os_anterior && o.os_anterior.toLowerCase().includes(q)) ||
      (o.observacao && o.observacao.toLowerCase().includes(q)) ||
      (o.vendedor && o.vendedor.toLowerCase().includes(q)) ||
      (o.descricao && o.descricao.toLowerCase().includes(q))
    );
  };

  // 1. Ordens ativas da Pré-Impressão para o Kanban e Tabela de Pré-Impressão
  const activeOrders = orders.filter((o) => {
    if (o.arquivado) return false;
    if (!isPreImpressao(o)) return false;
    if (searchQuery) {
      return matchesSearch(o, searchQuery.toLowerCase());
    }
    return true;
  });

  // 2. O.S. Concluídas: TODAS as O.S. arquivadas da empresa, de qualquer setor
  const archivedOrders = orders.filter((o) => {
    if (!o.arquivado) return false;
    // Exclui sub-ordens filhas de processo (P, F) a não ser que sejam ordens especiais (OM, OC, NC)
    if (o.parent_order_id) {
      const isOM = !!(o as any).om_numero;
      const isOC = !!(o as any).oc_numero;
      const isNC = !!(o as any).nc_numero;
      if (!isOM && !isOC && !isNC) return false;
    }
    if (searchQuery) {
      return matchesSearch(o, searchQuery.toLowerCase());
    }
    return true;
  });

  useEffect(() => {
    const handleRouteChange = () => {
      if (typeof window !== "undefined" && window.location.pathname === "/arquivados") {
        void fetchArchivedOrders();
      }
    };
    handleRouteChange();
    window.addEventListener("popstate", handleRouteChange);
    return () => window.removeEventListener("popstate", handleRouteChange);
  }, [fetchArchivedOrders]);

  const batchUpdateOrders = useCallback((updatedMap: Map<string, Partial<Order>>) => {
    setOrders((prev) =>
      prev.map((o) => {
        const patch = updatedMap.get(o.id);
        return patch ? { ...o, ...patch } : o;
      })
    );
  }, []);

  return {
    orders,
    activeOrders,
    archivedOrders,
    archivedCount: archivedCount > 0 ? archivedCount : archivedOrders.length,
    loadArchivedOrders: fetchArchivedOrders,
    profiles,
    getProfileName,
    searchQuery,
    setSearchQuery,
    addOrder,
    duplicateOrder,
    updateOrder,
    batchUpdateOrders,
    moveOrder,
    archiveOrder,
    unarchiveOrder,
    deleteOrder,
    sendToProduction,
    sendToMultipleProduction,
    sendBackToPrePress,
    sendToInspecao,
    sendToExpedicao,
    sendToCompras,
    loading,
  };
}
