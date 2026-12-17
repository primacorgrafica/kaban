import { useState, useMemo, useEffect } from "react";
import { toast } from "sonner";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import {
  Plus,
  Search,
  Paperclip,
  Clock,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  Upload,
  FileVideo,
  Image as ImageIcon,
  History,
  Save,
  Loader2,
  ShieldAlert,
  Archive,
  ArchiveRestore,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useRnc } from "@/hooks/useRnc";
import { RNC_ETAPAS, RncEtapa, RncHistoricoItem, RncOcorrencia, RncTipoNf } from "@/types/rnc";

interface QualidadeRncViewProps {
  readOnly?: boolean;
}

export function QualidadeRncView({ readOnly = false }: QualidadeRncViewProps) {
  const {
    ocorrencias,
    vendedores,
    loading,
    migrationMissing,
    createRnc,
    updateRnc,
    moveRnc,
    uploadEvidencias,
    fetchHistorico,
    archiveRnc,
    unarchiveRnc,
    deleteManyRnc,
  } = useRnc();

  // Arquivadas
  const [showArchived, setShowArchived] = useState(false);
  const [archivedSearch, setArchivedSearch] = useState("");
  const [selectedArchivedIds, setSelectedArchivedIds] = useState<string[]>([]);

  // Drag & Drop entre etapas
  const [draggedRncId, setDraggedRncId] = useState<string | null>(null);
  const [dragOverEtapa, setDragOverEtapa] = useState<RncEtapa | null>(null);

  // Filtros
  const [search, setSearch] = useState("");
  const [etapaFilter, setEtapaFilter] = useState<string>("todas");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  // Modal de criação
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formOs, setFormOs] = useState("");
  const [formCliente, setFormCliente] = useState("");
  const [formServico, setFormServico] = useState("");
  const [formQuantidade, setFormQuantidade] = useState("");
  const [formVendedor, setFormVendedor] = useState("");
  const [formReclamante, setFormReclamante] = useState("");
  const [formDescricao, setFormDescricao] = useState("");
  const [formTipoNf, setFormTipoNf] = useState<RncTipoNf | "">("");
  const [formFiles, setFormFiles] = useState<File[]>([]);

  // Modal de detalhes/edição
  const [selectedRnc, setSelectedRnc] = useState<RncOcorrencia | null>(null);
  const [historico, setHistorico] = useState<RncHistoricoItem[]>([]);
  const [loadingHist, setLoadingHist] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  const [editOs, setEditOs] = useState("");
  const [editCliente, setEditCliente] = useState("");
  const [editServico, setEditServico] = useState("");
  const [editQuantidade, setEditQuantidade] = useState("");
  const [editVendedor, setEditVendedor] = useState("");
  const [editReclamante, setEditReclamante] = useState("");
  const [editDescricao, setEditDescricao] = useState("");
  const [editCausa, setEditCausa] = useState("");
  const [editAcao, setEditAcao] = useState("");
  const [editTipoNf, setEditTipoNf] = useState<RncTipoNf | "">("");
  const [editProcedente, setEditProcedente] = useState<"sim" | "nao" | "">("");

  useEffect(() => {
    if (!selectedRnc) return;
    setEditOs(selectedRnc.os_numero || "");
    setEditCliente(selectedRnc.cliente || "");
    setEditServico(selectedRnc.servico || "");
    setEditQuantidade(selectedRnc.quantidade != null ? String(selectedRnc.quantidade) : "");
    setEditVendedor(selectedRnc.vendedor || "");
    setEditReclamante(selectedRnc.reclamante || "");
    setEditDescricao(selectedRnc.descricao_falha || "");
    setEditCausa(selectedRnc.causa || "");
    setEditAcao(selectedRnc.acao_corretiva || "");
    setEditTipoNf(selectedRnc.tipo_nf || "");
    setEditProcedente(
      selectedRnc.procedente === true ? "sim" : selectedRnc.procedente === false ? "nao" : ""
    );

    setLoadingHist(true);
    fetchHistorico(selectedRnc.id).then((rows) => {
      setHistorico(rows);
      setLoadingHist(false);
    });
  }, [selectedRnc, fetchHistorico]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ocorrencias.filter((o) => {
      if (o.arquivado) return false;
      if (etapaFilter !== "todas" && o.etapa !== etapaFilter) return false;
      if (dateFrom && o.created_at.slice(0, 10) < dateFrom) return false;
      if (dateTo && o.created_at.slice(0, 10) > dateTo) return false;
      if (!q) return true;
      return (
        o.numero.toLowerCase().includes(q) ||
        (o.os_numero || "").toLowerCase().includes(q) ||
        o.cliente.toLowerCase().includes(q) ||
        o.vendedor.toLowerCase().includes(q) ||
        o.reclamante.toLowerCase().includes(q) ||
        o.servico.toLowerCase().includes(q)
      );
    });
  }, [ocorrencias, search, etapaFilter, dateFrom, dateTo]);

  const archivedList = useMemo(() => {
    const q = archivedSearch.trim().toLowerCase();
    return ocorrencias.filter((o) => {
      if (!o.arquivado) return false;
      if (!q) return true;
      return (
        o.numero.toLowerCase().includes(q) ||
        (o.os_numero || "").toLowerCase().includes(q) ||
        o.cliente.toLowerCase().includes(q) ||
        o.vendedor.toLowerCase().includes(q) ||
        o.reclamante.toLowerCase().includes(q) ||
        o.servico.toLowerCase().includes(q)
      );
    });
  }, [ocorrencias, archivedSearch]);

  const archivedCount = useMemo(() => ocorrencias.filter((o) => o.arquivado).length, [ocorrencias]);

  const resetCreateForm = () => {
    setFormOs("");
    setFormCliente("");
    setFormServico("");
    setFormQuantidade("");
    setFormVendedor("");
    setFormReclamante("");
    setFormDescricao("");
    setFormTipoNf("");
    setFormFiles([]);
  };

  const handleCreate = async () => {
    setCreating(true);
    const created = await createRnc({
      os_numero: formOs,
      cliente: formCliente,
      servico: formServico,
      quantidade: formQuantidade ? Number(formQuantidade) : null,
      vendedor: formVendedor,
      reclamante: formReclamante,
      descricao_falha: formDescricao,
      tipo_nf: formTipoNf || undefined,
      files: formFiles,
    });
    setCreating(false);
    if (created) {
      resetCreateForm();
      setCreateOpen(false);
    }
  };

  const handleSaveDetails = async () => {
    if (!selectedRnc) return;
    if (selectedRnc.etapa === "analise" && !editProcedente) {
      toast.error("Informe se a RNC é Procedente (Sim/Não) na etapa de Análise.");
      return;
    }
    const procedenteValue = editProcedente === "sim" ? true : editProcedente === "nao" ? false : null;
    setSavingEdit(true);
    const ok = await updateRnc(selectedRnc, {
      os_numero: editOs.trim() || null,
      cliente: editCliente.trim(),
      servico: editServico.trim(),
      quantidade: editQuantidade ? Number(editQuantidade) : null,
      vendedor: editVendedor.trim(),
      reclamante: editReclamante.trim(),
      descricao_falha: editDescricao.trim(),
      causa: editCausa.trim() || null,
      acao_corretiva: editAcao.trim() || null,
      tipo_nf: editTipoNf || null,
      procedente: procedenteValue,
    });
    setSavingEdit(false);
    if (ok) {
      setSelectedRnc((prev) =>
        prev
          ? {
              ...prev,
              os_numero: editOs.trim() || null,
              cliente: editCliente.trim(),
              servico: editServico.trim(),
              quantidade: editQuantidade ? Number(editQuantidade) : null,
              vendedor: editVendedor.trim(),
              reclamante: editReclamante.trim(),
              descricao_falha: editDescricao.trim(),
              causa: editCausa.trim() || null,
              acao_corretiva: editAcao.trim() || null,
              tipo_nf: editTipoNf || null,
              procedente: procedenteValue,
            }
          : null
      );
      const rows = await fetchHistorico(selectedRnc.id);
      setHistorico(rows);
    }
  };

  const handleAddEvidencias = async (files: FileList | null) => {
    if (!selectedRnc || !files || files.length === 0) return;
    const uploaded = await uploadEvidencias(Array.from(files), selectedRnc.numero);
    if (uploaded.length === 0) return;
    const merged = [...(selectedRnc.evidencias || []), ...uploaded];
    const ok = await updateRnc(selectedRnc, { evidencias: merged }, `${uploaded.length} evidência(s) anexada(s).`);
    if (ok) {
      setSelectedRnc((prev) => (prev ? { ...prev, evidencias: merged } : null));
      const rows = await fetchHistorico(selectedRnc.id);
      setHistorico(rows);
    }
  };

  const handleMove = async (rnc: RncOcorrencia, target: RncEtapa) => {
    const currentWithEdits: RncOcorrencia =
      selectedRnc && selectedRnc.id === rnc.id
        ? {
            ...rnc,
            causa: editCausa.trim() || null,
            acao_corretiva: editAcao.trim() || null,
            procedente: editProcedente === "sim" ? true : editProcedente === "nao" ? false : null,
          }
        : rnc;
    if (currentWithEdits.etapa === "analise" && target !== "entrada" && currentWithEdits.procedente == null) {
      toast.error("Marque se a RNC é Procedente (Sim/Não) antes de avançar da etapa de Análise.");
      return;
    }
    const ok = await moveRnc(currentWithEdits, target);
    if (ok && selectedRnc && selectedRnc.id === rnc.id) {
      setSelectedRnc((prev) => (prev ? { ...prev, etapa: target } : null));
      const rows = await fetchHistorico(rnc.id);
      setHistorico(rows);
    }
  };

  if (migrationMissing) {
    return (
      <div className="p-6 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-300 space-y-2">
        <div className="flex items-center gap-2 font-bold text-sm">
          <ShieldAlert className="h-5 w-5" />
          Estrutura de RNC pendente no banco de dados
        </div>
        <p className="text-xs text-muted-foreground">
          Execute a migration <code className="px-1 py-0.5 rounded bg-muted">supabase/migrations/20261217_create_rnc_qualidade.sql</code> no Supabase para ativar as tabelas de Não Conformidades (RNC).
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Barra superior: filtros + botão Nova RNC */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-card/60 border border-border/70 rounded-xl p-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar RNC, OS, cliente, vendedor..."
              className="h-8 pl-8 text-xs"
            />
          </div>

          <Button
            variant={showArchived ? "secondary" : "outline"}
            size="sm"
            onClick={() => {
              setShowArchived((v) => !v);
              setSelectedArchivedIds([]);
            }}
            className="h-8 gap-1.5 text-xs"
          >
            <Archive className="h-3.5 w-3.5" />
            RNC Arquivadas
            <span className="px-1.5 py-0.2 rounded-full bg-muted text-[10px] font-mono-tech font-bold">
              {archivedCount}
            </span>
          </Button>
        </div>

        {!readOnly && (
          <Button size="sm" onClick={() => setCreateOpen(true)} className="h-8 gap-1.5 text-xs">
            <Plus className="h-3.5 w-3.5" />
            Nova RNC
          </Button>
        )}
      </div>

      {/* View: RNC Arquivadas OR Kanban de 5 Etapas */}
      {showArchived ? (
        <div className="rounded-xl border border-border/60 bg-card/40 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {!readOnly && archivedList.length > 0 && (
                <Button
                  variant="destructive"
                  size="sm"
                  className="h-8 rounded-full gap-1.5 text-xs"
                  onClick={async () => {
                    const targetIds =
                      selectedArchivedIds.length > 0 ? selectedArchivedIds : archivedList.map((a) => a.id);
                    const ok = await deleteManyRnc(targetIds);
                    if (ok) setSelectedArchivedIds([]);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {selectedArchivedIds.length > 0
                    ? `Remover selecionadas (${selectedArchivedIds.length})`
                    : "Remover todos"}
                </Button>
              )}
              <div className="relative min-w-[220px]">
                <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={archivedSearch}
                  onChange={(e) => setArchivedSearch(e.target.value)}
                  placeholder="Buscar..."
                  className="h-8 pl-8 text-xs rounded-full"
                />
              </div>
            </div>

            {archivedList.length > 0 && !readOnly && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                <Checkbox
                  checked={selectedArchivedIds.length === archivedList.length && archivedList.length > 0}
                  onCheckedChange={(checked) =>
                    setSelectedArchivedIds(checked ? archivedList.map((a) => a.id) : [])
                  }
                />
                Selecionar todas ({archivedList.length})
              </label>
            )}
          </div>

          {archivedList.length === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-10 italic">Nenhuma RNC arquivada.</p>
          ) : (
            <div className="space-y-2">
              {archivedList.map((o) => (
                <div
                  key={o.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-lg border border-border/60 bg-card hover:border-primary/40 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {!readOnly && (
                      <Checkbox
                        checked={selectedArchivedIds.includes(o.id)}
                        onCheckedChange={(checked) =>
                          setSelectedArchivedIds((prev) =>
                            checked ? [...prev, o.id] : prev.filter((id) => id !== o.id)
                          )
                        }
                      />
                    )}
                    <div className="min-w-0 flex-1 cursor-pointer" onClick={() => setSelectedRnc(o)}>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono-tech font-bold text-primary">{o.numero}</span>
                        {o.os_numero && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted font-mono-tech">
                            OS {o.os_numero}
                          </span>
                        )}
                        <span className="text-xs font-semibold truncate">{o.cliente}</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground truncate">
                        {o.servico} — {o.descricao_falha}
                      </div>
                    </div>
                  </div>

                  {!readOnly && (
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px] gap-1"
                        onClick={() => unarchiveRnc(o)}
                      >
                        <ArchiveRestore className="h-3 w-3" />
                        Desarquivar
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-rose-500 hover:text-rose-600"
                        onClick={() => deleteManyRnc([o.id])}
                        title="Excluir RNC"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground gap-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando ocorrências de Qualidade...
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-3">
          {RNC_ETAPAS.map((etapa, etapaIdx) => {
            const items = filtered.filter((o) => o.etapa === etapa.id);
            const prevEtapa = etapaIdx > 0 ? RNC_ETAPAS[etapaIdx - 1].id : null;
            const nextEtapa = etapaIdx < RNC_ETAPAS.length - 1 ? RNC_ETAPAS[etapaIdx + 1].id : null;

            return (
              <div
                key={etapa.id}
                onDragOver={(e) => {
                  if (readOnly || !draggedRncId) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dragOverEtapa !== etapa.id) setDragOverEtapa(etapa.id);
                }}
                onDragLeave={() => {
                  if (dragOverEtapa === etapa.id) setDragOverEtapa(null);
                }}
                onDrop={async (e) => {
                  e.preventDefault();
                  setDragOverEtapa(null);
                  if (readOnly) return;
                  const id = e.dataTransfer.getData("text/plain") || draggedRncId;
                  setDraggedRncId(null);
                  if (!id) return;
                  const rnc = filtered.find((item) => item.id === id);
                  if (rnc && rnc.etapa !== etapa.id) {
                    await handleMove(rnc, etapa.id);
                  }
                }}
                className={`flex flex-col rounded-xl border min-h-[420px] transition-colors ${
                  dragOverEtapa === etapa.id
                    ? "border-primary/70 bg-primary/10"
                    : "border-border/60 bg-card/40"
                }`}
              >
                <div className="p-3 border-b border-border/50 flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider">{etapa.label}</h3>
                    <p className="text-[10px] text-muted-foreground">{etapa.description}</p>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-mono-tech font-bold border ${etapa.color}`}>
                    {items.length}
                  </span>
                </div>

                <div className="p-2 space-y-2 flex-1 overflow-y-auto max-h-[65vh]">
                  {items.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground text-center py-8 italic">Nenhuma ocorrência</p>
                  ) : (
                    items.map((o) => (
                      <div
                        key={o.id}
                        draggable={!readOnly}
                        onDragStart={(e) => {
                          if (readOnly) return;
                          setDraggedRncId(o.id);
                          e.dataTransfer.setData("text/plain", o.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => {
                          setDraggedRncId(null);
                          setDragOverEtapa(null);
                        }}
                        onClick={() => setSelectedRnc(o)}
                        className={`p-3 rounded-lg border border-border/70 bg-card hover:border-primary/50 transition-all cursor-pointer space-y-1.5 ${
                          draggedRncId === o.id ? "opacity-50" : ""
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-xs font-mono-tech font-bold text-primary">{o.numero}</span>
                            {o.tipo_nf === "interna" && (
                              <span className="text-[10px] px-2 py-0.5 rounded-md border border-amber-500/40 bg-amber-500/15 text-amber-400 font-bold uppercase tracking-wide">
                                INTERNA
                              </span>
                            )}
                            {o.tipo_nf === "externa" && (
                              <span className="text-[10px] px-2 py-0.5 rounded-md border border-red-500/40 bg-red-500/15 text-red-400 font-bold uppercase tracking-wide">
                                EXTERNA
                              </span>
                            )}
                          </div>
                          {o.os_numero && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted font-mono-tech shrink-0">
                              OS {o.os_numero}
                            </span>
                          )}
                        </div>

                        <div className="text-xs font-semibold truncate">{o.cliente}</div>
                        <div className="text-[11px] text-muted-foreground truncate">{o.servico}</div>
                        <p className="text-[11px] text-muted-foreground line-clamp-2">{o.descricao_falha}</p>

                        <div className="space-y-0.5 pt-1 text-[10px] text-muted-foreground">
                          <div className="flex items-center justify-between gap-1">
                            <span>Criado: {format(new Date(o.created_at), "dd/MM HH:mm", { locale: ptBR })}</span>
                            <span>Mov.: {format(new Date(o.updated_at), "dd/MM HH:mm", { locale: ptBR })}</span>
                          </div>
                          {(o.encerrado_por_nome || o.criado_por_nome) && (
                            <div className="truncate">
                              Por: {o.encerrado_por_nome || o.criado_por_nome}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-between pt-1 border-t border-border/40 text-[10px] text-muted-foreground">
                          <span className="flex items-center gap-1">
                            <Paperclip className="h-3 w-3" />
                            {o.evidencias?.length || 0}
                          </span>
                          {!readOnly && (
                            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                              {prevEtapa && (
                                <button
                                  type="button"
                                  onClick={() => handleMove(o, prevEtapa)}
                                  className="p-1 rounded hover:bg-muted"
                                  title="Voltar etapa"
                                >
                                  <ArrowLeft className="h-3 w-3" />
                                </button>
                              )}
                              {nextEtapa && (
                                <button
                                  type="button"
                                  onClick={() => handleMove(o, nextEtapa)}
                                  className="p-1 rounded hover:bg-muted text-primary"
                                  title="Avançar etapa"
                                >
                                  <ArrowRight className="h-3 w-3" />
                                </button>
                              )}
                              {etapa.id === "saida" && (
                                <button
                                  type="button"
                                  onClick={() => archiveRnc(o)}
                                  className="p-1 rounded hover:bg-muted text-amber-500"
                                  title="Arquivar RNC"
                                >
                                  <Archive className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Nova RNC */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">Nova Não Conformidade (RNC)</DialogTitle>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs">OS</Label>
              <Input value={formOs} onChange={(e) => setFormOs(e.target.value)} placeholder="Número da OS" className="h-8 text-xs" />
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Tipo de NF</Label>
              <Select value={formTipoNf} onValueChange={(v) => setFormTipoNf(v as RncTipoNf)}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="Selecione..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="interna">Interna</SelectItem>
                  <SelectItem value="externa">Externa</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Quantidade</Label>
              <Input
                type="number"
                value={formQuantidade}
                onChange={(e) => setFormQuantidade(e.target.value)}
                placeholder="Ex: 500"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">Cliente *</Label>
              <Input
                value={formCliente}
                onChange={(e) => setFormCliente(e.target.value)}
                placeholder="Digite o nome do cliente"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">Serviço *</Label>
              <Input
                value={formServico}
                onChange={(e) => setFormServico(e.target.value)}
                placeholder="Identifique o serviço"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Vendedor *</Label>
              {vendedores.length > 0 ? (
                <Select value={formVendedor} onValueChange={setFormVendedor}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="Selecione o vendedor" />
                  </SelectTrigger>
                  <SelectContent>
                    {vendedores.map((v) => (
                      <SelectItem key={v} value={v}>
                        {v}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  value={formVendedor}
                  onChange={(e) => setFormVendedor(e.target.value)}
                  placeholder="Nome do vendedor"
                  className="h-8 text-xs"
                />
              )}
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Reclamante *</Label>
              <Input
                value={formReclamante}
                onChange={(e) => setFormReclamante(e.target.value)}
                placeholder="Quem comunicou/registrou"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">Descrição da Falha *</Label>
              <Textarea
                value={formDescricao}
                onChange={(e) => setFormDescricao(e.target.value)}
                placeholder="Descreva detalhadamente o problema identificado..."
                rows={4}
                className="text-xs"
              />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">Evidências (Fotos e Vídeos)</Label>
              <Input
                type="file"
                accept="image/*,video/*"
                multiple
                onChange={(e) => setFormFiles(e.target.files ? Array.from(e.target.files) : [])}
                className="h-9 text-xs cursor-pointer"
              />
              {formFiles.length > 0 && (
                <p className="text-[11px] text-muted-foreground">{formFiles.length} arquivo(s) selecionado(s)</p>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              Cancelar
            </Button>
            <Button size="sm" onClick={handleCreate} disabled={creating} className="gap-1.5">
              {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Salvar RNC
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal: Detalhes / Edição / Histórico */}
      <Dialog open={!!selectedRnc} onOpenChange={(open) => !open && setSelectedRnc(null)}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          {selectedRnc && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
                  <DialogTitle className="text-base font-bold flex items-center gap-2">
                    <span className="font-mono-tech text-primary">{selectedRnc.numero}</span>
                    <span>— {selectedRnc.cliente}</span>
                  </DialogTitle>
                  <Select
                    value={selectedRnc.etapa}
                    onValueChange={(v) => handleMove(selectedRnc, v as RncEtapa)}
                    disabled={readOnly}
                  >
                    <SelectTrigger className="h-8 w-[150px] text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {RNC_ETAPAS.map((et) => (
                        <SelectItem key={et.id} value={et.id}>
                          {et.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </DialogHeader>

              <div className="space-y-4 py-2">
                {/* Grupo A: Dados da Ocorrência */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Número</Label>
                    <Input value={selectedRnc.numero} disabled className="h-8 text-xs font-mono-tech" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">OS</Label>
                    <Input value={editOs} onChange={(e) => setEditOs(e.target.value)} disabled={readOnly} className="h-8 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Tipo de NF</Label>
                    <Select
                      value={editTipoNf}
                      onValueChange={(v) => setEditTipoNf(v as RncTipoNf)}
                      disabled={readOnly}
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Selecione..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="interna">Interna</SelectItem>
                        <SelectItem value="externa">Externa</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">
                      Procedente {selectedRnc.etapa === "analise" && <span className="text-destructive">*</span>}
                    </Label>
                    <div className="flex items-center gap-2 h-8">
                      <Button
                        type="button"
                        size="sm"
                        variant={editProcedente === "sim" ? "default" : "outline"}
                        onClick={() => !readOnly && setEditProcedente("sim")}
                        disabled={readOnly}
                        className="h-8 flex-1 text-xs"
                      >
                        Sim
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={editProcedente === "nao" ? "destructive" : "outline"}
                        onClick={() => !readOnly && setEditProcedente("nao")}
                        disabled={readOnly}
                        className="h-8 flex-1 text-xs"
                      >
                        Não
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Quantidade</Label>
                    <Input
                      type="number"
                      value={editQuantidade}
                      onChange={(e) => setEditQuantidade(e.target.value)}
                      disabled={readOnly}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <Label className="text-xs">Cliente *</Label>
                    <Input value={editCliente} onChange={(e) => setEditCliente(e.target.value)} disabled={readOnly} className="h-8 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Vendedor *</Label>
                    <Input value={editVendedor} onChange={(e) => setEditVendedor(e.target.value)} disabled={readOnly} className="h-8 text-xs" />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <Label className="text-xs">Serviço *</Label>
                    <Input value={editServico} onChange={(e) => setEditServico(e.target.value)} disabled={readOnly} className="h-8 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Reclamante *</Label>
                    <Input value={editReclamante} onChange={(e) => setEditReclamante(e.target.value)} disabled={readOnly} className="h-8 text-xs" />
                  </div>
                  <div className="space-y-1 sm:col-span-3">
                    <Label className="text-xs">Descrição da Falha *</Label>
                    <Textarea value={editDescricao} onChange={(e) => setEditDescricao(e.target.value)} disabled={readOnly} rows={3} className="text-xs" />
                  </div>
                </div>

                {/* Grupo B: Análise e Resolução */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border/50">
                  <div className="space-y-1">
                    <Label className="text-xs">Causa (Análise)</Label>
                    <Textarea
                      value={editCausa}
                      onChange={(e) => setEditCausa(e.target.value)}
                      disabled={readOnly}
                      placeholder="Registre a causa identificada..."
                      rows={3}
                      className="text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Ação Corretiva (Resolução)</Label>
                    <Textarea
                      value={editAcao}
                      onChange={(e) => setEditAcao(e.target.value)}
                      disabled={readOnly}
                      placeholder="Registre a ação corretiva adotada..."
                      rows={3}
                      className="text-xs"
                    />
                  </div>
                </div>

                {!readOnly && (
                  <div className="flex justify-end">
                    <Button size="sm" onClick={handleSaveDetails} disabled={savingEdit} className="h-8 gap-1.5 text-xs">
                      {savingEdit ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                      Salvar Alterações
                    </Button>
                  </div>
                )}

                {/* Evidências */}
                <div className="space-y-2 pt-2 border-t border-border/50">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-bold flex items-center gap-1.5">
                      <Paperclip className="h-3.5 w-3.5" />
                      Evidências ({selectedRnc.evidencias?.length || 0})
                    </Label>
                    {!readOnly && (
                      <label className="inline-flex items-center gap-1.5 text-xs text-primary cursor-pointer hover:underline">
                        <Upload className="h-3.5 w-3.5" />
                        Anexar fotos/vídeos
                        <input
                          type="file"
                          accept="image/*,video/*"
                          multiple
                          className="hidden"
                          onChange={(e) => handleAddEvidencias(e.target.files)}
                        />
                      </label>
                    )}
                  </div>

                  {selectedRnc.evidencias && selectedRnc.evidencias.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {selectedRnc.evidencias.map((ev) => (
                        <a
                          key={ev.id}
                          href={ev.url}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-lg border border-border/60 overflow-hidden bg-muted/30 hover:border-primary/50 transition-colors"
                        >
                          {ev.type?.startsWith("video/") ? (
                            <video src={ev.url} controls className="w-full h-28 object-cover" />
                          ) : (
                            <img src={ev.url} alt={ev.name} className="w-full h-28 object-cover" />
                          )}
                          <div className="px-2 py-1 text-[10px] truncate flex items-center gap-1">
                            {ev.type?.startsWith("video/") ? <FileVideo className="h-3 w-3 shrink-0" /> : <ImageIcon className="h-3 w-3 shrink-0" />}
                            <span className="truncate">{ev.name}</span>
                          </div>
                        </a>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground italic">Nenhuma evidência anexada.</p>
                  )}
                </div>

                {/* Histórico */}
                <div className="space-y-2 pt-2 border-t border-border/50">
                  <Label className="text-xs font-bold flex items-center gap-1.5">
                    <History className="h-3.5 w-3.5" />
                    Histórico e Rastreabilidade
                  </Label>
                  {loadingHist ? (
                    <p className="text-xs text-muted-foreground">Carregando histórico...</p>
                  ) : historico.length === 0 ? (
                    <p className="text-xs text-muted-foreground italic">Sem registros no histórico.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {historico.map((h) => (
                        <div key={h.id} className="text-[11px] p-2 rounded-lg bg-muted/40 border border-border/40 flex items-start justify-between gap-2">
                          <div>
                            <span className="font-semibold">{h.usuario_nome || "Sistema"}</span>{" "}
                            <span className="text-muted-foreground">— {h.detalhes || h.acao}</span>
                          </div>
                          <span className="text-[10px] text-muted-foreground font-mono-tech shrink-0">
                            {format(new Date(h.created_at), "dd/MM/yyyy HH:mm", { locale: ptBR })}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
