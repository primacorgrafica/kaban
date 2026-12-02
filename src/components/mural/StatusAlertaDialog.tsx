import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ParsedStatusAlerta,
  STATUS_SETORES,
  StatusAlertaNivel,
  StatusPrazoTipo,
  StatusSetorKey,
  buildStatusAlertaMessage,
  buildStatusAlertaTitle,
} from "@/types/mural";
import { AlertTriangle, Clock, Calendar, Hand } from "lucide-react";

interface StatusAlertaDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeStatusBySector: Partial<Record<StatusSetorKey, ParsedStatusAlerta>>;
  statusToEdit?: ParsedStatusAlerta | null;
  onSubmit: (params: {
    setor: StatusSetorKey;
    nivel: StatusAlertaNivel;
    motivo: string;
    expiresAt: string | null;
  }) => Promise<{ success: boolean }>;
  onUpdate?: (
    id: string,
    updates: { titulo: string; mensagem: string; tipo: "urgente" | "importante" }
  ) => Promise<{ success: boolean }>;
}

export function StatusAlertaDialog({
  open,
  onOpenChange,
  activeStatusBySector,
  statusToEdit,
  onSubmit,
  onUpdate,
}: StatusAlertaDialogProps) {
  const [setor, setSetor] = useState<StatusSetorKey>("producao");
  const [nivel, setNivel] = useState<StatusAlertaNivel>("amarelo");
  const [motivo, setMotivo] = useState("");
  const [prazoTipo, setPrazoTipo] = useState<StatusPrazoTipo>("horas");
  const [prazoValor, setPrazoValor] = useState("4");
  const [saving, setSaving] = useState(false);
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);

  useEffect(() => {
    if (open && statusToEdit) {
      setSetor(statusToEdit.setor);
      setNivel(statusToEdit.nivel);
      setMotivo(statusToEdit.motivo);
      setPrazoTipo(statusToEdit.expiresAt ? "horas" : "manual");
      setPrazoValor("4");
    } else if (open && !statusToEdit) {
      setMotivo("");
      setPrazoTipo("horas");
      setPrazoValor("4");
    }
  }, [open, statusToEdit]);

  const computeExpiresAt = (): string | null => {
    if (prazoTipo === "manual") return null;
    const num = Math.max(1, Number(prazoValor) || 1);
    const now = new Date();
    if (prazoTipo === "horas") {
      now.setTime(now.getTime() + num * 60 * 60 * 1000);
    } else if (prazoTipo === "dias") {
      now.setDate(now.getDate() + num);
    }
    return now.toISOString();
  };

  const executeSubmit = async () => {
    setSaving(true);
    try {
      const expiresAt = computeExpiresAt();
      if (statusToEdit && onUpdate) {
        const res = await onUpdate(statusToEdit.alerta.id, {
          titulo: buildStatusAlertaTitle(setor, nivel, expiresAt),
          mensagem: buildStatusAlertaMessage(setor, motivo.trim()),
          tipo: nivel === "vermelho" ? "urgente" : "importante",
        });
        if (res.success) {
          onOpenChange(false);
        }
        return;
      }

      const res = await onSubmit({
        setor,
        nivel,
        motivo: motivo.trim(),
        expiresAt,
      });
      if (res.success) {
        setMotivo("");
        setPrazoTipo("horas");
        setPrazoValor("4");
        onOpenChange(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!motivo.trim()) return;

    const existing = activeStatusBySector[setor];
    if (existing && (!statusToEdit || existing.alerta.id !== statusToEdit.alerta.id)) {
      setConfirmReplaceOpen(true);
      return;
    }

    await executeSubmit();
  };

  const existingForSector = activeStatusBySector[setor];
  const setorLabel = STATUS_SETORES.find((s) => s.key === setor)?.label || setor;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[500px] bg-card border-border">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              {statusToEdit ? "Editar Alerta de Status" : "Alerta de Status"}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Sinalize visualmente restrições ou situações críticas nos indicadores do Painel.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleFormSubmit} className="space-y-4 py-1">
            {/* CAMPO 1 — SETOR */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">1. Setor</Label>
              <Select value={setor} onValueChange={(v) => setSetor(v as StatusSetorKey)}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STATUS_SETORES.map((s) => (
                    <SelectItem key={s.key} value={s.key} className="text-xs font-medium">
                      {s.label}
                      {activeStatusBySector[s.key] ? " (Alerta ativo)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* CAMPO 2 — CLASSIFICAÇÃO DO ALERTA */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">2. Classificação do Alerta</Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNivel("amarelo")}
                  className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                    nivel === "amarelo"
                      ? "bg-amber-500/20 border-amber-400 text-amber-300 ring-1 ring-amber-400/50"
                      : "bg-muted/40 border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
                  AMARELO — RESTRIÇÃO
                </button>
                <button
                  type="button"
                  onClick={() => setNivel("vermelho")}
                  className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                    nivel === "vermelho"
                      ? "bg-red-500/20 border-red-500 text-red-300 ring-1 ring-red-500/50"
                      : "bg-muted/40 border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-red-500 shrink-0" />
                  VERMELHO — CRÍTICO
                </button>
              </div>
            </div>

            {/* CAMPO 3 — MOTIVO DO ALERTA */}
            <div className="space-y-1.5">
              <Label htmlFor="status-motivo" className="text-xs font-semibold">
                3. Motivo do Alerta
              </Label>
              <Input
                id="status-motivo"
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Ex: Falta Pessoal, Manutenção, Equipamento em manutenção..."
                className="h-9 text-xs"
                required
              />
              <p className="text-[11px] text-muted-foreground">
                Será exibido no painel como:{" "}
                <span className="font-semibold text-foreground">
                  {setorLabel} — {motivo.trim() || "Motivo digitado"}
                </span>
              </p>
            </div>

            {/* CAMPO 4 — PRAZO DO ALERTA */}
            <div className="space-y-2">
              <Label className="text-xs font-semibold">4. Prazo do Alerta</Label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setPrazoTipo("horas")}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-semibold transition-all cursor-pointer ${
                    prazoTipo === "horas"
                      ? "bg-primary/15 border-primary text-primary"
                      : "bg-muted/40 border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  Por Horário
                </button>
                <button
                  type="button"
                  onClick={() => setPrazoTipo("dias")}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-semibold transition-all cursor-pointer ${
                    prazoTipo === "dias"
                      ? "bg-primary/15 border-primary text-primary"
                      : "bg-muted/40 border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <Calendar className="h-3.5 w-3.5" />
                  Por Dia
                </button>
                <button
                  type="button"
                  onClick={() => setPrazoTipo("manual")}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-semibold transition-all cursor-pointer ${
                    prazoTipo === "manual"
                      ? "bg-primary/15 border-primary text-primary"
                      : "bg-muted/40 border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <Hand className="h-3.5 w-3.5" />
                  Manual
                </button>
              </div>

              {prazoTipo !== "manual" && (
                <div className="flex items-center gap-2 pt-1">
                  <Input
                    type="number"
                    min={1}
                    max={prazoTipo === "horas" ? 72 : 30}
                    value={prazoValor}
                    onChange={(e) => setPrazoValor(e.target.value)}
                    className="h-8 w-24 text-xs"
                  />
                  <span className="text-xs text-muted-foreground">
                    {prazoTipo === "horas" ? "hora(s) de duração" : "dia(s) de duração"}
                  </span>
                </div>
              )}
              {prazoTipo === "manual" && (
                <p className="text-[11px] text-muted-foreground">
                  O alerta permanecerá ativo até ser encerrado manualmente por um coordenador ou administrador.
                </p>
              )}
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
                disabled={saving}
              >
                Cancelar
              </Button>
              <Button type="submit" size="sm" disabled={saving || !motivo.trim()}>
                {saving
                  ? "Salvando..."
                  : statusToEdit
                  ? "Salvar Alterações"
                  : "Publicar Alerta de Status"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmReplaceOpen} onOpenChange={setConfirmReplaceOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Substituir alerta ativo de {setorLabel}?</AlertDialogTitle>
            <AlertDialogDescription>
              Já existe um alerta de status ativo para <strong>{setorLabel}</strong> (
              <em>{existingForSector?.motivo}</em>). Ao confirmar, o alerta anterior será encerrado e
              substituído pelo novo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmReplaceOpen(false);
                void executeSubmit();
              }}
            >
              Confirmar Substituição
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
