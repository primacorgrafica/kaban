import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { uploadQualidadeEvidenceToSharePoint } from "@/lib/sharepointService";
import { toast } from "sonner";
import { RncEtapa, RncEvidencia, RncHistoricoItem, RncOcorrencia, RncTipoNf, RNC_ETAPAS } from "@/types/rnc";

export interface CreateRncInput {
  os_numero?: string;
  cliente: string;
  servico: string;
  quantidade?: number | null;
  vendedor: string;
  reclamante: string;
  descricao_falha: string;
  tipo_nf?: RncTipoNf;
  files?: File[];
}

export function useRnc() {
  const { user, profile } = useAuth();
  const [ocorrencias, setOcorrencias] = useState<RncOcorrencia[]>([]);
  const [vendedores, setVendedores] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [migrationMissing, setMigrationMissing] = useState(false);

  const userName = profile?.nome || user?.email || "Usuário";

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [{ data: rncData, error: rncErr }, { data: vendData }] = await Promise.all([
        supabase
          .from("rnc_ocorrencias" as any)
          .select("*")
          .order("created_at", { ascending: false }),
        supabase.from("vendedores").select("nome").order("nome", { ascending: true }),
      ]);

      if (rncErr) {
        if (rncErr.message?.includes("rnc_ocorrencias") || rncErr.code === "42P01") {
          setMigrationMissing(true);
        } else {
          toast.error("Erro ao carregar RNCs: " + rncErr.message);
        }
        setOcorrencias([]);
      } else {
        setMigrationMissing(false);
        setOcorrencias((rncData || []) as unknown as RncOcorrencia[]);
      }

      if (vendData) {
        const uniqueNames = Array.from(
          new Set((vendData as any[]).map((v) => String(v.nome || "").trim()).filter(Boolean))
        );
        setVendedores(uniqueNames);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const uploadEvidencias = useCallback(
    async (files: File[], rncNumero = "RNC"): Promise<RncEvidencia[]> => {
      const uploaded: RncEvidencia[] = [];
      for (const file of files) {
        try {
          const spItem = await uploadQualidadeEvidenceToSharePoint(file, rncNumero);
          uploaded.push({
            id: spItem.id,
            name: spItem.name,
            url: spItem.url,
            path: spItem.path,
            type: file.type,
            size: file.size,
            uploaded_at: new Date().toISOString(),
            uploaded_by: userName,
          });
        } catch (err: any) {
          toast.error(`Erro ao enviar ${file.name} para o SharePoint: ${err?.message || "Erro desconhecido"}`);
        }
      }
      return uploaded;
    },
    [userName]
  );

  const createRnc = useCallback(
    async (input: CreateRncInput): Promise<RncOcorrencia | null> => {
      if (
        !input.cliente.trim() ||
        !input.servico.trim() ||
        !input.vendedor.trim() ||
        !input.reclamante.trim() ||
        !input.descricao_falha.trim()
      ) {
        toast.error("Preencha todos os campos obrigatórios (*).");
        return null;
      }

      const { data, error } = await supabase.rpc("create_rnc_ocorrencia" as any, {
        p_os_numero: input.os_numero || null,
        p_cliente: input.cliente,
        p_servico: input.servico,
        p_quantidade: input.quantidade ?? null,
        p_vendedor: input.vendedor,
        p_reclamante: input.reclamante,
        p_descricao_falha: input.descricao_falha,
        p_evidencias: [],
        p_criado_por: user?.id || null,
        p_criado_por_nome: userName,
      });

      if (error) {
        toast.error("Erro ao criar RNC: " + error.message);
        return null;
      }

      const created = data as unknown as RncOcorrencia;

      if (input.tipo_nf) {
        await supabase
          .from("rnc_ocorrencias" as any)
          .update({ tipo_nf: input.tipo_nf })
          .eq("id", created.id);
      }

      if (input.files && input.files.length > 0) {
        const evidencias = await uploadEvidencias(input.files, created.numero);
        if (evidencias.length > 0) {
          await supabase
            .from("rnc_ocorrencias" as any)
            .update({ evidencias })
            .eq("id", created.id);
          created.evidencias = evidencias;
        }
      }

      setOcorrencias((prev) => [created, ...prev]);
      toast.success(`RNC ${created.numero} criada com sucesso!`);
      return created;
    },
    [uploadEvidencias, user?.id, userName]
  );

  const updateRnc = useCallback(
    async (
      rnc: RncOcorrencia,
      updates: Partial<Pick<RncOcorrencia, "os_numero" | "cliente" | "servico" | "quantidade" | "vendedor" | "reclamante" | "descricao_falha" | "causa" | "acao_corretiva" | "evidencias">>,
      detalhes?: string
    ): Promise<boolean> => {
      const payload = { ...updates, updated_at: new Date().toISOString() };
      const { error } = await supabase
        .from("rnc_ocorrencias" as any)
        .update(payload)
        .eq("id", rnc.id);

      if (error) {
        toast.error("Erro ao atualizar RNC: " + error.message);
        return false;
      }

      await supabase.from("rnc_historico" as any).insert({
        rnc_id: rnc.id,
        etapa_anterior: rnc.etapa,
        etapa_nova: rnc.etapa,
        acao: "edicao",
        detalhes: detalhes || "Campos da ocorrência atualizados.",
        usuario_id: user?.id || null,
        usuario_nome: userName,
      });

      setOcorrencias((prev) => prev.map((item) => (item.id === rnc.id ? { ...item, ...payload } : item)));
      toast.success("Ocorrência atualizada.");
      return true;
    },
    [user?.id, userName]
  );

  const moveRnc = useCallback(
    async (rnc: RncOcorrencia, novaEtapa: RncEtapa): Promise<boolean> => {
      if (rnc.etapa === novaEtapa) return true;

      // Regra: Não permitir avançar para FECHAMENTO ou SAÍDA sem CAUSA e AÇÃO CORRETIVA
      if (novaEtapa === "fechamento" || novaEtapa === "saida") {
        if (!rnc.causa?.trim() || !rnc.acao_corretiva?.trim()) {
          toast.error("Para avançar para Fechamento/Saída, preencha os campos CAUSA e AÇÃO CORRETIVA.");
          return false;
        }
      }

      const nowIso = new Date().toISOString();
      const extra: Record<string, any> = {
        etapa: novaEtapa,
        updated_at: nowIso,
      };
      if (novaEtapa === "saida") {
        extra.encerrado_por = user?.id || null;
        extra.encerrado_por_nome = userName;
        extra.encerrado_em = nowIso;
      }

      const { error } = await supabase
        .from("rnc_ocorrencias" as any)
        .update(extra)
        .eq("id", rnc.id);

      if (error) {
        toast.error("Erro ao mover RNC: " + error.message);
        return false;
      }

      const oldLabel = RNC_ETAPAS.find((e) => e.id === rnc.etapa)?.label || rnc.etapa;
      const newLabel = RNC_ETAPAS.find((e) => e.id === novaEtapa)?.label || novaEtapa;

      await supabase.from("rnc_historico" as any).insert({
        rnc_id: rnc.id,
        etapa_anterior: rnc.etapa,
        etapa_nova: novaEtapa,
        acao: novaEtapa === "saida" ? "encerramento" : "movimentacao",
        detalhes: `Movida de ${oldLabel} para ${newLabel}.`,
        usuario_id: user?.id || null,
        usuario_nome: userName,
      });

      setOcorrencias((prev) => prev.map((item) => (item.id === rnc.id ? { ...item, ...extra } : item)));
      toast.success(`RNC ${rnc.numero} movida para ${newLabel}.`);
      return true;
    },
    [user?.id, userName]
  );

  const fetchHistorico = useCallback(async (rncId: string): Promise<RncHistoricoItem[]> => {
    const { data, error } = await supabase
      .from("rnc_historico" as any)
      .select("*")
      .eq("rnc_id", rncId)
      .order("created_at", { ascending: false });

    if (error) return [];
    return (data || []) as unknown as RncHistoricoItem[];
  }, []);

  const archiveRnc = useCallback(
    async (rnc: RncOcorrencia): Promise<boolean> => {
      const { error } = await supabase
        .from("rnc_ocorrencias" as any)
        .update({ arquivado: true, updated_at: new Date().toISOString() })
        .eq("id", rnc.id);
      if (error) {
        toast.error("Erro ao arquivar RNC: " + error.message);
        return false;
      }
      await supabase.from("rnc_historico" as any).insert({
        rnc_id: rnc.id,
        etapa_anterior: rnc.etapa,
        etapa_nova: rnc.etapa,
        acao: "arquivamento",
        detalhes: `RNC ${rnc.numero} arquivada.`,
        usuario_id: user?.id || null,
        usuario_nome: userName,
      });
      setOcorrencias((prev) => prev.map((item) => (item.id === rnc.id ? { ...item, arquivado: true } : item)));
      toast.success(`RNC ${rnc.numero} arquivada.`);
      return true;
    },
    [user?.id, userName]
  );

  const unarchiveRnc = useCallback(
    async (rnc: RncOcorrencia): Promise<boolean> => {
      const { error } = await supabase
        .from("rnc_ocorrencias" as any)
        .update({ arquivado: false, updated_at: new Date().toISOString() })
        .eq("id", rnc.id);
      if (error) {
        toast.error("Erro ao desarquivar RNC: " + error.message);
        return false;
      }
      setOcorrencias((prev) => prev.map((item) => (item.id === rnc.id ? { ...item, arquivado: false } : item)));
      toast.success(`RNC ${rnc.numero} restaurada para Saída.`);
      return true;
    },
    []
  );

  const deleteManyRnc = useCallback(async (ids: string[]): Promise<boolean> => {
    if (ids.length === 0) return true;
    const { error } = await supabase.from("rnc_ocorrencias" as any).delete().in("id", ids);
    if (error) {
      toast.error("Erro ao remover RNC(s): " + error.message);
      return false;
    }
    const idSet = new Set(ids);
    setOcorrencias((prev) => prev.filter((item) => !idSet.has(item.id)));
    toast.success(`${ids.length} RNC(s) removida(s).`);
    return true;
  }, []);

  return {
    ocorrencias,
    vendedores,
    loading,
    migrationMissing,
    reload: fetchAll,
    createRnc,
    updateRnc,
    moveRnc,
    uploadEvidencias,
    fetchHistorico,
    archiveRnc,
    unarchiveRnc,
    deleteManyRnc,
  };
}
