import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CheckCircle2,
  Clock,
  Eye,
  MapPin,
  Navigation,
  Timer,
  User,
  Truck,
  LayoutGrid,
  List,
  Hourglass,
} from "lucide-react";
import { format, isSameDay, subDays, startOfDay } from "date-fns";
import { ptBR } from "date-fns/locale";
import type { Order } from "@/types/order";
import { ROTAS_DISPONIVEIS } from "@/types/delivery";
import { cleanOsNumber } from "@/components/ProductionCard";
import { cn } from "@/lib/utils";

interface FinishedDeliveriesDashboardProps {
  orders: Order[];
  driverMap: Map<string, string>;
  onViewDetails: (order: Order) => void;
}

type PeriodFilter = "today" | "7d" | "30d" | "all";

interface TimingStats {
  saidaDate: Date | null;
  chegadaDate: Date | null;
  entregaDate: Date | null;
  trajetoMin: number | null;
  noLocalMin: number | null;
  totalMin: number | null;
}

function parseDateSafe(iso?: string | null): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

function diffMinutes(start: Date | null, end: Date | null): number | null {
  if (!start || !end) return null;
  const ms = end.getTime() - start.getTime();
  if (ms < 0) return null;
  return Math.round(ms / 60000);
}

function formatDuration(minutes: number | null): string {
  if (minutes === null) return "—";
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function formatTimeCell(date: Date | null, refNow: Date): { time: string; sub?: string } {
  if (!date) return { time: "—" };
  const time = format(date, "HH:mm");
  if (!isSameDay(date, refNow)) {
    return { time, sub: format(date, "dd/MM", { locale: ptBR }) };
  }
  return { time };
}

function getTimingStats(order: Order): TimingStats {
  const saidaDate = parseDateSafe(order.data_saida_entrega);
  const chegadaDate = parseDateSafe(order.data_chegada_entrega);
  const entregaDate = parseDateSafe(order.entregue_em);

  return {
    saidaDate,
    chegadaDate,
    entregaDate,
    trajetoMin: diffMinutes(saidaDate, chegadaDate),
    noLocalMin: diffMinutes(chegadaDate, entregaDate),
    totalMin: diffMinutes(saidaDate, entregaDate),
  };
}

function avgMinutes(values: Array<number | null>): number | null {
  const valid = values.filter((v): v is number => v !== null);
  if (valid.length === 0) return null;
  const sum = valid.reduce((acc, v) => acc + v, 0);
  return Math.round(sum / valid.length);
}

function getTotalTimeBadgeClass(minutes: number | null): string {
  if (minutes === null) return "text-muted-foreground";
  if (minutes <= 30) return "text-emerald-400 font-bold";
  if (minutes <= 60) return "text-amber-400 font-bold";
  return "text-rose-400 font-bold";
}

export function FinishedDeliveriesDashboard({
  orders,
  driverMap,
  onViewDetails,
}: FinishedDeliveriesDashboardProps) {
  const [period, setPeriod] = useState<PeriodFilter>("all");
  const [routeFilter, setRouteFilter] = useState<string>("all");
  const [driverFilter, setDriverFilter] = useState<string>("all");
  const [displayMode, setDisplayMode] = useState<"tabela" | "cards">("tabela");

  const now = useMemo(() => new Date(), [orders]);

  // Lista de entregadores presentes nas finalizadas
  const availableDrivers = useMemo(() => {
    const map = new Map<string, string>();
    orders.forEach((o) => {
      if (!o.entregador_id) return;
      const name = driverMap.get(o.entregador_id) || "Entregador";
      map.set(o.entregador_id, name);
    });
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [orders, driverMap]);

  // Aplica filtros de período, rota e entregador
  const filteredOrders = useMemo(() => {
    const todayStart = startOfDay(now);
    const minDate =
      period === "today"
        ? todayStart
        : period === "7d"
        ? startOfDay(subDays(now, 6))
        : period === "30d"
        ? startOfDay(subDays(now, 29))
        : null;

    return orders.filter((o) => {
      if (routeFilter !== "all") {
        if (routeFilter === "none" && o.rota_numero) return false;
        if (routeFilter !== "none" && o.rota_numero !== routeFilter) return false;
      }
      if (driverFilter !== "all" && o.entregador_id !== driverFilter) return false;
      if (minDate) {
        const ref = parseDateSafe(o.entregue_em) || parseDateSafe(o.updated_at);
        if (!ref || ref < minDate) return false;
      }
      return true;
    });
  }, [orders, period, routeFilter, driverFilter, now]);

  const enrichedRows = useMemo(
    () =>
      filteredOrders.map((order) => ({
        order,
        timing: getTimingStats(order),
        driverName: order.entregador_id ? driverMap.get(order.entregador_id) || "—" : "—",
      })),
    [filteredOrders, driverMap]
  );

  // KPIs gerais do recorte
  const kpis = useMemo(() => {
    const avgTrajeto = avgMinutes(enrichedRows.map((r) => r.timing.trajetoMin));
    const avgNoLocal = avgMinutes(enrichedRows.map((r) => r.timing.noLocalMin));
    const avgTotal = avgMinutes(enrichedRows.map((r) => r.timing.totalMin));
    const uniqueDrivers = new Set(
      enrichedRows.map((r) => r.order.entregador_id).filter(Boolean)
    ).size;

    return {
      total: enrichedRows.length,
      uniqueDrivers,
      avgTrajeto,
      avgNoLocal,
      avgTotal,
    };
  }, [enrichedRows]);

  // Resumo compacto por entregador (clicável para filtrar)
  const driverSummary = useMemo(() => {
    const groups = new Map<
      string,
      { id: string; name: string; count: number; totalTimes: Array<number | null> }
    >();
    orders.forEach((o) => {
      const id = o.entregador_id || "none";
      const name = o.entregador_id ? driverMap.get(o.entregador_id) || "Entregador" : "Sem motorista";
      const current = groups.get(id) || { id, name, count: 0, totalTimes: [] };
      current.count += 1;
      current.totalTimes.push(getTimingStats(o).totalMin);
      groups.set(id, current);
    });
    return Array.from(groups.values()).sort((a, b) => b.count - a.count);
  }, [orders, driverMap]);

  return (
    <div className="flex-1 flex flex-col gap-3 overflow-hidden min-h-0">
      {/* 1. CARDS DE KPI */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 shrink-0">
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3.5 py-2.5 flex items-center gap-3">
          <div className="p-2 rounded-lg bg-emerald-500/15 text-emerald-400 shrink-0">
            <CheckCircle2 className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
              Finalizadas
            </span>
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl font-black text-emerald-400 leading-tight">
                {kpis.total}
              </span>
              <span className="text-[10px] text-muted-foreground truncate">
                • {kpis.uniqueDrivers} entreg.
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 px-3.5 py-2.5 flex items-center gap-3">
          <div className="p-2 rounded-lg bg-sky-500/15 text-sky-400 shrink-0">
            <Navigation className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
              Média Trajeto
            </span>
            <div className="flex items-baseline gap-1">
              <span className="text-xl font-black text-sky-400 leading-tight">
                {formatDuration(kpis.avgTrajeto)}
              </span>
            </div>
            <span className="text-[10px] text-muted-foreground block truncate">
              Saída → Chegada
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5 flex items-center gap-3">
          <div className="p-2 rounded-lg bg-amber-500/15 text-amber-400 shrink-0">
            <Hourglass className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
              Média no Local
            </span>
            <div className="flex items-baseline gap-1">
              <span className="text-xl font-black text-amber-400 leading-tight">
                {formatDuration(kpis.avgNoLocal)}
              </span>
            </div>
            <span className="text-[10px] text-muted-foreground block truncate">
              Chegada → Entrega
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-2.5 flex items-center gap-3">
          <div className="p-2 rounded-lg bg-primary/15 text-primary shrink-0">
            <Timer className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
              Média Total
            </span>
            <div className="flex items-baseline gap-1">
              <span className="text-xl font-black text-primary leading-tight">
                {formatDuration(kpis.avgTotal)}
              </span>
            </div>
            <span className="text-[10px] text-muted-foreground block truncate">
              Saída → Entrega
            </span>
          </div>
        </div>
      </div>

      {/* 2. BARRA DE FILTROS DO DASHBOARD + RESUMO POR ENTREGADOR */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded-xl border border-border bg-muted/30 shrink-0 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <Select value={period} onValueChange={(v) => setPeriod(v as PeriodFilter)}>
            <SelectTrigger className="h-7 text-xs w-[135px] bg-card">
              <SelectValue placeholder="Período" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="today" className="text-xs">Hoje</SelectItem>
              <SelectItem value="7d" className="text-xs">Últimos 7 dias</SelectItem>
              <SelectItem value="30d" className="text-xs">Últimos 30 dias</SelectItem>
              <SelectItem value="all" className="text-xs">Todo período</SelectItem>
            </SelectContent>
          </Select>

          <Select value={routeFilter} onValueChange={setRouteFilter}>
            <SelectTrigger className="h-7 text-xs w-[125px] bg-card">
              <SelectValue placeholder="Rota" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">Todas as Rotas</SelectItem>
              {ROTAS_DISPONIVEIS.map((r) => (
                <SelectItem key={r.id} value={r.id} className="text-xs">
                  {r.label}
                </SelectItem>
              ))}
              <SelectItem value="none" className="text-xs">Sem rota</SelectItem>
            </SelectContent>
          </Select>

          <Select value={driverFilter} onValueChange={setDriverFilter}>
            <SelectTrigger className="h-7 text-xs w-[160px] bg-card">
              <SelectValue placeholder="Entregador" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">Todos entregadores</SelectItem>
              {availableDrivers.map(([id, name]) => (
                <SelectItem key={id} value={id} className="text-xs">
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Chips rápidos de entregadores */}
          {driverSummary.length > 0 && (
            <div className="hidden xl:flex items-center gap-1.5 ml-1">
              {driverSummary.slice(0, 4).map((ds) => {
                if (ds.id === "none") return null;
                const active = driverFilter === ds.id;
                const avg = avgMinutes(ds.totalTimes);
                return (
                  <button
                    key={ds.id}
                    type="button"
                    onClick={() => setDriverFilter(active ? "all" : ds.id)}
                    className={cn(
                      "px-2 py-0.5 rounded-full border text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap",
                      active
                        ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300 font-bold"
                        : "bg-card border-border text-muted-foreground hover:text-foreground"
                    )}
                    title={`Filtrar por ${ds.name}`}
                  >
                    {ds.name.split(" ")[0]}: <strong>{ds.count}</strong>
                    {avg !== null ? ` • ${formatDuration(avg)}` : ""}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-card border border-border p-0.5 self-end sm:self-auto">
          <Button
            size="sm"
            variant={displayMode === "tabela" ? "secondary" : "ghost"}
            className="h-6 px-2 text-[11px] gap-1"
            onClick={() => setDisplayMode("tabela")}
          >
            <List className="h-3 w-3" />
            Tabela
          </Button>
          <Button
            size="sm"
            variant={displayMode === "cards" ? "secondary" : "ghost"}
            className="h-6 px-2 text-[11px] gap-1"
            onClick={() => setDisplayMode("cards")}
          >
            <LayoutGrid className="h-3 w-3" />
            Cards
          </Button>
        </div>
      </div>

      {/* 3. CONTEÚDO: TABELA OU CARDS */}
      <div className="flex-1 overflow-auto rounded-2xl border border-emerald-500/30 bg-card/60 min-h-0">
        {enrichedRows.length === 0 ? (
          <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center text-muted-foreground gap-2 p-6">
            <CheckCircle2 className="h-10 w-10 text-emerald-500/40" />
            <p className="text-sm font-semibold text-foreground">
              Nenhuma entrega finalizada para os filtros selecionados
            </p>
            <p className="text-xs text-muted-foreground">
              Assim que uma O.S. for marcada como <strong>Entregue</strong>, ela aparece aqui automaticamente com os horários e tempos de trajeto.
            </p>
          </div>
        ) : displayMode === "tabela" ? (
          <table className="w-full text-xs text-left border-collapse min-w-[920px]">
            <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur-xs border-b border-border text-[10px] uppercase font-bold text-muted-foreground">
              <tr>
                <th className="py-2 px-3 whitespace-nowrap">O.S. / Rota</th>
                <th className="py-2 px-3">Cliente / Endereço</th>
                <th className="py-2 px-3 whitespace-nowrap">Entregador</th>
                <th className="py-2 px-2.5 text-center whitespace-nowrap">Saída</th>
                <th className="py-2 px-2.5 text-center whitespace-nowrap">Chegada</th>
                <th className="py-2 px-2.5 text-center whitespace-nowrap">Entrega</th>
                <th className="py-2 px-2.5 text-center whitespace-nowrap text-sky-400">Trajeto</th>
                <th className="py-2 px-2.5 text-center whitespace-nowrap text-amber-400">No Local</th>
                <th className="py-2 px-2.5 text-center whitespace-nowrap text-primary">Total</th>
                <th className="py-2 px-3 whitespace-nowrap">Recebedor</th>
                <th className="py-2 px-2.5 text-center whitespace-nowrap">Detalhes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {enrichedRows.map(({ order, timing, driverName }) => {
                const saida = formatTimeCell(timing.saidaDate, now);
                const chegada = formatTimeCell(timing.chegadaDate, now);
                const entrega = formatTimeCell(timing.entregaDate, now);

                return (
                  <tr
                    key={order.id}
                    className="hover:bg-emerald-500/5 transition-colors"
                  >
                    <td className="py-2 px-3 whitespace-nowrap">
                      <div className="flex flex-col gap-0.5">
                        <span className="font-mono font-bold text-foreground">
                          #{cleanOsNumber(order.titulo)}
                        </span>
                        {order.rota_numero ? (
                          <Badge
                            variant="outline"
                            className="w-fit text-[9px] px-1.5 py-0 border-primary/40 text-primary font-semibold"
                          >
                            {order.rota_numero === "RETIRA"
                              ? "RETIRA"
                              : `Rota ${order.rota_numero}`}
                          </Badge>
                        ) : (
                          <span className="text-[10px] text-muted-foreground">Sem rota</span>
                        )}
                      </div>
                    </td>

                    <td className="py-2 px-3 max-w-[260px]">
                      <div className="font-semibold text-foreground truncate" title={order.cliente}>
                        {order.cliente}
                      </div>
                      <div
                        className="text-[10px] text-muted-foreground truncate flex items-center gap-1"
                        title={order.entrega_endereco || order.endereco_entrega || ""}
                      >
                        <MapPin className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">
                          {order.entrega_endereco || order.endereco_entrega || "—"}
                        </span>
                      </div>
                    </td>

                    <td className="py-2 px-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 text-foreground/90 font-medium">
                        <Truck className="h-3 w-3 text-muted-foreground shrink-0" />
                        {driverName}
                      </span>
                    </td>

                    <td className="py-2 px-2.5 text-center font-mono whitespace-nowrap">
                      <div className="text-foreground">{saida.time}</div>
                      {saida.sub && (
                        <div className="text-[9px] text-muted-foreground">{saida.sub}</div>
                      )}
                    </td>

                    <td className="py-2 px-2.5 text-center font-mono whitespace-nowrap">
                      <div className="text-foreground">{chegada.time}</div>
                      {chegada.sub && (
                        <div className="text-[9px] text-muted-foreground">{chegada.sub}</div>
                      )}
                    </td>

                    <td className="py-2 px-2.5 text-center font-mono whitespace-nowrap">
                      <div className="text-emerald-400 font-semibold">{entrega.time}</div>
                      {entrega.sub && (
                        <div className="text-[9px] text-muted-foreground">{entrega.sub}</div>
                      )}
                    </td>

                    <td className="py-2 px-2.5 text-center font-mono whitespace-nowrap text-sky-400 font-semibold">
                      {formatDuration(timing.trajetoMin)}
                    </td>

                    <td className="py-2 px-2.5 text-center font-mono whitespace-nowrap text-amber-400">
                      {formatDuration(timing.noLocalMin)}
                    </td>

                    <td
                      className={cn(
                        "py-2 px-2.5 text-center font-mono whitespace-nowrap",
                        getTotalTimeBadgeClass(timing.totalMin)
                      )}
                    >
                      {formatDuration(timing.totalMin)}
                    </td>

                    <td className="py-2 px-3 max-w-[160px]">
                      <span
                        className="truncate block text-foreground/90"
                        title={order.entregue_para || ""}
                      >
                        {order.entregue_para || "—"}
                      </span>
                    </td>

                    <td className="py-2 px-2.5 text-center whitespace-nowrap">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[11px] gap-1 text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10"
                        onClick={() => onViewDetails(order)}
                        title="Ver comprovante e detalhes"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Ver
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 p-3">
            {enrichedRows.map(({ order, timing, driverName }) => {
              const saida = formatTimeCell(timing.saidaDate, now);
              const chegada = formatTimeCell(timing.chegadaDate, now);
              const entrega = formatTimeCell(timing.entregaDate, now);

              return (
                <div
                  key={order.id}
                  className="rounded-xl border border-emerald-500/30 bg-card/90 p-3 flex flex-col gap-2 hover:border-emerald-500/50 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                      <span className="font-mono font-bold text-xs text-foreground">
                        OS #{cleanOsNumber(order.titulo)}
                      </span>
                      <Badge className="bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[10px] px-1.5 py-0 font-bold">
                        Entregue
                      </Badge>
                      {order.rota_numero && (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 font-semibold">
                          {order.rota_numero === "RETIRA" ? "RETIRA" : `Rota ${order.rota_numero}`}
                        </Badge>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-[11px] gap-1 text-emerald-400 hover:bg-emerald-500/10 shrink-0"
                      onClick={() => onViewDetails(order)}
                    >
                      <Eye className="h-3 w-3" />
                      Ver
                    </Button>
                  </div>

                  <div>
                    <div className="font-bold text-xs text-foreground truncate">{order.cliente}</div>
                    <div className="text-[10px] text-muted-foreground flex items-center gap-1 truncate">
                      <MapPin className="h-3 w-3 shrink-0" />
                      <span className="truncate">
                        {order.entrega_endereco || order.endereco_entrega || "—"}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-muted/40 p-2 text-center font-mono text-[10px] border border-border/50">
                    <div>
                      <span className="block text-[9px] uppercase text-muted-foreground">Saída</span>
                      <strong className="text-foreground">{saida.time}</strong>
                    </div>
                    <div>
                      <span className="block text-[9px] uppercase text-muted-foreground">Chegada</span>
                      <strong className="text-foreground">{chegada.time}</strong>
                    </div>
                    <div>
                      <span className="block text-[9px] uppercase text-muted-foreground">Entrega</span>
                      <strong className="text-emerald-400">{entrega.time}</strong>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[10px] pt-1 border-t border-border/50">
                    <span className="text-sky-400 font-mono">
                      Trajeto: <strong>{formatDuration(timing.trajetoMin)}</strong>
                    </span>
                    <span className="text-amber-400 font-mono">
                      Local: <strong>{formatDuration(timing.noLocalMin)}</strong>
                    </span>
                    <span className={cn("font-mono", getTotalTimeBadgeClass(timing.totalMin))}>
                      Total: {formatDuration(timing.totalMin)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                    <span className="flex items-center gap-1 truncate">
                      <User className="h-3 w-3 shrink-0" />
                      {order.entregue_para || "—"}
                    </span>
                    <span className="text-primary font-medium truncate flex items-center gap-1">
                      <Clock className="h-2.5 w-2.5 shrink-0" />
                      {driverName}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
