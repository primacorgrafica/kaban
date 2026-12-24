import {
  getOrderRevision,
  isReturnToPreparation,
  setObservationRevision,
  requiresNewDeadlineForProof,
  toLocalDatetimeInputValue,
} from "@/lib/orderRevision";
import { Order, OrderStatus, STATUS_ORDER, STATUS_CONFIG } from "@/types/order";
import { Department } from "@/types/production";
import { KanbanColumn } from "./KanbanColumn";
import { DragDropContext, DropResult } from "@hello-pangea/dnd";
import { useRef, useCallback, useState, useEffect } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { performDndAutoScroll } from "@/lib/dndAutoScroll";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Truck, AlertTriangle, RotateCcw, ShieldAlert, Check, Clock } from "lucide-react";
import {
  isSpecialSupplySent,
  isSpecialSupplyActive,
  toggleSpecialSupplySent,
  getSpecialSupplyDetails,
  SPECIAL_SUPPLIES,
  hasSpecialSuppliesForCompras,
  type SpecialSupplyId,
} from "@/lib/processos";
import { toast } from "sonner";

interface Permissions {
  canEditCard: boolean;
  canAdvanceCards: boolean;
  canPauseCards: boolean;
  canArchive: boolean;
  canDelete: boolean;
  canSendToProduction: boolean;
  canReorderEntry: boolean;
  isViewOnly: boolean;
}

interface KanbanBoardProps {
  orders: Order[];
  onUpdate: (id: string, data: Partial<Order>) => void;
  onMove: (id: string, status: OrderStatus, newIndex?: number, newRevisao?: number, newPrazo?: string | null) => void;
  onArchive: (id: string) => void;
  onDelete: (id: string) => void;
  onDuplicate?: (order: Order) => void;
  onSendToProduction?: (id: string, department: Department, machine?: string) => void;
  onSendToMultipleProduction?: (id: string, departments: { department: Department; machine?: string }[]) => void;
  onSendToExpedicao?: (id: string) => void;
  onSendToCompras?: (id: string, processos?: string[]) => void;
  getProfileName: (userId: string | null) => string | null;
  permissions: Permissions;
  departmentContext?: string;
  slowAlertIds?: Set<string>;
}

