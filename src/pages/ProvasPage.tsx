import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Layout } from "@/components/Layout";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import { useOrders } from "@/hooks/useOrders";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { Order } from "@/types/order";
import {
  ROTAS_DISPONIVEIS,
  type Entregador,
  type RotaId,
  type VeiculoCategoria,
} from "@/types/delivery";
import {
  getEntregadoresList,
  assignOrderToRoute,
  updateDeliveryRegion,
  updateDeliveryVehicleType,
} from "@/lib/deliveryService";
import {
  fetchAllActiveLocalidadesForMatching,
  fetchRegionais,
  matchRegionAndLocalityFromAddress,
  type RegionalWithCount,
} from "@/lib/regionaisService";
import {
  PROVA_STAGE_CONFIG,
  type ProvaStage,
  isProofDeliveryOrder,
  getProvaStage,
  lookupMainOrderByOsNumber,
  createProvaDelivery,
  requestProvaReturn,
  markProvaComCliente,
  completeProvaCycle,
  setProvaStageManual,
} from "@/lib/provasService";
import { DeliveryAddressCell } from "@/components/DeliveryAddressCell";
import { DeliveryRegionCell } from "@/components/delivery/DeliveryRegionCell";
import { DeliveryVehicleTypeCell } from "@/components/delivery/DeliveryVehicleTypeCell";
import { AssignDriverModal } from "@/components/delivery/AssignDriverModal";
import { cleanOsNumber } from "@/components/ProductionCard";
import {
  FileCheck,
  Plus,
  Search,
  RotateCcw,
  CheckCircle2,
  UserPlus,
  ArrowRight,
  RefreshCw,
} from "lucide-react";

type StageFilter = "ALL" | ProvaStage;

