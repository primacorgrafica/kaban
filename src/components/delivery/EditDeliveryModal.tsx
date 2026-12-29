import { useState, useEffect, useMemo } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { isManualDeliveryDemand } from "@/lib/deliveryService";
import {
  ROTAS_DISPONIVEIS,
  canAlterRouteStop,
  formatDriverVehiclesBadgesText,
  type Entregador,
  type RotaId,
} from "@/types/delivery";
import type { Order } from "@/types/order";
import {
  PackagePlus,
  Truck,
  MapPin,
  User,
  AlertTriangle,
  Building2,
  FileText,
  Bike,
  Car,
  Pencil,
  Route,
  Lock,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { format } from "date-fns";

interface EditDeliveryModalProps {
  order: Order | null;
  groupOrderIds?: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
  entregadores?: Entregador[];
}

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return "";
  try {
    const parsed = new Date(iso);
    if (isNaN(parsed.getTime())) return "";
    return format(parsed, "yyyy-MM-dd'T'HH:mm");
  } catch {
    return "";
  }
}

export function EditDeliveryModal({
  order,
  groupOrderIds = [],
  open,
  onOpenChange,
  onSuccess,
  entregadores = [],
}: EditDeliveryModalProps) {
  const { user } = useAuth();
  const [saving, setSaving] = useState(false);

  const isManual = useMemo(
    () =>
      Boolean(
        order &&
          isManualDeliveryDemand({
            tipo_entrega: order.tipo_entrega,
            tipo_trabalho: order.tipo_trabalho,
          })
      ),
    [order]
  );

  const isMerged = groupOrderIds.length > 1;
  const isRouteLocked = Boolean(order && !canAlterRouteStop(order.status_entrega));

  // Form State
  const [tipo, setTipo] = useState<"coleta" | "entrega">("entrega");
  const [titulo, setTitulo] = useState("");
  const [cliente, setCliente] = useState("");
  const [descricao, setDescricao] = useState("");
  const [endereco, setEndereco] = useState("");
  const [responsavelLocal, setResponsavelLocal] = useState("");
  const [dataLimite, setDataLimite] = useState("");
  const [tipoVeiculo, setTipoVeiculo] = useState<"moto" | "carro">("moto");
  const [rotaNumero, setRotaNumero] = useState<string>("none");
  const [entregadorId, setEntregadorId] = useState<string>("none");
  const [ordemParada, setOrdemParada] = useState("");
  const [solicitante, setSolicitante] = useState("");
  const [observacoes, setObservacoes] = useState("");
  const [urgente, setUrgente] = useState(false);

  const activeDriversWithLogin = useMemo(
    () =>
      entregadores
        .filter((d) => d.ativo && d.user_id)
        .sort((a, b) => a.nome_completo.localeCompare(b.nome_completo)),
    [entregadores]
  );

  const driversWithoutLogin = useMemo(
    () =>
      entregadores
        .filter((d) => d.ativo && !d.user_id)
        .map((d) => `${d.nome_completo}${d.sobrenome ? ` ${d.sobrenome}` : ""}`.trim())
        .sort((a, b) => a.localeCompare(b)),
    [entregadores]
  );

  useEffect(() => {
    if (!open || !order) return;

    const isColeta = Boolean(order.tipo_entrega?.includes("coleta"));
    setTipo(isColeta ? "coleta" : "entrega");
    setTitulo(order.titulo || "");
    setCliente(order.cliente || "");
    setDescricao(order.descricao || "");
    setEndereco(order.entrega_endereco || order.endereco_entrega || "");
    setResponsavelLocal(order.entrega_para || order.destinatario || order.entrega_ac || "");
    setDataLimite(toDatetimeLocalValue(order.entrega_data_limite));
    setTipoVeiculo(order.tipo_veiculo_entrega === "carro" ? "carro" : "moto");
    setRotaNumero(order.rota_numero || "none");
    setEntregadorId(order.entregador_id || "none");
    setOrdemParada(order.ordem_parada != null ? String(order.ordem_parada) : "");
    setSolicitante(order.vendedor || "");
    setObservacoes(isManual ? order.observacao || "" : order.obs_entrega || "");
    setUrgente(Boolean(order.urgente));
  }, [open, order, isManual]);

  if (!order) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isManual) {
      if (!cliente.trim()) {
        toast.error("Informe o Local, Cliente ou Fornecedor.");
        return;
      }
      if (!descricao.trim()) {
        toast.error("Descreva o que deve ser coletado ou entregue.");
        return;
      }
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const hasDriver = entregadorId && entregadorId !== "none";
      const nextRota = rotaNumero === "none" ? null : (rotaNumero as RotaId);
      const nextDataLimite = dataLimite ? new Date(dataLimite).toISOString() : null;
      const nextParada = hasDriver && ordemParada.trim() ? Number(ordemParada) : null;

      // Campos logísticos comuns (se for parada agrupada, propaga para todas as O.S. do grupo)
      const sharedPayload: Record<string, any> = {
        entrega_endereco: endereco.trim() || null,
        endereco_entrega: endereco.trim() || null,
        entrega_para: responsavelLocal.trim() || null,
        destinatario: responsavelLocal.trim() || null,
        entrega_data_limite: nextDataLimite,
        tipo_veiculo_entrega: tipoVeiculo,
        entregador_id: hasDriver ? entregadorId : null,
        ordem_parada: nextParada,
        atualizado_por: user?.id || null,
        updated_at: now,
      };

      if (!isRouteLocked) {
        sharedPayload.rota_numero = nextRota;
      }

      // Ajusta status_entrega apenas entre 'pendente' e 'atribuido' (sem regredir entregas em rota/no local/entregue)
      const currentStatus = order.status_entrega || "pendente";
      if (hasDriver && currentStatus === "pendente") {
        sharedPayload.status_entrega = "atribuido";
      } else if (!hasDriver && currentStatus === "atribuido") {
        sharedPayload.status_entrega = "pendente";
      }

      const targetIds = isMerged ? groupOrderIds : [order.id];

      if (isManual) {
        const isColeta = tipo === "coleta";
        const manualPayload: Record<string, any> = {
          ...sharedPayload,
          titulo: titulo.trim() || order.titulo,
          cliente: cliente.trim(),
          descricao: descricao.trim(),
          observacao: observacoes.trim() || null,
          vendedor: solicitante.trim() || null,
          urgente,
          tipo_entrega: [isColeta ? "coleta" : "entrega", "demanda_manual"],
          tipo_trabalho: isColeta ? "Coleta / Buscar" : "Entrega Direta",
        };

        const { error } = await (supabase.from("orders") as any)
          .update(manualPayload)
          .eq("id", order.id);

        if (error) throw error;

        if (isMerged) {
          const siblingIds = groupOrderIds.filter((id) => id !== order.id);
          if (siblingIds.length > 0) {
            const { error: sibErr } = await (supabase.from("orders") as any)
              .update(sharedPayload)
              .in("id", siblingIds);
            if (sibErr) throw sibErr;
          }
        }
      } else {
        const normalPayload: Record<string, any> = {
          ...sharedPayload,
          obs_entrega: observacoes.trim() || null,
          urgente,
        };

        const { error } = await (supabase.from("orders") as any)
          .update(normalPayload)
          .in("id", targetIds);

        if (error) throw error;
      }

      toast.success(
        isMerged
          ? `Entrega agrupada (${targetIds.length} O.S.) atualizada com sucesso!`
          : `Entrega #${titulo.trim() || order.titulo} atualizada com sucesso!`
      );

      onOpenChange(false);
      onSuccess?.();
    } catch (err: any) {
      console.error("[EditDeliveryModal] Erro ao salvar entrega:", err);
      toast.error(err?.message || "Erro ao salvar alterações da entrega.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!saving) onOpenChange(v);
      }}
    >
      <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-lg bg-primary/10 text-primary">
              <Pencil className="h-5 w-5" />
            </div>
            <div>
              <DialogTitle className="text-base font-bold text-foreground">
                Editar Entrega — {order.titulo}
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                {isMerged
                  ? `As alterações logísticas serão aplicadas nas ${groupOrderIds.length} O.S. desta parada agrupada.`
                  : isManual
                  ? "Edite os dados completos desta demanda manual de coleta ou entrega."
                  : "Edite endereço, data/hora, veículo, rota, entregador, urgência e observações desta entrega."}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-1">
          {/* TIPO (apenas para demandas manuais) */}
          {isManual && (
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-foreground">Tipo de Demanda *</Label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setTipo("coleta")}
                  className={cn(
                    "flex items-center justify-center gap-2 py-2 px-3 rounded-lg border text-center transition-all cursor-pointer font-bold text-sm",
                    tipo === "coleta"
                      ? "border-amber-500 bg-amber-500/10 text-amber-300 ring-1 ring-amber-500/50"
                      : "border-border/60 bg-card/60 text-muted-foreground hover:bg-muted/40 hover:text-foreground"
                  )}
                >
                  <PackagePlus className="h-4 w-4 text-amber-400" />
                  <span className="text-amber-400">Coleta</span>
                </button>

                <button
                  type="button"
                  onClick={() => setTipo("entrega")}
                  className={cn(
                    "flex items-center justify-center gap-2 py-2 px-3 rounded-lg border text-center transition-all cursor-pointer font-bold text-sm",
                    tipo === "entrega"
                      ? "border-blue-500 bg-blue-500/10 text-blue-300 ring-1 ring-blue-500/50"
                      : "border-border/60 bg-card/60 text-muted-foreground hover:bg-muted/40 hover:text-foreground"
                  )}
                >
                  <Truck className="h-4 w-4 text-blue-400" />
                  <span className="text-blue-400">Entrega</span>
                </button>
              </div>
            </div>
          )}

          {/* IDENTIFICAÇÃO E CLIENTE */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5 sm:col-span-1">
              <Label htmlFor="edit-demand-titulo" className="text-xs font-semibold">
                Nº O.S. ou Código
              </Label>
              <Input
                id="edit-demand-titulo"
                value={titulo}
                onChange={(e) => setTitulo(e.target.value)}
                disabled={!isManual}
                className="h-8 text-xs font-medium font-mono"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="edit-demand-cliente" className="text-xs font-semibold">
                {isManual && tipo === "coleta" ? "Local de Coleta (Fornecedor / Local) *" : "Cliente / Destino"}
              </Label>
              <div className="relative">
                <Building2 className="absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="edit-demand-cliente"
                  value={cliente}
                  onChange={(e) => setCliente(e.target.value)}
                  disabled={!isManual}
                  required={isManual}
                  className="h-8 pl-8 text-xs font-medium"
                />
              </div>
            </div>
          </div>

          {/* DESCRIÇÃO */}
          <div className="space-y-1.5">
            <Label htmlFor="edit-demand-descricao" className="text-xs font-semibold">
              {isManual && tipo === "coleta" ? "O que deve ser coletado? *" : "Descrição"}
            </Label>
            <div className="relative">
              <FileText className="absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" />
              <Input
                id="edit-demand-descricao"
                value={descricao}
                onChange={(e) => setDescricao(e.target.value)}
                disabled={!isManual}
                required={isManual}
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>

          {/* ENDEREÇO COMPLETO */}
          <div className="space-y-1.5">
            <Label htmlFor="edit-demand-endereco" className="text-xs font-semibold">
              Endereço Completo
            </Label>
            <div className="relative">
              <MapPin className="absolute left-2.5 top-2 h-4 w-4 text-primary" />
              <Input
                id="edit-demand-endereco"
                value={endereco}
                onChange={(e) => setEndereco(e.target.value)}
                placeholder="Rua, número, bairro, cidade..."
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>

          {/* RESPONSÁVEL E DATA/HORA */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="edit-demand-responsavel" className="text-xs font-semibold">
                Aos Cuidados de / Contato no Local
              </Label>
              <div className="relative">
                <User className="absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="edit-demand-responsavel"
                  value={responsavelLocal}
                  onChange={(e) => setResponsavelLocal(e.target.value)}
                  className="h-8 pl-8 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-demand-data" className="text-xs font-semibold">
                Data e Horário Limite / Previsto
              </Label>
              <Input
                id="edit-demand-data"
                type="datetime-local"
                value={dataLimite}
                onChange={(e) => setDataLimite(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
          </div>

          {/* VEÍCULO E ROTA */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-muted/20 p-2.5 rounded-lg border border-border/50">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Tipo de Veículo</Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTipoVeiculo("moto")}
                  className={cn(
                    "flex items-center justify-center gap-1.5 h-8 rounded-md border text-xs font-semibold transition-colors cursor-pointer",
                    tipoVeiculo === "moto"
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Bike className="h-3.5 w-3.5" />
                  Moto
                </button>
                <button
                  type="button"
                  onClick={() => setTipoVeiculo("carro")}
                  className={cn(
                    "flex items-center justify-center gap-1.5 h-8 rounded-md border text-xs font-semibold transition-colors cursor-pointer",
                    tipoVeiculo === "carro"
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Car className="h-3.5 w-3.5" />
                  Carro
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold flex items-center gap-1.5">
                <Route className="h-3.5 w-3.5 text-primary" />
                Rota
                {isRouteLocked && (
                  <span className="text-[10px] text-amber-500 font-normal inline-flex items-center gap-0.5">
                    <Lock className="h-2.5 w-2.5" /> bloqueada pós-chegada
                  </span>
                )}
              </Label>
              <Select
                value={rotaNumero}
                onValueChange={setRotaNumero}
                disabled={isRouteLocked}
              >
                <SelectTrigger className="h-8 text-xs bg-background">
                  <SelectValue placeholder="Selecione uma rota..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Sem rota</SelectItem>
                  {ROTAS_DISPONIVEIS.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.isRetira ? "🏬 " : "🚚 "}
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* ENTREGADOR E ORDEM DA PARADA */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-muted/20 p-2.5 rounded-lg border border-border/50">
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs font-semibold flex items-center gap-1.5">
                <Bike className="h-3.5 w-3.5 text-primary" />
                Entregador (Motoboy)
              </Label>
              <Select value={entregadorId} onValueChange={setEntregadorId}>
                <SelectTrigger className="h-8 text-xs bg-background">
                  <SelectValue placeholder="Selecione um entregador..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">
                    <span className="text-muted-foreground">Nenhum (Deixar pendente)</span>
                  </SelectItem>
                  {activeDriversWithLogin.map((d) => {
                    const vehSummary = formatDriverVehiclesBadgesText(d);
                    return (
                      <SelectItem key={d.id} value={d.user_id!}>
                        {d.nome_completo}{d.sobrenome ? ` ${d.sobrenome}` : ""}
                        {vehSummary ? ` (${vehSummary})` : ""}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
              {driversWithoutLogin.length > 0 && (
                <p className="text-[10px] text-amber-500">
                  Sem login vinculado: {driversWithoutLogin.join(", ")} (vincule login em Cadastro de Entregadores).
                </p>
              )}
            </div>

            <div className="space-y-1.5 sm:col-span-1">
              <Label htmlFor="edit-demand-parada" className="text-xs font-semibold">
                Ordem da Parada
              </Label>
              <Input
                id="edit-demand-parada"
                type="number"
                min="1"
                value={ordemParada}
                onChange={(e) => setOrdemParada(e.target.value)}
                disabled={entregadorId === "none"}
                className="h-8 text-xs"
              />
            </div>
          </div>

          {/* SOLICITANTE E URGÊNCIA */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <div className="space-y-1.5">
              <Label htmlFor="edit-demand-solicitante" className="text-xs font-semibold">
                Solicitante / Vendedor
              </Label>
              <Input
                id="edit-demand-solicitante"
                value={solicitante}
                onChange={(e) => setSolicitante(e.target.value)}
                disabled={!isManual}
                className="h-8 text-xs"
              />
            </div>

            <div className="pt-4">
              <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-red-500/30 bg-red-500/10 cursor-pointer hover:bg-red-500/20 transition-colors">
                <Checkbox
                  checked={urgente}
                  onCheckedChange={(v) => setUrgente(Boolean(v))}
                />
                <div className="flex items-center gap-1.5 text-xs font-bold text-red-400">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>Marcar como URGENTE</span>
                </div>
              </label>
            </div>
          </div>

          {/* OBSERVAÇÕES */}
          <div className="space-y-1.5">
            <Label htmlFor="edit-demand-observacoes" className="text-xs font-semibold">
              {isManual ? "Observações / Instruções Especiais" : "Observações de Entrega"}
            </Label>
            <Textarea
              id="edit-demand-observacoes"
              rows={2}
              value={observacoes}
              onChange={(e) => setObservacoes(e.target.value)}
              className="text-xs resize-none"
            />
          </div>

          <DialogFooter className="gap-2 pt-2 border-t border-border/50">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={saving}
              className="gap-1.5 font-semibold"
            >
              {saving ? "Salvando..." : "Salvar Alterações"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