export function KanbanBoard({ orders, onUpdate, onMove, onArchive, onDelete, onDuplicate, onSendToProduction, onSendToMultipleProduction, onSendToExpedicao, onSendToCompras, getProfileName, permissions, departmentContext, slowAlertIds }: KanbanBoardProps) {
  const ordersByStatus = STATUS_ORDER.reduce((acc, status) => {
    acc[status] = [];
    return acc;
  }, {} as Record<OrderStatus, Order[]>);

  const DEPRECATED_SECTORS = ["ctp", "offset", "digital", "acabamento", "terceiros", "embalagens", "desenvolvimento"];
  orders.forEach((o) => {
    let s = o.status;
    // Só usa o fallback de setor_status se o status principal não estiver definido
    if (!s && o.setor && DEPRECATED_SECTORS.includes(o.setor) && (o as any).setor_status) {
      const ss = (o as any).setor_status;
      if (ss === "entrada") s = "fila_de_entrada";
      else if (ss === "preparacao" || ss === "desenvolvendo" || ss === "em_producao" || ss === "processando") s = "preparando_arquivo";
      else if (ss === "aguardando_novo_arquivo" || ss === "paralisado" || ss === "pausado") s = "aguardando_novo_arquivo";
      else if (ss === "aguardando_prova") s = "aguardando_prova";
      else if (ss === "aguardando_aprovacao") s = "aguardando_aprovacao";
      else if (ss === "saida" || ss === "concluido") s = "arquivo_liberado";
    }
    if (s === "paralisado") {
      s = "aguardando_novo_arquivo";
    } else if (s === "operador_2" || s === "operador_3") {
      s = "preparando_arquivo";
    }
    if (ordersByStatus[s]) {
      ordersByStatus[s].push(o);
    } else if (ordersByStatus["fila_de_entrada"]) {
      ordersByStatus["fila_de_entrada"].push(o);
    }
  });

  STATUS_ORDER.forEach((status) => {
    ordersByStatus[status].sort((a, b) => {
      const posA = typeof a.posicao === "number" ? a.posicao : 9999;
      const posB = typeof b.posicao === "number" ? b.posicao : 9999;
      if (posA !== posB) return posA - posB;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });
  });

  const containerRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);
  const [isDndActive, setIsDndActive] = useState(false);
  const mouseXRef = useRef(0);
  const mouseYRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  const updateScrollIndicators = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 10);
    setCanScrollRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 10);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    updateScrollIndicators();
    el.addEventListener("scroll", updateScrollIndicators, { passive: true });
    window.addEventListener("resize", updateScrollIndicators);
    return () => {
      el.removeEventListener("scroll", updateScrollIndicators);
      window.removeEventListener("resize", updateScrollIndicators);
    };
  }, [updateScrollIndicators]);

  // Track mouse position globally during drag
  useEffect(() => {
    if (!isDndActive) return;

    const handler = (e: MouseEvent) => {
      mouseXRef.current = e.clientX;
      mouseYRef.current = e.clientY;
    };
    const touchHandler = (e: TouchEvent) => {
      if (e.touches[0]) {
        mouseXRef.current = e.touches[0].clientX;
        mouseYRef.current = e.touches[0].clientY;
      }
    };
    document.addEventListener("mousemove", handler, { capture: true, passive: true });
    document.addEventListener("pointermove", handler as EventListener, { capture: true, passive: true });
    document.addEventListener("touchmove", touchHandler, { capture: true, passive: true });
    return () => {
      document.removeEventListener("mousemove", handler, { capture: true } as EventListenerOptions);
      document.removeEventListener("pointermove", handler as EventListener, { capture: true } as EventListenerOptions);
      document.removeEventListener("touchmove", touchHandler, { capture: true } as EventListenerOptions);
    };
  }, [isDndActive]);

  // RAF-based auto-scroll during drag — uses small increments to let the library
  // recalculate droppable positions on each native scroll event
  useEffect(() => {
    if (!isDndActive) {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    const tick = () => {
      performDndAutoScroll(containerRef.current, mouseXRef.current, mouseYRef.current);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isDndActive]);

  const handleDragStart = useCallback(() => {
    setIsDndActive(true);
  }, []);

  const [pendingMove, setPendingMove] = useState<{
    id: string;
    orderTitle: string;
    fromStatus: OrderStatus;
    toStatus: OrderStatus;
    newIndex: number;
  } | null>(null);
  const [sendToExpedicao, setSendToExpedicao] = useState(false);
  const [motivoParada, setMotivoParada] = useState("");
  const [applyRevision, setApplyRevision] = useState(true);
  const [agreedSaidaSupplies, setAgreedSaidaSupplies] = useState(false);
  const [markedSuppliesSent, setMarkedSuppliesSent] = useState<Record<string, boolean>>({});
  const [revNewPrazo, setRevNewPrazo] = useState("");
  const [revNoDeadline, setRevNoDeadline] = useState(false);

  const handleToggleMarkSupply = (supplyId: string, checked: boolean) => {
    setMarkedSuppliesSent((prev) => ({ ...prev, [supplyId]: checked }));
  };

  const handleDragEnd = (result: DropResult) => {
    setIsDndActive(false);
    if (permissions.isViewOnly) return;
    if (!result.destination) return;
    const newStatus = result.destination.droppableId as OrderStatus;
    const newIndex = result.destination.index;
    const sourceStatus = result.source.droppableId as OrderStatus;

    // Se for reordenação dentro da mesma coluna (ex: subir ou descer na fila):
    // Move diretamente de forma instantânea sem abrir modal de confirmação.
    if (sourceStatus === newStatus) {
      if (result.source.index !== newIndex) {
        onMove(result.draggableId, newStatus, newIndex);
      }
      return;
    }

    // Find the order being moved
    const order = orders.find((o) => o.id === result.draggableId);
    const orderTitle = order?.titulo || "Card";

    // Mudança de status entre colunas:
    setMotivoParada("");
    setApplyRevision(true);
    setAgreedSaidaSupplies(false);
    setMarkedSuppliesSent({});
    if (requiresNewDeadlineForProof(order, sourceStatus, newStatus)) {
      const hasFuturePrazo = order?.prazo && new Date(order.prazo).getTime() > Date.now();
      setRevNewPrazo(hasFuturePrazo ? toLocalDatetimeInputValue(new Date(order!.prazo!)) : "");
    } else {
      setRevNewPrazo("");
    }
    setRevNoDeadline(false);

    setPendingMove({
      id: result.draggableId,
      orderTitle,
      fromStatus: sourceStatus,
      toStatus: newStatus,
      newIndex,
    });
  };

  const confirmMove = () => {
    if (pendingMove) {
      const isReturn = isReturnToPreparation(pendingMove.fromStatus, pendingMove.toStatus);
      const currentOrder = orders.find(o => o.id === pendingMove.id);
      const currentRev = getOrderRevision(currentOrder);
      const nextRev = currentRev + 1;
      const targetRev = isReturn
        ? (applyRevision ? nextRev : (currentRev === 0 ? 0 : currentRev))
        : undefined;

      const isTargetSaida = pendingMove.toStatus === "arquivo_liberado" || (pendingMove.toStatus as string) === "saida";
      const hasMarkedSupplies = Object.values(markedSuppliesSent).some(Boolean);

      if (isTargetSaida && hasMarkedSupplies) {
        let updatedProcessos = currentOrder?.processos ? [...currentOrder.processos] : [];
        const opName = currentOrder?.operador || undefined;

        for (const [supplyId, shouldMark] of Object.entries(markedSuppliesSent)) {
          if (shouldMark && !isSpecialSupplySent(updatedProcessos, supplyId as SpecialSupplyId)) {
            updatedProcessos = toggleSpecialSupplySent(updatedProcessos, supplyId as SpecialSupplyId, opName);
          }
        }

        onUpdate(pendingMove.id, { processos: updatedProcessos });
        toast.success("Suprimentos especiais marcados como enviados!");
      }

      if (isTargetSaida && onSendToCompras) {
        let procs = currentOrder?.processos ? [...currentOrder.processos] : [];
        if (hasMarkedSupplies) {
          const opName = currentOrder?.operador || undefined;
          for (const [supplyId, shouldMark] of Object.entries(markedSuppliesSent)) {
            if (shouldMark && !isSpecialSupplySent(procs, supplyId as SpecialSupplyId)) {
              procs = toggleSpecialSupplySent(procs, supplyId as SpecialSupplyId, opName);
            }
          }
        }
        if (hasSpecialSuppliesForCompras(procs)) {
          onSendToCompras(pendingMove.id, procs);
        }
      }

      if (pendingMove.toStatus === "aguardando_novo_arquivo" || pendingMove.toStatus === "paralisado") {
        const preservedObs = setObservationRevision(motivoParada.trim() || null, currentRev);
        onUpdate(pendingMove.id, { observacao: preservedObs || null });
      }
      const isRevToProof = requiresNewDeadlineForProof(currentOrder, pendingMove.fromStatus, pendingMove.toStatus);
      const targetPrazo = isRevToProof
        ? (revNoDeadline ? null : (revNewPrazo ? new Date(revNewPrazo).toISOString() : null))
        : undefined;

      onMove(pendingMove.id, pendingMove.toStatus, pendingMove.newIndex, targetRev, targetPrazo);
      if (sendToExpedicao && pendingMove.toStatus === "aguardando_prova" && onSendToExpedicao) {
        onSendToExpedicao(pendingMove.id);
      }
      setSendToExpedicao(false);
      setMotivoParada("");
      setApplyRevision(true);
      setAgreedSaidaSupplies(false);
      setMarkedSuppliesSent({});
      setRevNewPrazo("");
      setRevNoDeadline(false);
      setPendingMove(null);
    }
  };

  const cancelMove = () => {
    setSendToExpedicao(false);
    setMotivoParada("");
    setApplyRevision(true);
    setAgreedSaidaSupplies(false);
    setMarkedSuppliesSent({});
    setRevNewPrazo("");
    setRevNoDeadline(false);
    setPendingMove(null);
  };

  const scrollTo = useCallback((direction: "left" | "right") => {
    const el = containerRef.current;
    if (!el) return;
    const amount = direction === "left" ? -300 : 300;
    el.scrollBy({ left: amount, behavior: "smooth" });
  }, []);

  return (
    <DragDropContext onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <div className="relative h-full">
        {/* Left fade + arrow */}
        <div
          className={`absolute left-0 top-0 bottom-4 w-8 z-10 pointer-events-none transition-opacity duration-300 ${
            canScrollLeft ? "opacity-100" : "opacity-0"
          }`}
          style={{ background: "linear-gradient(to right, hsl(var(--background)), transparent)" }}
        />
        {canScrollLeft && (
          <button
            onClick={() => scrollTo("left")}
            className="absolute left-0 top-1/2 -translate-y-1/2 z-20 w-7 h-7 rounded-full bg-card border border-border shadow-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}

        {/* Right fade + arrow */}
        <div
          className={`absolute right-0 top-0 bottom-4 w-8 z-10 pointer-events-none transition-opacity duration-300 ${
            canScrollRight ? "opacity-100" : "opacity-0"
          }`}
          style={{ background: "linear-gradient(to left, hsl(var(--background)), transparent)" }}
        />
        {canScrollRight && (
          <button
            onClick={() => scrollTo("right")}
            className="absolute right-0 top-1/2 -translate-y-1/2 z-20 w-7 h-7 rounded-full bg-card border border-border shadow-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        )}

        {/* Seletor rápido de colunas: visível apenas abaixo de lg */}
        <div className="flex lg:hidden items-center gap-1.5 overflow-x-auto py-1 px-1 mb-2.5 scrollbar-none shrink-0 select-none">
          {STATUS_ORDER.map((status) => {
            const config = STATUS_CONFIG[status];
            const count = ordersByStatus[status]?.length || 0;
            return (
              <button
                key={status}
                type="button"
                onClick={() => {
                  const el = document.getElementById(`prepress-col-${status}`);
                  el?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
                }}
                className="px-2.5 py-1 text-xs font-semibold rounded-full shrink-0 border border-border/60 bg-card/90 text-muted-foreground hover:text-foreground hover:bg-muted active:scale-95 transition-all flex items-center gap-1.5 shadow-xs"
              >
                <span>{config.label}</span>
                <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-muted font-mono-tech font-bold">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div
          ref={containerRef}
          className="flex gap-3.5 min-h-full items-stretch overflow-x-auto pb-8 px-1 scrollbar-hide select-none snap-x snap-mandatory lg:snap-none"
          style={{ WebkitOverflowScrolling: "touch" }}
        >
          {STATUS_ORDER.map((status) => (
            <KanbanColumn
              key={status}
              status={status}
              orders={ordersByStatus[status]}
              onUpdate={onUpdate}
              onMove={onMove}
              onArchive={onArchive}
              onDelete={onDelete}
              onDuplicate={onDuplicate}
              onSendToProduction={onSendToProduction}
              onSendToMultipleProduction={onSendToMultipleProduction}
              onSendToExpedicao={onSendToExpedicao}
              getProfileName={getProfileName}
               permissions={permissions}
               departmentContext={departmentContext}
               slowAlertIds={slowAlertIds}
            />
          ))}
        </div>
      </div>

      <AlertDialog open={!!pendingMove} onOpenChange={(open) => !open && cancelMove()}>
        <AlertDialogContent className="max-sm:w-[94vw] max-sm:max-w-full max-sm:p-4 max-sm:rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmar movimentação</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                {pendingMove && (
                  <>
                    <p>
                      Mover <strong>{pendingMove.orderTitle}</strong> de{" "}
                      <strong>{STATUS_CONFIG[pendingMove.fromStatus].label}</strong> para{" "}
                      <strong>{STATUS_CONFIG[pendingMove.toStatus].label}</strong>
                      {pendingMove.fromStatus === pendingMove.toStatus && " (reordenar)"}?
                    </p>
                    {isReturnToPreparation(pendingMove.fromStatus, pendingMove.toStatus) && (() => {
                      const currentOrder = orders.find(o => o.id === pendingMove.id);
                      const currentRev = getOrderRevision(currentOrder);
                      const nextRev = currentRev + 1;
                      return (
                        <div className="mt-4 p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 space-y-2 text-left">
                          <div className="flex items-center gap-2">
                            <RotateCcw className="h-4 w-4 text-amber-500 shrink-0" />
                            <Label className="text-xs font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wide">
                              Retorno para Preparação Detectado
                            </Label>
                          </div>
                          <p className="text-xs text-foreground font-medium leading-relaxed">
                            {applyRevision ? (
                              <>
                                Esta O.S. está retornando para Preparação. Ela será sinalizada com o flag{" "}
                                <span className="font-mono-tech font-extrabold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/40">
                                  REV{nextRev}
                                </span>{" "}
                                (Revisão {nextRev}).
                              </>
                            ) : (
                              <>
                                Esta O.S. retornará para Preparação{" "}
                                <strong className="text-emerald-700 dark:text-emerald-300">
                                  sem criar/atualizar revisão
                                </strong>
                                {currentRev === 0
                                  ? " (permanece como versão original sem flag de revisão)"
                                  : ` (mantendo REV${currentRev})`}.
                              </>
                            )}
                          </p>
                          <div className="flex items-center gap-2 pt-1">
                            <Checkbox
                              id="apply-rev"
                              checked={applyRevision}
                              onCheckedChange={(v) => setApplyRevision(!!v)}
                            />
                            <Label htmlFor="apply-rev" className="text-xs cursor-pointer font-medium">
                              Atualizar revisão para <strong>REV{nextRev}</strong>
                            </Label>
                          </div>
                          {applyRevision && currentOrder?.prazo && (
                            <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium pt-0.5">
                              O prazo anterior ({format(new Date(currentOrder.prazo), "dd/MM HH:mm", { locale: ptBR })}) será zerado para marcar um novo prazo ao voltar para Produzindo Prova.
                            </p>
                          )}
                        </div>
                      );
                    })()}

                    {(() => {
                      const currentOrder = orders.find((o) => o.id === pendingMove.id);
                      if (!requiresNewDeadlineForProof(currentOrder, pendingMove.fromStatus, pendingMove.toStatus)) {
                        return null;
                      }
                      const currentRev = getOrderRevision(currentOrder);
                      const hasOldPrazo = Boolean(currentOrder?.prazo);
                      const oldPrazoExpired = hasOldPrazo && new Date(currentOrder!.prazo!).getTime() <= Date.now();
                      const isPrazoInputFuture =
                        Boolean(revNewPrazo) &&
                        !isNaN(new Date(revNewPrazo).getTime()) &&
                        new Date(revNewPrazo).getTime() > Date.now();

                      return (
                        <div className="mt-4 p-3.5 rounded-xl border border-sky-500/40 bg-sky-500/10 space-y-2.5 text-left">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Clock className="h-4 w-4 text-sky-500 shrink-0" />
                              <Label className="text-xs font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wide">
                                Novo Prazo — REV{currentRev} (Produzindo Prova)
                              </Label>
                            </div>
                          </div>

                          <p className="text-xs text-foreground font-medium leading-relaxed">
                            {hasOldPrazo ? (
                              <>
                                Prazo anterior{" "}
                                <strong className={oldPrazoExpired ? "text-rose-500" : "text-foreground"}>
                                  ({format(new Date(currentOrder!.prazo!), "dd/MM HH:mm", { locale: ptBR })}
                                  {oldPrazoExpired ? " — ATRASADO" : ""})
                                </strong>{" "}
                                será substituído. Defina um novo prazo para reiniciar a contagem:
                              </>
                            ) : (
                              <>
                                Esta O.S. é <strong>REV{currentRev}</strong> e está retornando para{" "}
                                <strong>Produzindo Prova</strong>. Marque um novo prazo para iniciar a contagem:
                              </>
                            )}
                          </p>

                          <div className="space-y-2">
                            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                              <Input
                                type="datetime-local"
                                value={revNewPrazo}
                                disabled={revNoDeadline}
                                onChange={(e) => {
                                  setRevNewPrazo(e.target.value);
                                  if (e.target.value) setRevNoDeadline(false);
                                }}
                                className="h-9 text-xs bg-background border-sky-500/40 font-mono-tech flex-1 text-foreground"
                              />
                              <div className="flex items-center gap-1 shrink-0 overflow-x-auto pb-0.5">
                                {[
                                  { label: "+1h", hours: 1 },
                                  { label: "+2h", hours: 2 },
                                  { label: "+4h", hours: 4 },
                                  { label: "+6h", hours: 6 },
                                  { label: "+24h", hours: 24 },
                                ].map((preset) => (
                                  <button
                                    key={preset.label}
                                    type="button"
                                    onClick={() => {
                                      const d = new Date();
                                      d.setHours(d.getHours() + preset.hours);
                                      setRevNoDeadline(false);
                                      setRevNewPrazo(toLocalDatetimeInputValue(d));
                                    }}
                                    className="px-2 py-1 text-[11px] font-bold rounded-lg bg-card border border-sky-500/40 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 transition-all font-mono-tech cursor-pointer"
                                  >
                                    {preset.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {!revNoDeadline && !isPrazoInputFuture && (
                              <p className="text-[11px] text-rose-500 font-semibold">
                                Selecione uma data/hora futura (ou um atalho acima) para iniciar a nova contagem.
                              </p>
                            )}

                            <div className="flex items-center gap-2 pt-1 border-t border-sky-500/20">
                              <Checkbox
                                id="rev-no-deadline"
                                checked={revNoDeadline}
                                onCheckedChange={(v) => {
                                  const checked = !!v;
                                  setRevNoDeadline(checked);
                                  if (checked) setRevNewPrazo("");
                                }}
                              />
                              <Label htmlFor="rev-no-deadline" className="text-xs cursor-pointer font-medium text-muted-foreground">
                                Sem prazo específico (limpar prazo anterior e não contar atraso)
                              </Label>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {(pendingMove.toStatus === "aguardando_novo_arquivo" || pendingMove.toStatus === "paralisado") && (
                      <div className="mt-4 p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 space-y-2 text-left">
                        <Label className="text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5 uppercase">
                          <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
                          Motivo da Parada
                        </Label>
                        <Textarea
                          value={motivoParada}
                          onChange={(e) => setMotivoParada(e.target.value)}
                          placeholder="Informe o motivo da parada (ex: Aguardando novo arquivo do cliente, faca com problema, cliente pediu alteração...)"
                          className="text-xs max-sm:text-base bg-background min-h-[65px] text-foreground resize-none"
                        />
                        <p className="text-[11px] text-muted-foreground">
                          Este motivo ficará em destaque visual no card da O.S.
                        </p>
                      </div>
                    )}

                    {(() => {
                      const isTargetSaida = pendingMove.toStatus === "arquivo_liberado" || (pendingMove.toStatus as string) === "saida";
                      if (!isTargetSaida) return null;

                      const currentOrder = orders.find((o) => o.id === pendingMove.id);
                      const processos = currentOrder?.processos || [];
                      // Identifica EXCLUSIVAMENTE os suprimentos marcados neste card
                      const activeSupplies = SPECIAL_SUPPLIES.filter((s) => isSpecialSupplyActive(processos, s.id));

                      // Se o card NÃO possui nenhum suprimento especial cadastrado, não exibe nenhuma caixa nem bloqueia
                      if (activeSupplies.length === 0) return null;

                      const allSent = activeSupplies.every((s) => isSpecialSupplySent(processos, s.id));
                      const suppliesLabels = activeSupplies.map((s) => s.label).join(" e ");

                      if (allSent) {
                        return (
                          <div className="mt-4 p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 flex items-center gap-2 text-xs font-semibold">
                            <Check className="h-4 w-4 shrink-0 text-emerald-500" />
                            <span>
                              {suppliesLabels} já {activeSupplies.length > 1 ? "foram registrados" : "foi registrado"} como {activeSupplies.length > 1 ? "enviados" : "enviado"} ao fornecedor.
                            </span>
                          </div>
                        );
                      }

                      const supplyTitlesFormatted = activeSupplies.map((s) => s.label).join(" & ");

                      return (
                        <div className="mt-4 p-3.5 rounded-xl border-2 border-rose-500/60 bg-rose-500/10 dark:bg-rose-950/25 space-y-3 text-left animate-in fade-in-50 duration-200">
                          <div className="flex items-center gap-2">
                            <ShieldAlert className="h-5 w-5 text-rose-500 shrink-0" />
                            <div>
                              <Label className="text-xs font-black text-rose-800 dark:text-rose-400 uppercase tracking-wider block">
                                Aviso de Envio Obrigatório: {supplyTitlesFormatted}
                              </Label>
                              <span className="text-[11px] text-muted-foreground">
                                Liberação bloqueada até concordar com o status de envio.
                              </span>
                            </div>
                          </div>

                          <p className="text-xs text-foreground font-medium leading-relaxed">
                            A O.S. está sendo movida para a coluna <strong>SAÍDA</strong>. Verifique o envio de <strong>{suppliesLabels}</strong> aos fornecedores para não travar o acabamento da produção.
                          </p>

                          <div className={`grid gap-2 pt-1 ${activeSupplies.length === 1 ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2"}`}>
                            {activeSupplies.map((supply) => {
                              const details = getSpecialSupplyDetails(processos, supply.id);
                              const isSent = details.sent;
                              const isMarked = markedSuppliesSent[supply.id] || false;
                              const isSatisfied = isSent || isMarked;
                              const isComprasItem = supply.id === "PANTONE" || supply.id === "OUTROS";

                              const cardBg = isSatisfied
                                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-800 dark:text-emerald-300"
                                : details.statusColor === "magenta"
                                ? "bg-fuchsia-500/15 border-fuchsia-500/40 text-fuchsia-800 dark:text-fuchsia-300"
                                : "bg-amber-500/20 border-amber-500/50 text-amber-900 dark:text-amber-200";

                              const statusBadge = isSatisfied
                                ? "ENVIADO / GE ✓"
                                : isComprasItem
                                ? `COMPRAS: ${details.statusLabel.toUpperCase()} ⏳`
                                : "⚠️ PENDENTE";

                              return (
                                <div
                                  key={supply.id}
                                  className={`p-2.5 rounded-lg border text-xs flex flex-col justify-between gap-1.5 transition-colors ${cardBg}`}
                                >
                                  <div className="flex items-center justify-between font-bold">
                                    <span className="flex items-center gap-1 font-mono-tech">
                                      <span>{supply.label}</span>
                                      <span className="text-[10px] opacity-75 font-normal">(Cadastrado)</span>
                                    </span>
                                    <span className="text-[11px]">
                                      {statusBadge}
                                    </span>
                                  </div>
                                  {!isSent && (
                                    <div className="flex items-center gap-2 pt-1 border-t border-border/50">
                                      <Checkbox
                                        id={`saida-${supply.id.toLowerCase()}-sent`}
                                        checked={isMarked}
                                        onCheckedChange={(v) => handleToggleMarkSupply(supply.id, !!v)}
                                      />
                                      <Label
                                        htmlFor={`saida-${supply.id.toLowerCase()}-sent`}
                                        className="text-[11px] font-semibold text-foreground cursor-pointer"
                                      >
                                        Marcar {supply.label} como enviado / liberado
                                      </Label>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          <div className="flex items-start gap-2 pt-2 border-t border-rose-500/30">
                            <Checkbox
                              id="saida-agree-supplies"
                              checked={agreedSaidaSupplies}
                              onCheckedChange={(v) => setAgreedSaidaSupplies(!!v)}
                              className="mt-0.5 border-rose-500 data-[state=checked]:bg-rose-600 data-[state=checked]:border-rose-600"
                            />
                            <Label htmlFor="saida-agree-supplies" className="text-xs font-bold text-foreground cursor-pointer leading-snug">
                              Concordo e confirmo que verifiquei o status de envio de {suppliesLabels} (enviados ou não aplicáveis para esta O.S.) para liberar para SAÍDA.
                            </Label>
                          </div>
                        </div>
                      );
                    })()}
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={cancelMove} className="max-sm:min-h-[40px] max-sm:px-4">Cancelar</AlertDialogCancel>
            {(() => {
              const isTargetSaida = pendingMove?.toStatus === "arquivo_liberado" || (pendingMove?.toStatus as string) === "saida";
              const currentOrder = orders.find((o) => o.id === pendingMove?.id);
              const processos = currentOrder?.processos || [];
              const activeSupplies = SPECIAL_SUPPLIES.filter((s) => isSpecialSupplyActive(processos, s.id));

              // Se todos os suprimentos ativos já foram enviados ou marcados no modal, ou se não há nenhum suprimento ativo
              const allSatisfied = activeSupplies.length === 0 || activeSupplies.every(
                (s) => {
                  const details = getSpecialSupplyDetails(processos, s.id);
                  return details.sent || markedSuppliesSent[s.id];
                }
              );

              // Só bloqueia se houver suprimento ativo pendente E o usuário ainda não concordou
              const requiresAgreement = isTargetSaida && activeSupplies.length > 0 && !allSatisfied;
              const isRevToProof = pendingMove
                ? requiresNewDeadlineForProof(currentOrder, pendingMove.fromStatus, pendingMove.toStatus)
                : false;
              const isValidRevPrazo =
                !isRevToProof ||
                revNoDeadline ||
                (Boolean(revNewPrazo) &&
                  !isNaN(new Date(revNewPrazo).getTime()) &&
                  new Date(revNewPrazo).getTime() > Date.now());
              const isDisabled = (requiresAgreement && !agreedSaidaSupplies) || !isValidRevPrazo;

              return (
                <AlertDialogAction
                  onClick={confirmMove}
                  disabled={isDisabled}
                  className={`max-sm:min-h-[40px] max-sm:px-4 ${isDisabled ? "opacity-50 cursor-not-allowed" : ""}`}
                >
                  Confirmar
                </AlertDialogAction>
              );
            })()}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DragDropContext>
  );
}