export default function ProvasPage() {
  const { user, authReady } = useAuth();
  const permissions = usePermissions();
  const { activeOrders, archivedOrders, loading: ordersLoading } = useOrders();

  const [proofOrders, setProofOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [stageFilter, setStageFilter] = useState<StageFilter>("ALL");

  const [entregadores, setEntregadores] = useState<Entregador[]>([]);
  const [regionaisCache, setRegionaisCache] = useState<RegionalWithCount[]>([]);
  const [activeLocalidades, setActiveLocalidades] = useState<any[]>([]);
  const activeLocalidadesRef = useRef<any[]>([]);
  const autoMatchedRegionIdsRef = useRef<Set<string>>(new Set());
  const realtimeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [selectedOrderForDriver, setSelectedOrderForDriver] = useState<Order | null>(null);

  // Modal + Nova Prova
  const [newProvaOpen, setNewProvaOpen] = useState(false);
  const [osSearch, setOsSearch] = useState("");
  const [lookingUpOs, setLookingUpOs] = useState(false);
  const [matchedMainOrderId, setMatchedMainOrderId] = useState<string | null>(null);
  const [formCliente, setFormCliente] = useState("");
  const [formDescricao, setFormDescricao] = useState("");
  const [formVendedor, setFormVendedor] = useState("");
  const [formEndereco, setFormEndereco] = useState("");
  const [formAc, setFormAc] = useState("");
  const [formObs, setFormObs] = useState("");
  const [formVeiculo, setFormVeiculo] = useState<VeiculoCategoria>("moto");
  const [submitting, setSubmitting] = useState(false);

  const reloadEntregadores = useCallback(() => {
    void getEntregadoresList().then((res) => {
      if (res.data) setEntregadores(res.data);
    });
  }, []);

  const fetchProvas = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
    }
    const { data } = await supabase
      .from("orders")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(500);

    if (data) {
      const onlyProofs = (data as unknown as Order[]).filter((o) => isProofDeliveryOrder(o));
      const locs = activeLocalidadesRef.current;

      // Auto-detecção de região caso ainda não possua (máximo 1x por O.S. na sessão)
      if (locs.length > 0) {
        for (const ord of onlyProofs) {
          if (!ord.regiao && !ord.arquivado && !autoMatchedRegionIdsRef.current.has(ord.id)) {
            const rawAddr = ord.entrega_endereco || ord.endereco_entrega;
            if (rawAddr) {
              const matched = matchRegionAndLocalityFromAddress(rawAddr, locs);
              if (matched.regionalNome) {
                autoMatchedRegionIdsRef.current.add(ord.id);
                ord.regiao = matched.regionalNome;
                ord.regional_id = matched.regionalId;
                ord.localidade_id = matched.localidadeId;
                void updateDeliveryRegion(ord.id, {
                  regional_id: matched.regionalId,
                  localidade_id: matched.localidadeId,
                  regiao: matched.regionalNome,
                });
              }
            }
          }
        }
      }

      setProofOrders(onlyProofs);
    }
    if (!silent) {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;
    reloadEntregadores();
    void fetchRegionais().then((res) => {
      if (res.data) setRegionaisCache(res.data);
    });
    void fetchAllActiveLocalidadesForMatching().then((locs) => {
      if (locs) {
        activeLocalidadesRef.current = locs;
        setActiveLocalidades(locs);
      }
    });
    void fetchProvas();

    const channel = supabase
      .channel("provas-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, () => {
        if (realtimeTimerRef.current) {
          clearTimeout(realtimeTimerRef.current);
        }
        realtimeTimerRef.current = setTimeout(() => {
          void fetchProvas(true);
        }, 1500);
      })
      .subscribe();

    return () => {
      if (realtimeTimerRef.current) {
        clearTimeout(realtimeTimerRef.current);
      }
      void supabase.removeChannel(channel);
    };
  }, [authReady, user, fetchProvas, reloadEntregadores]);

  const driverMap = useMemo(() => {
    const map = new Map<string, string>();
    entregadores.forEach((e) => {
      const fullName = `${e.nome_completo}${e.sobrenome ? ` ${e.sobrenome}` : ""}`.trim();
      if (e.user_id) map.set(e.user_id, fullName);
      map.set(e.id, fullName);
    });
    return map;
  }, [entregadores]);

  const counts = useMemo(() => {
    const c = {
      ativas: 0,
      aguardando_envio: 0,
      em_rota_ida: 0,
      com_cliente: 0,
      aguardando_retorno: 0,
      devolvida: 0,
    };
    proofOrders.forEach((o) => {
      const stage = getProvaStage(o);
      if (stage !== "devolvida") c.ativas++;
      if (stage === "aguardando_envio" || stage === "atribuido_ida") c.aguardando_envio++;
      else if (stage === "em_rota_ida") c.em_rota_ida++;
      else if (stage === "com_cliente") c.com_cliente++;
      else if (stage === "aguardando_retorno") c.aguardando_retorno++;
      else if (stage === "devolvida") c.devolvida++;
    });
    return c;
  }, [proofOrders]);

  const filteredProvas = useMemo(() => {
    let list = proofOrders;
    if (stageFilter === "ALL") {
      list = list.filter((o) => getProvaStage(o) !== "devolvida");
    } else if (stageFilter === "aguardando_envio") {
      list = list.filter((o) => {
        const s = getProvaStage(o);
        return s === "aguardando_envio" || s === "atribuido_ida";
      });
    } else {
      list = list.filter((o) => getProvaStage(o) === stageFilter);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (o) =>
          o.titulo.toLowerCase().includes(q) ||
          o.cliente.toLowerCase().includes(q) ||
          (o.descricao || "").toLowerCase().includes(q) ||
          (o.entrega_endereco || o.endereco_entrega || "").toLowerCase().includes(q)
      );
    }
    return list;
  }, [proofOrders, stageFilter, searchQuery]);

  const handleLookupOs = async () => {
    if (!osSearch.trim()) return;
    setLookingUpOs(true);
    try {
      const found = await lookupMainOrderByOsNumber(osSearch);
      if (!found) {
        toast.info("O.S. não encontrada. Você pode preencher os dados manualmente.");
        setMatchedMainOrderId(null);
        return;
      }
      setMatchedMainOrderId(found.id);
      setFormCliente(found.cliente || "");
      setFormDescricao(found.descricao || "");
      setFormVendedor(found.vendedor || "");
      // Prioriza endereco_entrega (campo da Prova no card inicial), sem misturar se já houver
      setFormEndereco(found.endereco_entrega || found.entrega_endereco || "");
      setFormAc(found.destinatario || "");
      setFormObs(found.obs_prova || "");
      toast.success(`Dados da O.S. #${cleanOsNumber(found.titulo)} carregados!`);
    } finally {
      setLookingUpOs(false);
    }
  };

  const handleCreateProva = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!osSearch.trim() || !formCliente.trim() || !formEndereco.trim()) {
      toast.error("Informe o número da O.S., cliente e endereço da prova.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await createProvaDelivery({
        numeroOs: osSearch,
        cliente: formCliente,
        descricao: formDescricao,
        enderecoProva: formEndereco,
        destinatarioAc: formAc,
        obsProva: formObs,
        vendedor: formVendedor || null,
        tipoVeiculo: formVeiculo,
        parentOrderId: matchedMainOrderId,
        userId: user?.id,
      });
      if (!res.success) {
        toast.error(res.error || "Erro ao cadastrar prova.");
        return;
      }
      toast.success("Entrega de Prova cadastrada!");
      setNewProvaOpen(false);
      setOsSearch("");
      setMatchedMainOrderId(null);
      setFormCliente("");
      setFormDescricao("");
      setFormVendedor("");
      setFormEndereco("");
      setFormAc("");
      setFormObs("");
      void fetchProvas();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Layout
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      onAddOrder={() => {}}
      activeCount={activeOrders.length}
      archivedCount={archivedOrders.length}
      sectorName="Gestão de Provas"
      countsLoading={ordersLoading}
      permissions={permissions}
    >
      <div className="flex flex-col h-full gap-3 p-2 sm:p-4 overflow-hidden">
        {/* Cabeçalho */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-sky-500/15 text-sky-400 border border-sky-500/30">
              <FileCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-foreground">Gestão de Provas (Ida e Volta)</h1>
              <p className="text-xs text-muted-foreground">
                Logística dedicada de provas vinculadas à O.S., sem interferir nas entregas de serviços prontos
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs gap-1.5"
              onClick={() => void fetchProvas()}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
              Atualizar
            </Button>
            <Button
              size="sm"
              className="h-8 text-xs gap-1.5 bg-primary text-primary-foreground font-semibold"
              onClick={() => setNewProvaOpen(true)}
            >
              <Plus className="h-4 w-4" />
              Nova Prova
            </Button>
          </div>
        </div>

        {/* Filtros de Etapa (Ida e Volta) */}
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
          {[
            { id: "ALL", label: `Ativas (${counts.ativas})` },
            { id: "aguardando_envio", label: `Aguardando Envio (${counts.aguardando_envio})` },
            { id: "em_rota_ida", label: `Em Rota Ida (${counts.em_rota_ida})` },
            { id: "com_cliente", label: `Com o Cliente (${counts.com_cliente})` },
            { id: "aguardando_retorno", label: `Retorno / Coleta (${counts.aguardando_retorno})` },
            { id: "devolvida", label: `Devolvidas (${counts.devolvida})` },
          ].map((tab) => (
            <Button
              key={tab.id}
              type="button"
              size="sm"
              variant={stageFilter === tab.id ? "default" : "outline"}
              onClick={() => setStageFilter(tab.id as StageFilter)}
              className="h-7 text-xs whitespace-nowrap shrink-0"
            >
              {tab.label}
            </Button>
          ))}
        </div>

        {/* Cards Mobile (< md) */}
        <div className="md:hidden flex-1 overflow-y-auto space-y-2.5 pb-6">
          {loading ? (
            <div className="text-center py-10 text-muted-foreground text-xs">Carregando provas...</div>
          ) : filteredProvas.length === 0 ? (
            <div className="text-center py-10 text-muted-foreground text-xs border rounded-xl bg-card/40">
              Nenhuma prova encontrada nesta etapa.
            </div>
          ) : (
            filteredProvas.map((order) => {
              const stage = getProvaStage(order);
              const stageCfg = PROVA_STAGE_CONFIG[stage];
              return (
                <div key={`mob-prova-${order.id}`} className="rounded-xl border border-border bg-card/85 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-sm text-sky-400">
                      {order.titulo}
                    </span>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" className="cursor-pointer focus:outline-none" title="Clique para alterar etapa manualmente">
                          <Badge variant="outline" className={cn("text-[10px]", stageCfg.badgeClass)}>
                            {stageCfg.label} ▾
                          </Badge>
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="text-xs w-48">
                        <DropdownMenuLabel className="text-[10px] uppercase text-muted-foreground">
                          Alterar Etapa Manualmente:
                        </DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        {(Object.values(PROVA_STAGE_CONFIG) as Array<(typeof PROVA_STAGE_CONFIG)[ProvaStage]>).map((cfg) => (
                          <DropdownMenuItem
                            key={cfg.id}
                            onClick={async () => {
                              const r = await setProvaStageManual(order.id, cfg.id, order.tipo_entrega);
                              if (r.success) {
                                toast.success(`Etapa alterada para: ${cfg.label}`);
                                void fetchProvas(true);
                              } else {
                                toast.error(r.error || "Erro ao atualizar etapa");
                              }
                            }}
                            className="text-xs cursor-pointer flex items-center justify-between"
                          >
                            <span>{cfg.label}</span>
                            {cfg.id === stage && <CheckCircle2 className="h-3 w-3 text-emerald-400" />}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  <div>
                    <div className="font-bold text-xs uppercase truncate">{order.cliente}</div>
                    <div className="text-xs text-muted-foreground line-clamp-2">{order.descricao || "—"}</div>
                  </div>
                  <div className="text-xs">
                    <DeliveryAddressCell address={order.entrega_endereco} fallbackAddress={order.endereco_entrega} />
                  </div>
                  <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-border/60">
                    <div className="flex items-center gap-1.5">
                      <DeliveryRegionCell
                        orderId={order.id}
                        regiao={order.regiao}
                        regionalId={order.regional_id}
                        localidadeId={order.localidade_id}
                        regionaisCache={regionaisCache}
                        onRegionUpdated={(sel) => {
                          void updateDeliveryRegion(order.id, {
                            regional_id: sel.regionalId,
                            localidade_id: sel.localidadeId,
                            regiao: sel.regionalNome,
                          });
                          void fetchProvas();
                        }}
                      />
                      <DeliveryVehicleTypeCell
                        orderId={order.id}
                        tipo={order.tipo_veiculo_entrega || "moto"}
                        onTypeUpdated={(t) => {
                          void updateDeliveryVehicleType(order.id, t);
                          void fetchProvas();
                        }}
                      />
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {stage === "com_cliente" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-[11px] border-purple-500/40 text-purple-300 gap-1"
                          onClick={async () => {
                            const r = await requestProvaReturn(order.id, order.tipo_entrega);
                            if (r.success) {
                              toast.success("Retorno da prova solicitado!");
                              void fetchProvas();
                            }
                          }}
                        >
                          <RotateCcw className="h-3 w-3" />
                          Solicitar Retorno
                        </Button>
                      )}
                      {stage !== "devolvida" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-[11px] border-emerald-500/40 text-emerald-300 gap-1"
                          onClick={async () => {
                            const r = await completeProvaCycle(order.id);
                            if (r.success) {
                              toast.success("Prova marcada como Devolvida / Concluída!");
                              void fetchProvas();
                            }
                          }}
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Devolvida
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Tabela Desktop (md+) */}
        <div className="hidden md:block border rounded-lg overflow-x-auto overflow-y-auto flex-1 scrollbar-light">
          <Table className="table-fixed w-full min-w-[1400px]">
            <TableHeader>
              <TableRow className="bg-muted/50 [&>th]:px-2.5 [&>th]:py-2 [&>th]:h-9 [&>th]:text-[11px]">
                <TableHead className="w-[82px]">OS Prova</TableHead>
                <TableHead className="w-[145px]">Cliente</TableHead>
                <TableHead className="w-[195px]">Descrição</TableHead>
                <TableHead className="w-[135px]">Etapa (Ida/Volta)</TableHead>
                <TableHead className="min-w-[240px]">Endereço da Prova</TableHead>
                <TableHead className="w-[110px]">Região</TableHead>
                <TableHead className="w-[78px]">Tipo</TableHead>
                <TableHead className="w-[125px]">Entregador</TableHead>
                <TableHead className="w-[96px]">Rota</TableHead>
                <TableHead className="w-[215px] text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={10} className="text-center py-10 text-muted-foreground text-xs">
                    Carregando provas...
                  </TableCell>
                </TableRow>
              ) : filteredProvas.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="text-center py-10 text-muted-foreground text-xs">
                    Nenhuma prova encontrada nesta etapa.
                  </TableCell>
                </TableRow>
              ) : (
                filteredProvas.map((order) => {
                  const stage = getProvaStage(order);
                  const stageCfg = PROVA_STAGE_CONFIG[stage];
                  return (
                    <TableRow key={order.id} className="[&>td]:px-2.5 [&>td]:py-1.5 text-xs">
                      <TableCell className="font-mono font-bold text-sky-400">{order.titulo}</TableCell>
                      <TableCell className="truncate font-semibold" title={order.cliente}>
                        {order.cliente}
                      </TableCell>
                      <TableCell className="truncate text-muted-foreground" title={order.descricao}>
                        {order.descricao || "—"}
                      </TableCell>
                      <TableCell>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              className="cursor-pointer focus:outline-none hover:opacity-85 transition-opacity"
                              title="Clique para alterar manualmente a etapa da prova"
                            >
                              <Badge variant="outline" className={cn("text-[10px]", stageCfg.badgeClass)}>
                                {stageCfg.label} ▾
                              </Badge>
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start" className="text-xs w-48">
                            <DropdownMenuLabel className="text-[10px] uppercase text-muted-foreground">
                              Alterar Etapa Manualmente:
                            </DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            {(Object.values(PROVA_STAGE_CONFIG) as Array<(typeof PROVA_STAGE_CONFIG)[ProvaStage]>).map((cfg) => (
                              <DropdownMenuItem
                                key={cfg.id}
                                onClick={async () => {
                                  const r = await setProvaStageManual(order.id, cfg.id, order.tipo_entrega);
                                  if (r.success) {
                                    toast.success(`Etapa alterada para: ${cfg.label}`);
                                    void fetchProvas(true);
                                  } else {
                                    toast.error(r.error || "Erro ao atualizar etapa");
                                  }
                                }}
                                className="text-xs cursor-pointer flex items-center justify-between"
                              >
                                <span>{cfg.label}</span>
                                {cfg.id === stage && <CheckCircle2 className="h-3 w-3 text-emerald-400" />}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                      <TableCell>
                        <DeliveryAddressCell address={order.entrega_endereco} fallbackAddress={order.endereco_entrega} />
                      </TableCell>
                      <TableCell>
                        <DeliveryRegionCell
                          orderId={order.id}
                          regiao={order.regiao}
                          regionalId={order.regional_id}
                          localidadeId={order.localidade_id}
                          regionaisCache={regionaisCache}
                          onRegionUpdated={(sel) => {
                            void updateDeliveryRegion(order.id, {
                              regional_id: sel.regionalId,
                              localidade_id: sel.localidadeId,
                              regiao: sel.regionalNome,
                            });
                            void fetchProvas();
                          }}
                        />
                      </TableCell>
                      <TableCell>
                        <DeliveryVehicleTypeCell
                          orderId={order.id}
                          tipo={order.tipo_veiculo_entrega || "moto"}
                          onTypeUpdated={(t) => {
                            void updateDeliveryVehicleType(order.id, t);
                            void fetchProvas();
                          }}
                        />
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs gap-1"
                          onClick={() => setSelectedOrderForDriver(order)}
                        >
                          <UserPlus className="h-3 w-3" />
                          <span className="truncate max-w-[90px]">
                            {order.entregador_id ? driverMap.get(order.entregador_id) || "Atribuído" : "Atribuir"}
                          </span>
                        </Button>
                      </TableCell>
                      <TableCell>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              className="flex items-center gap-1 px-2 py-0.5 rounded border border-border bg-card hover:bg-muted text-xs font-medium cursor-pointer whitespace-nowrap"
                            >
                              {order.rota_numero ? (
                                <span className="text-primary font-bold">
                                  {order.rota_numero === "RETIRA" ? "RETIRA" : `Rota ${order.rota_numero}`}
                                </span>
                              ) : (
                                <span className="text-muted-foreground text-[11px]">+ Rota</span>
                              )}
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start" className="text-xs w-36">
                            <DropdownMenuLabel className="text-[10px] uppercase text-muted-foreground">
                              Definir Rota:
                            </DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            {ROTAS_DISPONIVEIS.map((r) => (
                              <DropdownMenuItem
                                key={r.id}
                                onClick={async () => {
                                  await assignOrderToRoute(order.id, r.id);
                                  toast.success(`Prova alocada na ${r.label}`);
                                  void fetchProvas();
                                }}
                                className="text-xs cursor-pointer"
                              >
                                {r.isRetira ? "🏬 " : "🚚 "}
                                {r.label}
                              </DropdownMenuItem>
                            ))}
                            {order.rota_numero && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  onClick={async () => {
                                    await assignOrderToRoute(order.id, null);
                                    toast.info("Prova removida da rota.");
                                    void fetchProvas();
                                  }}
                                  className="text-xs text-red-500 cursor-pointer"
                                >
                                  Remover da Rota
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          {(stage === "aguardando_envio" || stage === "atribuido_ida" || stage === "em_rota_ida") && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-[11px] border-indigo-500/40 text-indigo-300 gap-1"
                              onClick={async () => {
                                const r = await markProvaComCliente(order.id);
                                if (r.success) {
                                  toast.success("Prova marcada como Com o Cliente!");
                                  void fetchProvas();
                                }
                              }}
                              title="Marcar que a prova chegou ao cliente"
                            >
                              <ArrowRight className="h-3 w-3" />
                              Com Cliente
                            </Button>
                          )}
                          {stage === "com_cliente" && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-[11px] border-purple-500/40 text-purple-300 gap-1"
                              onClick={async () => {
                                const r = await requestProvaReturn(order.id, order.tipo_entrega);
                                if (r.success) {
                                  toast.success("Retorno solicitado! Atribua uma rota para buscar a prova.");
                                  void fetchProvas();
                                }
                              }}
                              title="Abrir coleta de retorno para buscar a prova no cliente"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Retorno
                            </Button>
                          )}
                          {stage !== "devolvida" && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-[11px] border-emerald-500/40 text-emerald-300 gap-1"
                              onClick={async () => {
                                const r = await completeProvaCycle(order.id);
                                if (r.success) {
                                  toast.success("Prova devolvida / ciclo encerrado!");
                                  void fetchProvas();
                                }
                              }}
                              title="Encerrar ciclo da prova (Devolvida)"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              Devolvida
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Modal: Cadastrar Nova Prova pelo Nº da O.S. */}
      <Dialog open={newProvaOpen} onOpenChange={setNewProvaOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold">
              <FileCheck className="h-4 w-4 text-sky-400" />
              Nova Entrega de Prova
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Informe o número da O.S. para puxar os dados e definir o endereço específico da prova.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateProva} className="space-y-3 py-1">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Número da O.S.</Label>
              <div className="flex gap-2">
                <Input
                  value={osSearch}
                  onChange={(e) => setOsSearch(e.target.value)}
                  placeholder="Ex: 73858"
                  className="h-8 text-xs font-mono"
                  required
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={handleLookupOs}
                  disabled={lookingUpOs}
                  className="h-8 text-xs gap-1 shrink-0"
                >
                  <Search className="h-3.5 w-3.5" />
                  {lookingUpOs ? "Buscando..." : "Buscar O.S."}
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Cliente</Label>
                <Input
                  value={formCliente}
                  onChange={(e) => setFormCliente(e.target.value)}
                  placeholder="Nome do cliente"
                  className="h-8 text-xs"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Tipo de Veículo</Label>
                <Select value={formVeiculo} onValueChange={(v) => setFormVeiculo(v as VeiculoCategoria)}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="moto" className="text-xs">Moto</SelectItem>
                    <SelectItem value="carro" className="text-xs">Carro</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Descrição</Label>
              <Input
                value={formDescricao}
                onChange={(e) => setFormDescricao(e.target.value)}
                placeholder="Descrição do material da prova"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Endereço da Prova</Label>
              <Input
                value={formEndereco}
                onChange={(e) => setFormEndereco(e.target.value)}
                placeholder="Endereço onde a prova deve ser entregue e recolhida"
                className="h-8 text-xs"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">A/C (Aos Cuidados)</Label>
                <Input
                  value={formAc}
                  onChange={(e) => setFormAc(e.target.value)}
                  placeholder="Quem vai avaliar a prova"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Observação da Prova</Label>
                <Input
                  value={formObs}
                  onChange={(e) => setFormObs(e.target.value)}
                  placeholder="Horário, portaria, etc."
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setNewProvaOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" size="sm" disabled={submitting}>
                {submitting ? "Salvando..." : "Cadastrar Prova"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AssignDriverModal
        open={!!selectedOrderForDriver}
        onOpenChange={(open) => !open && setSelectedOrderForDriver(null)}
        order={selectedOrderForDriver}
        onSuccess={() => {
          setSelectedOrderForDriver(null);
          void fetchProvas();
        }}
      />
    </Layout>
  );
}
