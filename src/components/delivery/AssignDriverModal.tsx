import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { getEntregadoresList, assignDriverToOrder, updateDeliveryVehicleType } from "@/lib/deliveryService";
import {
  formatDriverVehiclesBadgesText,
  parseDriverVehicles,
  formatSingleVehicleLabel,
  getVehicleOptionKey,
  getPrimaryDbCategoria,
  type Entregador,
  type DeliveryStatus,
} from "@/types/delivery";
import type { Order } from "@/types/order";
import { Bike, UserX, AlertCircle } from "lucide-react";
import { DeliveryCompletedDetailsModal } from "./DeliveryCompletedDetailsModal";

interface AssignDriverModalProps {
  order: Order | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
}

export function AssignDriverModal({ order, open, onOpenChange, onSuccess }: AssignDriverModalProps) {
  const [entregadores, setEntregadores] = useState<Entregador[]>([]);
  const [driversWithoutLogin, setDriversWithoutLogin] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [selectedDriverId, setSelectedDriverId] = useState<string>("none");
  const [selectedVehicleKey, setSelectedVehicleKey] = useState<string>("");
  const [ordemParada, setOrdemParada] = useState<string>("");

  const selectedDriverObj = entregadores.find(
    (d) => d.user_id === selectedDriverId || d.id === selectedDriverId
  );
  const selectedDriverVehicles = selectedDriverObj ? parseDriverVehicles(selectedDriverObj) : [];

  useEffect(() => {
    if (!open) return;

    // Sincroniza estado inicial com a ordem
    setSelectedDriverId(order?.entregador_id || "none");
    setSelectedVehicleKey("");
    setOrdemParada(order?.ordem_parada ? String(order.ordem_parada) : "");

    const loadDrivers = async () => {
      setLoading(true);
      const res = await getEntregadoresList();
      if (res.data) {
        // Entregadores inativos somem das listas de seleção (histórico preserva o nome)
        const activeOnly = res.data
          .filter((d) => d.ativo && d.user_id)
          .sort((a, b) => a.nome_completo.localeCompare(b.nome_completo));
        const noLogin = res.data
          .filter((d) => d.ativo && !d.user_id)
          .map((d) => `${d.nome_completo}${d.sobrenome ? ` ${d.sobrenome}` : ""}`.trim())
          .sort((a, b) => a.localeCompare(b));
        setEntregadores(activeOnly);
        setDriversWithoutLogin(noLogin);
      }
      setLoading(false);
    };

    void loadDrivers();
  }, [open, order]);

  // Pré-seleciona automaticamente o veículo compatível (ou o primeiro) ao trocar de entregador
  useEffect(() => {
    if (selectedDriverId === "none" || selectedDriverVehicles.length === 0) {
      setSelectedVehicleKey("");
      return;
    }
    const stillValid = selectedDriverVehicles.some(
      (v, idx) => getVehicleOptionKey(v, idx) === selectedVehicleKey
    );
    if (!stillValid) {
      const preferredIdx = order?.tipo_veiculo_entrega
        ? selectedDriverVehicles.findIndex(
            (v) => getPrimaryDbCategoria([v]) === order.tipo_veiculo_entrega
          )
        : 0;
      const idx = preferredIdx >= 0 ? preferredIdx : 0;
      setSelectedVehicleKey(getVehicleOptionKey(selectedDriverVehicles[idx], idx));
    }
  }, [selectedDriverId, selectedDriverVehicles, selectedVehicleKey, order?.tipo_veiculo_entrega]);

  if (!order) return null;

  const currentStatus = (order.status_entrega || "pendente") as DeliveryStatus;
  const isInTransit = currentStatus === "em_rota" || currentStatus === "no_local";
  const isDelivered = currentStatus === "entregue";

  // Se já estiver entregue, exibe o card completo de detalhes da entrega com botão do SharePoint
  if (isDelivered) {
    return (
      <DeliveryCompletedDetailsModal
        order={order}
        open={open}
        onOpenChange={onOpenChange}
        onReopenDelivery={() => {
          onSuccess?.();
        }}
      />
    );
  }

  const handleSave = async () => {
    if (isDelivered) {
      toast.error("Não é possível alterar uma ordem já entregue.");
      return;
    }

    const newDriverId = selectedDriverId === "none" ? null : selectedDriverId;
    const paradaNum = ordemParada.trim() ? parseInt(ordemParada.trim(), 10) : null;

    if (newDriverId === null && isInTransit) {
      toast.error(
        `Não é possível desatribuir uma entrega que já está em trânsito (${currentStatus}). Registre a ocorrência de insucesso ou reatribua a outro motoboy ativo.`
      );
      return;
    }

    setSubmitting(true);
    const res = await assignDriverToOrder(order.id, newDriverId, paradaNum);

    if (res.success && newDriverId && selectedDriverVehicles.length > 0) {
      const chosenIdx = selectedDriverVehicles.findIndex(
        (v, idx) => getVehicleOptionKey(v, idx) === selectedVehicleKey
      );
      const chosenVehicle = selectedDriverVehicles[chosenIdx >= 0 ? chosenIdx : 0];
      if (chosenVehicle) {
        const dbCat = getPrimaryDbCategoria([chosenVehicle]);
        await updateDeliveryVehicleType(order.id, dbCat);
      }
    }

    setSubmitting(false);

    if (res.success) {
      toast.success(
        newDriverId
          ? "Entregador atribuído com sucesso à O.S.!"
          : "Entrega desatribuída e retornada à fila pendente."
      );
      onOpenChange(false);
      onSuccess?.();
    } else {
      toast.error(res.error || "Erro ao atualizar atribuição da O.S.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md bg-card border-border">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-foreground font-semibold">
            <Bike className="h-5 w-5 text-primary" />
            Atribuir Entregador — {order.titulo}
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4 py-2">
          {/* Informações da O.S. */}
          <div className="bg-muted/40 p-3 rounded-md text-xs flex flex-col gap-1 border border-border">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Cliente:</span>
              <span className="font-medium text-foreground">{order.cliente}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Status Atual:</span>
              <span className="font-semibold uppercase tracking-wider text-primary">
                {order.status_entrega || "pendente"}
              </span>
            </div>
            {order.entrega_endereco && (
              <div className="text-muted-foreground mt-1 pt-1 border-t border-border/50">
                <span className="font-medium text-foreground">Destino: </span>
                {order.entrega_endereco}
              </div>
            )}
          </div>

          {isInTransit && (
            <div className="flex items-start gap-2 bg-amber-950/40 border border-amber-800 p-2.5 rounded-md text-xs text-amber-200">
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
              <span>
                Esta mercadoria já está em trânsito com o motoboy. A desatribuição sem destino está bloqueada por segurança de custódia.
              </span>
            </div>
          )}

          {/* Seleção do Entregador */}
          <div className="space-y-1.5">
            <Label htmlFor="entregador-select" className="text-xs font-medium">
              Selecione o Motoboy / Entregador
            </Label>
            <Select
              value={selectedDriverId}
              onValueChange={setSelectedDriverId}
              disabled={loading || isDelivered}
            >
              <SelectTrigger id="entregador-select" className="bg-background">
                <SelectValue placeholder="Selecione um entregador..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none" className="text-muted-foreground">
                  (Nenhum / Desatribuído)
                </SelectItem>
                {entregadores.map((d) => {
                  const vehSummary = formatDriverVehiclesBadgesText(d);
                  return (
                    <SelectItem
                      key={d.id}
                      value={d.user_id || d.id}
                    >
                      {d.nome_completo}{d.sobrenome ? ` ${d.sobrenome}` : ""}{vehSummary ? ` (${vehSummary})` : ""}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
            {entregadores.length === 0 && !loading && (
              <p className="text-[11px] text-muted-foreground">
                Nenhum entregador com login vinculado. Acesse Cadastro de Entregadores para vincular ou criar login.
              </p>
            )}
            {driversWithoutLogin.length > 0 && !loading && (
              <p className="text-[11px] text-amber-500">
                Sem login vinculado (não aparecem na lista): {driversWithoutLogin.join(", ")}. Crie ou vincule um login em Cadastro de Entregadores para atribuir O.S. diretamente.
              </p>
            )}
          </div>

          {/* Seleção do Veículo do Entregador */}
          {selectedDriverId !== "none" && selectedDriverVehicles.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="veiculo-select" className="text-xs font-medium">
                Veículo que será utilizado
              </Label>
              <Select
                value={selectedVehicleKey}
                onValueChange={setSelectedVehicleKey}
                disabled={submitting || isDelivered}
              >
                <SelectTrigger id="veiculo-select" className="bg-background">
                  <SelectValue placeholder="Selecione o veículo..." />
                </SelectTrigger>
                <SelectContent>
                  {selectedDriverVehicles.map((v, idx) => {
                    const key = getVehicleOptionKey(v, idx);
                    return (
                      <SelectItem key={key} value={key}>
                        {formatSingleVehicleLabel(v)}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Ordem da parada */}
          <div className="space-y-1.5">
            <Label htmlFor="ordem-parada" className="text-xs font-medium">
              Ordem da Parada na Rota (Opcional)
            </Label>
            <Input
              id="ordem-parada"
              type="number"
              min={1}
              max={99}
              placeholder="Ex: 1 para primeira entrega, 2 para segunda..."
              value={ordemParada}
              onChange={(e) => setOrdemParada(e.target.value)}
              disabled={isDelivered}
              className="bg-background"
            />
          </div>
        </div>

        <DialogFooter className="flex items-center justify-between sm:justify-between gap-2 border-t border-border pt-3">
          {order.entregador_id && !isInTransit && !isDelivered ? (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => {
                setSelectedDriverId("none");
                setOrdemParada("");
              }}
              disabled={submitting}
              className="gap-1.5 text-xs"
            >
              <UserX className="h-3.5 w-3.5" />
              Remover Atribuição
            </Button>
          ) : <div />}

          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleSave}
              disabled={submitting || isDelivered}
            >
              {submitting ? "Gravando..." : "Salvar Atribuição"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
