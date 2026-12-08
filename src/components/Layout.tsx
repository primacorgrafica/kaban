import { ReactNode, useEffect, useState, useCallback, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { Monitor, Archive, Search, Menu, X, LogOut, BarChart3, Users, Maximize, Minimize, Truck, Megaphone, Lightbulb, Handshake, Square, PrinterCheck, Layers, ChevronDown, ShoppingCart, CircleDollarSign, AlertTriangle, Wrench, Briefcase, ShieldCheck, LucideIcon, Factory, ClipboardList, Settings, Package, KeyRound, PanelLeftClose, PanelLeftOpen, Bike, MapPin, FileCheck } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { ChangePasswordDialog } from "./ChangePasswordDialog";
import logoImg from "@/assets/logo-sidebar.png";
import { OffsetIcon } from "./icons/OffsetIcon";
import { PrimacorIcon } from "./icons/PrimacorIcon";
import { GalpaoIcon } from "./icons/GalpaoIcon";
import { Input } from "@/components/ui/input";
import { CreateOrderDialog } from "./CreateOrderDialog";
import { CreateOMDialog } from "./CreateOMDialog";
import { CreateOCDialog } from "./CreateOCDialog";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useMuralAlertas } from "@/hooks/useMuralAlertas";
import type { StatusSetorKey } from "@/types/mural";
import { ROLE_LABELS, AppRole } from "@/hooks/usePermissions";
import { useAvisos, Aviso } from "@/hooks/useAvisos";
import { NotificationBell } from "./NotificationBell";
import { AvisoPopup } from "./AvisoPopup";
import { SendAvisoDialog } from "./SendAvisoDialog";
import { supabase } from "@/integrations/supabase/client";
import { subscribeOrders } from "@/lib/realtimeManager";
import { ThemeToggle } from "./ThemeToggle";
import { CommandPalette } from "./CommandPalette";
import { SharePointStatusIndicator } from "./sharepoint/SharePointStatusIndicator";
import { OutlookStatusIndicator } from "./email/OutlookStatusIndicator";
import { Command, MessageSquare, ExternalLink, Compass } from "lucide-react";
import { Order, OrderStatus } from "@/types/order";
import { UTILITIES_CONFIG } from "@/config/utilities";
import { OrderDetailDialog } from "./OrderDetailDialog";
import { toast } from "sonner";
import { cleanOsNumber } from "@/lib/orderRelationsService";
import { MuralHeaderBanner } from "./mural/MuralHeaderBanner";
import {
  syncPendingInspecaoPhotosToSharePoint,
  syncPendingProtocolsToSharePoint,
} from "@/lib/sharepointService";

interface LayoutProps {
  children: ReactNode;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onAddOrder: (data: any) => Promise<any> | any;
  activeCount: number;
  archivedCount: number;
  sectorName?: string;
  countsLoading?: boolean;
  permissions: {
    canCreateOS: boolean;
    canAccessDashboard: boolean;
    canAccessComercial?: boolean;
    canArchive: boolean;
    canManageUsers: boolean;
    canManageEntregadores?: boolean;
    isViewOnly: boolean;
  };
}

// Cache em memória para transição instantânea de rotas (zero delay nos badges)
let cachedDeptCounts: Record<string, number> | null = null;

export function Layout({ children, searchQuery, onSearchChange, onAddOrder, activeCount, archivedCount, sectorName, countsLoading = false, permissions }: LayoutProps) {
  const location = useLocation();
  const { signOut, user, role, isAdmin, authReady, hasModule, canAccessSector, setorVinculado } = useAuth();
  const { activeStatusBySector } = useMuralAlertas();

  const currentStatusSectorKey: StatusSetorKey | null =
    location.pathname.startsWith("/pre")
      ? "pre_impressao"
      : location.pathname.startsWith("/digital")
      ? "digital"
      : location.pathname.startsWith("/producao")
      ? "producao"
      : location.pathname.startsWith("/expedicao")
      ? "expedicao"
      : null;

  const activeSectorAlert = currentStatusSectorKey ? activeStatusBySector[currentStatusSectorKey] : undefined;
  const mainSectorAlertBg =
    activeSectorAlert?.nivel === "vermelho"
      ? "bg-red-600/20"
      : activeSectorAlert?.nivel === "amarelo"
      ? "bg-amber-500/20"
      : "";
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    return localStorage.getItem("primacor_sidebar_collapsed") === "true";
  });

  const toggleSidebarCollapse = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem("primacor_sidebar_collapsed", String(next));
      return next;
    });
  };
  const userRoleLabel = role ? (ROLE_LABELS[role as AppRole] || role) : (isAdmin ? "Administrador" : "Usuário");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [sendDialogOpen, setSendDialogOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [viewingAviso, setViewingAviso] = useState<Aviso | null>(null);
  const [deptCounts, setDeptCounts] = useState<Record<string, number>>(() => cachedDeptCounts || {});
  const [deptCountsLoaded, setDeptCountsLoaded] = useState(() => !!cachedDeptCounts);
  const [cadastrosOpen, setCadastrosOpen] = useState(false);
  const [expedicaoOpen, setExpedicaoOpen] = useState(false);
  const [utilidadesOpen, setUtilidadesOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [inspectOrder, setInspectOrder] = useState<Order | null>(null);
  const avisoSessionStartedAt = useRef(Date.now());
  const { activeAlerts } = useMuralAlertas();

  const handleUpdateInspectOrder = async (id: string, data: Partial<Order>) => {
    const { error } = await supabase.from("orders").update({ ...data, atualizado_por: user?.id || null }).eq("id", id);
    if (error) {
      toast.error("Erro ao atualizar O.S.");
    } else {
      toast.success("O.S. atualizada!");
      setInspectOrder((prev) => (prev ? { ...prev, ...data } : null));
    }
  };

  const handleMoveInspectOrder = async (id: string, status: OrderStatus) => {
    const { error } = await supabase.from("orders").update({ status, atualizado_por: user?.id || null }).eq("id", id);
    if (error) {
      toast.error("Erro ao alterar status da O.S.");
    } else {
      toast.success("Status atualizado!");
      setInspectOrder((prev) => (prev ? { ...prev, status } : null));
    }
  };

  const fetchDeptCounts = useCallback(async () => {
    // Se a aba estiver oculta/minimizada, não sobrecarrega o banco de dados
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return;
    }

    const NON_PRODUCTION_SECTORS = ["faturamento", "compras", "manutencao", "provas"];
    const [prodResult, preResult] = await Promise.all([
      supabase
        .from("orders")
        .select("setor, setor_status, titulo")
        .not("setor", "is", null)
        .neq("setor", "desenvolvimento")
        .eq("arquivado", false)
        .neq("setor_status", "saida"),
      supabase
        .from("orders")
        .select("status, titulo, setor")
        .or("setor.is.null,setor.eq.desenvolvimento")
        .eq("arquivado", false)
        .neq("status", "arquivo_liberado"),
    ]);

    if (prodResult.error || preResult.error) {
      console.error("Erro ao carregar contadores da sidebar:", prodResult.error || preResult.error);
      return;
    }

    const counts: Record<string, number> = {};
    if (prodResult.data) {
      // For production sectors, count distinct titulo; for non-production, count all rows
      const sectorTitulos: Record<string, Set<string>> = {};
      prodResult.data.forEach((row: { setor: string | null; titulo: string }) => {
        if (row.setor) {
          if (NON_PRODUCTION_SECTORS.includes(row.setor)) {
            counts[row.setor] = (counts[row.setor] || 0) + 1;
          } else {
            if (!sectorTitulos[row.setor]) sectorTitulos[row.setor] = new Set();
            sectorTitulos[row.setor].add(row.titulo);
          }
        }
      });
      Object.entries(sectorTitulos).forEach(([setor, titulos]) => {
        counts[setor] = titulos.size;
      });
      // Contagem estrita de O.S. enviadas para o setor 'producao' na fila de entrada
      const producaoEntradaRows = prodResult.data.filter(
        (row: any) =>
          (row.setor || "").toLowerCase() === "producao" &&
          (row.setor_status === "entrada" || !row.setor_status)
      );
      counts["producao_entrada"] = producaoEntradaRows.length;
    }
    // Pre-impressão: count distinct titulo (exclude sub-orders)
    if (preResult.data) {
      const preTitulos = new Set(preResult.data.map((row: { titulo: string }) => row.titulo));
      counts["pre_impressao"] = preTitulos.size;
    } else {
      counts["pre_impressao"] = 0;
    }
    cachedDeptCounts = counts;
    setDeptCounts(counts);
    setDeptCountsLoaded(true);
  }, [authReady, user]);

  useEffect(() => {
    if (!authReady || !user) {
      return;
    }

    void fetchDeptCounts();

    // Debounce inteligente de 3 segundos: agrupa múltiplos eventos de Realtime em 1 única chamada
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedFetch = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void fetchDeptCounts();
      }, 3000);
    };

    const unsub = subscribeOrders(debouncedFetch);
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      unsub();
    };
  }, [authReady, user, fetchDeptCounts]);

  const { avisos, naoLidos, lidos, loading: avisosLoading, marcarComoLido, marcarTodosComoLidos, limparAvisos, enviarAviso } = useAvisos();

  // Exibe apenas avisos recebidos nesta sessão do Layout. A leitura é persistida
  // assim que o popup abre para que uma troca de rota não possa reabri-lo.
  const shownKey = user ? `avisos_exibidos_${user.id}` : null;
  useEffect(() => {
    if (avisosLoading || !shownKey || viewingAviso) return;
    let shown: string[] = [];
    try {
      shown = JSON.parse(localStorage.getItem(shownKey) || "[]");
    } catch { shown = []; }
    const next = naoLidos.find((a) => (
      !shown.includes(a.id)
      && new Date(a.created_at).getTime() >= avisoSessionStartedAt.current
      // E-mails recebidos não devem abrir popup modal (conforme solicitado pelo operador: ícone no card/coluna)
      && !a.titulo.toLowerCase().includes("resposta do cliente")
      && !a.titulo.toLowerCase().includes("resposta por e-mail")
    ));
    if (next) {
      localStorage.setItem(shownKey, JSON.stringify([...shown, next.id].slice(-200)));
      setViewingAviso(next);
      void marcarComoLido(next.id);
    }
  }, [naoLidos, avisosLoading, shownKey, viewingAviso, marcarComoLido]);


  const handleDismissAviso = () => {
    setViewingAviso(null);
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsFullscreen(true));
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false));
    }
  };

  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, []);

  // Sincronização corporativa em segundo plano de fotos e protocolos com o SharePoint
  useEffect(() => {
    if (!authReady || !user) return;
    const runBackgroundSync = () => {
      void syncPendingInspecaoPhotosToSharePoint(false).catch(() => {});
      void syncPendingProtocolsToSharePoint(false).catch(() => {});
    };

    const initialTimer = setTimeout(runBackgroundSync, 4000);
    const interval = setInterval(runBackgroundSync, 45000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [authReady, user]);

  const canAccessGestaoEntregas = isAdmin || role === "coordenador" || permissions.canAccessDashboard;

  // Novo Fluxo Unificado Primacor:
  // 1. CHAT
  // 2. COMERCIAL
  // 3. PAINEL
  // 4. PRÉ-IMPRESSÃO
  // 5. QUALIDADE
  // 6. EXPEDIÇÃO
  // Menus laterais configurados na ordem solicitada:
  // 1. CHAT
  // 2. COMERCIAL
  // 3. PAINEL (PCP)
  // 4. PRÉ-IMPRESSÃO
  // 5. CTP
  // 6. DIGITAL
  // 7. PRODUÇÃO (Fila de Entrada em Tabela)
  // 8. EXPEDIÇÃO
  // 9. GESTÃO DE ENTREGAS
  // 10. COMPRAS
  // 11. QUALIDADE
  // 12. MANUTENÇÃO
  const canManageExpedicaoArea =
    isAdmin ||
    role === "coordenador" ||
    permissions.canManageEntregadores ||
    hasModule("expedicao") ||
    hasModule("entregas") ||
    hasModule("gestao_entregas") ||
    setorVinculado?.toLowerCase() === "expedicao";

  const navItemsPrimary = [
    // 1. COMERCIAL
    ...(hasModule("comercial") ? [{ to: "/comercial", label: "Comercial", icon: Briefcase }] : []),
    // 3. Painel
    ...(hasModule("pcp") ? [{ to: "/pcp", label: "Painel", icon: ClipboardList }] : []),
    // 4. PRÉ-IMPRESSÃO & GESTÃO DE PROVAS
    ...(canAccessSector("pre_impressao") ? [{ to: "/pre", label: "Pré-Impressão", icon: Monitor, count: deptCountsLoaded ? (deptCounts["pre_impressao"] ?? 0) : undefined }] : []),
    ...((canAccessSector("pre_impressao") || canManageExpedicaoArea) ? [{ to: "/expedicao/provas", label: "Gestão de Provas", icon: FileCheck, count: deptCountsLoaded && (deptCounts["provas"] ?? 0) > 0 ? deptCounts["provas"] : undefined }] : []),
    // 5. CTP
    ...(canAccessSector("ctp") ? [{ to: "/ctp", label: "CTP", icon: Layers, count: deptCountsLoaded ? (deptCounts["ctp"] ?? 0) : undefined }] : []),
    // 6. DIGITAL
    ...(canAccessSector("digital") ? [{ to: "/digital", label: "Digital", icon: PrinterCheck, count: deptCountsLoaded ? (deptCounts["digital"] ?? 0) : undefined }] : []),
    // 7. PRODUÇÃO (Fila de Entrada em Tabela)
    ...(canAccessSector("producao") ? [{ to: "/producao", label: "Produção", icon: Factory, count: deptCountsLoaded ? (deptCounts["producao_entrada"] ?? 0) : undefined }] : []),
    // 8. INSPEÇÃO (Posicionada ANTES de Expedição)
    ...(hasModule("inspecao") || canAccessSector("inspecao") ? [{ to: "/inspecao", label: "Inspeção", icon: ShieldCheck, count: deptCountsLoaded ? (deptCounts["inspecao"] ?? 0) : undefined }] : []),
    // 9. COMPRAS
    ...(hasModule("compras") ? [{ to: "/compras", label: "Compras", icon: ShoppingCart, count: deptCountsLoaded ? (deptCounts["compras"] ?? 0) : undefined }] : []),
    // 10. QUALIDADE
    ...(canAccessSector("qualidade") ? [{ to: "/qualidade", label: "Qualidade", icon: Search, count: deptCountsLoaded ? (deptCounts["qualidade"] ?? 0) : undefined }] : []),
    // 11. MANUTENÇÃO
    ...(hasModule("manutencao") ? [{ to: "/manutencao", label: "Manutenção", icon: Wrench, count: deptCountsLoaded ? (deptCounts["manutencao"] ?? 0) : undefined }] : []),
  ];

  const expedicaoItems = [
    { to: "/entregas", label: "Gestão de Entregas", icon: Package },
    { to: "/expedicao/rotas", label: "Rotas", icon: Layers },
    ...(canManageExpedicaoArea
      ? [{ to: "/expedicao/entregadores", label: "Cadastro de Entregadores", icon: Bike }]
      : []),
  ];

  const isExpedicaoActive =
    expedicaoItems.some((i) => location.pathname === i.to) || location.pathname === "/expedicao";

  const handleExpedicaoClick = () => {
    if (sidebarCollapsed) {
      setSidebarCollapsed(false);
      localStorage.setItem("primacor_sidebar_collapsed", "false");
      setExpedicaoOpen(true);
    } else {
      setExpedicaoOpen(!expedicaoOpen);
    }
  };

  // Menus após Utilidades:
  // 14. O.S. CONCLUÍDAS
  // 15. DASHBOARD
  const navItemsSecondary = [
    ...(hasModule("trabalhos_concluidos") ? [{ to: "/arquivados", label: "O.S. Concluídas", icon: Archive, count: countsLoading ? undefined : archivedCount }] : []),
    ...(hasModule("dashboard") ? [{ to: "/dashboard", label: "Dashboard", icon: BarChart3 }] : []),
  ];

  const cadastrosItems = [
    ...(isAdmin || role === "coordenador" ? [{ to: "/usuarios", label: isAdmin ? "Usuários" : "Avatares e Equipe", icon: Users }] : []),
    { to: "/equipamentos", label: "Equipamentos", icon: Settings },
    ...(isAdmin || role === "coordenador" ? [{ to: "/regionais", label: "Regionais e Localidades", icon: MapPin }] : []),
  ];

  const isCadastrosActive = cadastrosItems.some(i => location.pathname === i.to);

  const handleCadastrosClick = () => {
    if (sidebarCollapsed) {
      setSidebarCollapsed(false);
      localStorage.setItem("primacor_sidebar_collapsed", "false");
      setCadastrosOpen(true);
    } else {
      setCadastrosOpen(!cadastrosOpen);
    }
  };

  const handleUtilidadesClick = () => {
    if (sidebarCollapsed) {
      setSidebarCollapsed(false);
      localStorage.setItem("primacor_sidebar_collapsed", "false");
      setUtilidadesOpen(true);
    } else {
      setUtilidadesOpen(!utilidadesOpen);
    }
  };

  const renderNavLink = (item: { to: string; label: string; icon: any; count?: number }) => {
    const isActive = location.pathname === item.to || 
      (item.to === "/qualidade" && location.pathname === "/producao/qualidade") ||
      (item.to === "/ctp" && location.pathname === "/producao/ctp") ||
      (item.to === "/digital" && location.pathname === "/producao/digital");
    return (
      <Link
        key={item.to}
        to={item.to}
        onClick={() => setSidebarOpen(false)}
        title={sidebarCollapsed ? `${item.label}${item.count !== undefined ? ` (${item.count})` : ""}` : undefined}
        className={`relative flex items-center ${
          sidebarCollapsed ? "justify-center px-2" : "gap-2.5 px-3"
        } py-2 rounded-xl text-sm transition-all duration-150 group ${
          isActive
            ? "text-sidebar-primary font-semibold"
            : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
        }`}
      >
        {isActive && (
          <motion.div
            layoutId="sidebar-active-pill"
            className="absolute inset-0 rounded-xl bg-[#253745] border border-[#4A5C6A]/60 shadow-xs"
            transition={{ type: "spring", stiffness: 380, damping: 30 }}
          />
        )}
        <item.icon className="h-4 w-4 shrink-0 relative z-10 transition-transform group-hover:scale-110" />
        <AnimatePresence>
          {!sidebarCollapsed && (
            <motion.span
              initial={{ opacity: 0, width: 0 }}
              animate={{ opacity: 1, width: "auto" }}
              exit={{ opacity: 0, width: 0 }}
              transition={{ duration: 0.15 }}
              className="relative z-10 truncate font-medium flex-1 overflow-hidden ml-0.5"
            >
              {item.label}
            </motion.span>
          )}
        </AnimatePresence>
        {item.count !== undefined && (
          <span
            className={`relative z-10 font-pcp font-bold ${
              sidebarCollapsed
                ? "absolute top-1 right-1 text-[9px] w-4 h-4 rounded-full flex items-center justify-center font-bold tracking-tight"
                : "ml-auto text-xs px-2 py-0.5 rounded-full font-bold tracking-tight"
            } ${isActive ? "bg-[#CCD0CF] text-[#06141B] font-bold shadow-xs" : "bg-[#253745]/70 text-[#9BA8AB]"}`}
          >
            {item.count}
          </span>
        )}
      </Link>
    );
  };

  useEffect(() => {
    if (isCadastrosActive) setCadastrosOpen(true);
  }, [isCadastrosActive]);

  useEffect(() => {
    if (isExpedicaoActive) setExpedicaoOpen(true);
  }, [isExpedicaoActive]);

  return (
    <div className="flex h-[100dvh] lg:h-screen overflow-hidden">
      {sidebarOpen && (
        <div className="fixed inset-0 bg-foreground/20 backdrop-blur-sm z-40 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      <motion.aside
        initial={false}
        animate={{
          width: isFullscreen ? 0 : sidebarCollapsed ? 72 : 256,
        }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className={`fixed lg:static inset-y-0 left-0 z-50 flex-col text-sidebar-foreground border-r border-sidebar-border/60 shrink-0 select-none overflow-hidden max-lg:!w-72 max-lg:!max-w-[85vw] ${
          isFullscreen ? "hidden" : "flex"
        } ${sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}
        style={{ background: "var(--gradient-sidebar)" }}
      >
        <div
          className={`py-5 border-b border-[#253745]/80 bg-gradient-to-b from-[#06141B] to-[#11212D] text-[#CCD0CF] relative flex items-center transition-all ${
            sidebarCollapsed ? "justify-center px-2" : "justify-between px-4"
          }`}
        >
          <button
            className="lg:hidden absolute top-3 right-3 p-2 text-[#9BA8AB] hover:text-[#CCD0CF] transition-colors rounded-lg hover:bg-white/5"
            onClick={() => setSidebarOpen(false)}
            aria-label="Fechar menu"
          >
            <X className="h-5 w-5" />
          </button>
          
          <div className={`flex items-center ${sidebarCollapsed ? "justify-center" : "gap-2"} overflow-hidden`}>
            {sidebarCollapsed ? (
              <button
                type="button"
                onClick={toggleSidebarCollapse}
                className="w-10 h-10 rounded-xl bg-[#253745]/80 border border-[#4A5C6A]/60 flex items-center justify-center font-extrabold font-mono-tech text-[#CCD0CF] cursor-pointer shadow-xs hover:scale-105 hover:bg-[#253745] transition-all"
                title="Expandir barra lateral"
              >
                P
              </button>
            ) : (
              <div className="flex items-center py-1">
                <img
                  src={logoImg}
                  alt="Primacor Gráfica"
                  className="w-52 sm:w-56 h-auto max-h-24 sm:max-h-28 object-contain filter drop-shadow-md transition-transform duration-200"
                />
              </div>
            )}
          </div>

          {!sidebarCollapsed && (
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleSidebarCollapse}
              className="hidden lg:flex h-7 w-7 text-[#9BA8AB] hover:text-[#CCD0CF] hover:bg-[#253745]/60 rounded-lg transition-colors"
              title="Recolher menu lateral"
            >
              <PanelLeftClose className="h-4 w-4" />
            </Button>
          )}
        </div>


        <nav className={`flex-1 ${sidebarCollapsed ? "px-2" : "px-3"} py-2 space-y-1 overflow-y-auto scrollbar-none`}>
          {navItemsPrimary.map(renderNavLink)}

          {/* Expedição — 3 Áreas: Gestão de Entregas, Rotas e Cadastro de Entregadores */}
          {(isAdmin || hasModule("expedicao") || hasModule("entregas")) && (
            <div>
              <button
                onClick={handleExpedicaoClick}
                title={sidebarCollapsed ? "Expedição" : undefined}
                className={`relative flex items-center ${
                  sidebarCollapsed ? "justify-center px-2" : "gap-2.5 px-3"
                } py-2 rounded-xl text-sm transition-all duration-150 w-full ${
                  isExpedicaoActive && !expedicaoOpen
                    ? "bg-sidebar-primary/15 text-sidebar-primary font-medium"
                    : "text-sidebar-foreground/75 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                }`}
              >
                <Truck className="h-4 w-4 shrink-0" />
                {!sidebarCollapsed && (
                  <>
                    <span className="truncate flex-1 text-left font-medium">Expedição</span>
                    {deptCountsLoaded && deptCounts["expedicao"] !== undefined && (
                      <span className="text-xs px-2 py-0.5 rounded-full font-bold tracking-tight bg-[#253745]/70 text-[#9BA8AB]">
                        {deptCounts["expedicao"]}
                      </span>
                    )}
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${expedicaoOpen ? "rotate-180" : ""}`} />
                  </>
                )}
              </button>
              {expedicaoOpen && !sidebarCollapsed && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  className="pl-3 space-y-1 mt-1"
                >
                  {expedicaoItems.map(renderNavLink)}
                </motion.div>
              )}
            </div>
          )}

          {/* 13. Utilidades - Menu com sub-menus e botões para links externos */}
          {(isAdmin || hasModule("utilidades")) && (
            <div>
            <button
              onClick={handleUtilidadesClick}
              title={sidebarCollapsed ? "Utilidades" : undefined}
              className={`relative flex items-center ${
                sidebarCollapsed ? "justify-center px-2" : "gap-2.5 px-3"
              } py-2 rounded-xl text-sm transition-all duration-150 w-full ${
                utilidadesOpen
                  ? "bg-sidebar-primary/15 text-sidebar-primary font-medium"
                  : "text-sidebar-foreground/75 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
              }`}
            >
              <Compass className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && (
                <>
                  <span className="truncate flex-1 text-left font-medium">Utilidades</span>
                  <ChevronDown className={`ml-auto h-3.5 w-3.5 transition-transform duration-200 ${utilidadesOpen ? "rotate-180" : ""}`} />
                </>
              )}
            </button>
            {utilidadesOpen && !sidebarCollapsed && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="pl-3 space-y-2 mt-1 py-1"
              >
                {UTILITIES_CONFIG.map((submenu) => (
                  <div key={submenu.id} className="space-y-0.5">
                    {submenu.title && (
                      <div className="px-3 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-sidebar-foreground/40 font-mono-tech flex items-center justify-between">
                        <span>{submenu.title}</span>
                      </div>
                    )}
                    {submenu.links.map((link) => (
                      <a
                        key={link.id}
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground transition-all duration-150 group"
                        title={link.description || link.label}
                      >
                        <ExternalLink className="h-3.5 w-3.5 text-[#9BA8AB] group-hover:text-[#CCD0CF] group-hover:scale-110 transition-all shrink-0" />
                        <span className="truncate flex-1 font-medium">{link.label}</span>
                        {link.badge && (
                          <span className="text-[9px] px-1.5 py-0.2 rounded bg-[#253745] text-[#CCD0CF] border border-[#4A5C6A]/60">
                            {link.badge}
                          </span>
                        )}
                      </a>
                    ))}
                  </div>
                ))}
              </motion.div>
            )}
          </div>
          )}

          {/* 14. O.S Concluídas & Dashboard */}
          {navItemsSecondary.map(renderNavLink)}

          {/* Cadastros - collapsible group */}
          {(isAdmin || hasModule("cadastros")) && (
            <div>
              <button
                onClick={handleCadastrosClick}
                title={sidebarCollapsed ? "Cadastros" : undefined}
                className={`relative flex items-center ${
                  sidebarCollapsed ? "justify-center px-2" : "gap-2.5 px-3"
                } py-2 rounded-xl text-sm transition-all duration-150 w-full ${
                  isCadastrosActive && !cadastrosOpen
                    ? "bg-sidebar-primary/15 text-sidebar-primary font-medium"
                    : "text-sidebar-foreground/75 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                }`}
              >
                <ClipboardList className="h-4 w-4 shrink-0" />
                {!sidebarCollapsed && (
                  <>
                    <span className="truncate flex-1 text-left font-medium">Cadastros</span>
                    <ChevronDown className={`ml-auto h-3.5 w-3.5 transition-transform duration-200 ${cadastrosOpen ? "rotate-180" : ""}`} />
                  </>
                )}
              </button>
              {cadastrosOpen && !sidebarCollapsed && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  className="pl-3 space-y-1 mt-1"
                >
                  {cadastrosItems.map(renderNavLink)}
                </motion.div>
              )}
            </div>
          )}

          {/* ÚLTIMO ITEM DO MENU LATERAL: MURAL DE ALERTAS */}
          {(isAdmin || role === "coordenador" || role === "rh" || hasModule("mural") || hasModule("mural_alertas")) &&
            renderNavLink({
              to: "/mural",
              label: "Mural de Alertas",
              icon: Megaphone,
              count: activeAlerts.length > 0 ? activeAlerts.length : undefined,
            })
          }
        </nav>

        <div className={`p-3 border-t border-sidebar-border/60 bg-sidebar-background/60 ${sidebarCollapsed ? "flex flex-col items-center gap-2" : ""}`}>
          {sidebarCollapsed ? (
            <>
              <button
                type="button"
                className="w-10 h-10 rounded-xl bg-card border border-border flex items-center justify-center text-xs font-bold text-primary cursor-pointer hover:border-[#9BA8AB]/50 shadow-xs transition-colors"
                title={`${user?.email} (${userRoleLabel})`}
                onClick={toggleSidebarCollapse}
              >
                {user?.email?.charAt(0).toUpperCase() || "U"}
              </button>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-rose-500 hover:bg-rose-500/10 rounded-xl"
                onClick={signOut}
                title="Sair do sistema"
              >
                <LogOut className="h-4 w-4" />
              </Button>
            </>
          ) : (
            <>
              <div className="px-3 py-2 mb-2 rounded-xl bg-card border border-border shadow-xs">
                <div className="text-[11px] text-foreground font-medium truncate flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shadow-[0_0_6px_#10b981]" />
                  {user?.email}
                </div>
                <div className="text-[10px] text-[#9BA8AB] font-mono-tech mt-0.5 uppercase tracking-wider font-semibold">
                  {userRoleLabel}
                </div>
              </div>
              {isAdmin && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start text-muted-foreground hover:text-foreground hover:bg-sidebar-accent mb-1 rounded-lg text-xs"
                  onClick={() => setSendDialogOpen(true)}
                >
                  <Megaphone className="h-3.5 w-3.5 mr-2 text-amber-500 dark:text-amber-400" /> Enviar Aviso
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start text-muted-foreground hover:text-foreground hover:bg-sidebar-accent mb-1 rounded-lg text-xs"
                onClick={() => setChangePasswordOpen(true)}
              >
                <KeyRound className="h-3.5 w-3.5 mr-2 text-primary" /> Alterar senha
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start text-rose-600 dark:text-rose-400 hover:text-rose-700 dark:hover:text-rose-300 hover:bg-rose-500/10 rounded-lg text-xs"
                onClick={signOut}
              >
                <LogOut className="h-3.5 w-3.5 mr-2 text-rose-600 dark:text-rose-400" /> Sair
              </Button>
            </>
          )}
          <ChangePasswordDialog open={changePasswordOpen} onOpenChange={setChangePasswordOpen} />
        </div>
      </motion.aside>

      <div className="flex-1 flex flex-col min-w-0 bg-background text-foreground relative">
        {/* Ambient background refraction glow for deep glassmorphism across the entire app */}
        <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden select-none">
          <div className="absolute -top-32 left-1/4 h-[460px] w-[460px] rounded-full bg-[#253745]/25 dark:bg-[#11212D]/80 blur-[130px] opacity-70" />
          <div className="absolute top-1/3 right-6 h-[420px] w-[420px] rounded-full bg-[#4A5C6A]/20 dark:bg-[#253745]/35 blur-[120px] opacity-65" />
          <div className="absolute -bottom-24 left-10 h-[400px] w-[400px] rounded-full bg-[#9BA8AB]/15 dark:bg-[#06141B]/70 blur-[110px] opacity-50" />
        </div>

        <header className="min-h-14 py-1.5 lg:py-0 lg:h-14 border-b border-border/80 bg-card/80 backdrop-blur-2xl flex flex-wrap items-center justify-between gap-2 px-2.5 sm:px-4 lg:justify-start lg:gap-3 flex-shrink-0 z-10 shadow-xs dark:shadow-[0_4px_24px_rgba(6,20,27,0.4)]">
          <button
            className="lg:hidden p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-card border border-border text-foreground hover:bg-muted shrink-0 transition-colors"
            onClick={() => setSidebarOpen(true)}
            aria-label="Abrir menu lateral"
          >
            <Menu className="h-4 w-4" />
          </button>

          <Button
            variant="ghost"
            size="icon"
            onClick={toggleSidebarCollapse}
            className="hidden lg:flex h-9 w-9 text-muted-foreground hover:text-foreground hover:bg-muted rounded-xl transition-all border border-border/60"
            title={sidebarCollapsed ? "Expandir menu lateral" : "Recolher menu lateral"}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </Button>
          <div className="relative flex-1 min-w-0 sm:max-w-sm lg:max-w-sm order-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Buscar O.S., cliente ou processo..."
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              className="pl-9 pr-2 sm:pr-16 lg:pr-16 h-9 bg-muted/50 border-input text-foreground placeholder:text-muted-foreground text-xs focus:border-primary focus:ring-1 focus:ring-primary/40 rounded-xl transition-all"
            />
            <button
              onClick={() => setCommandPaletteOpen(true)}
              className="hidden lg:inline-flex items-center gap-0.5 absolute right-2 top-1/2 -translate-y-1/2 text-[10px] bg-card text-muted-foreground hover:text-foreground px-1.5 py-0.5 rounded border border-border font-mono-tech transition-colors shadow-xs"
              title="Abrir busca global rápida (Ctrl+K)"
            >
              Ctrl+K
            </button>
          </div>
          {sectorName && (() => {
            const sectorIconMap: Record<string, LucideIcon> = {
              "Qualidade": Search,
              "CTP": Layers,
              "Digital": PrinterCheck,
              "Expedição": Truck,
              "Compras": ShoppingCart,
              "Manutenção": Wrench,
            };
            const SectorIcon = sectorIconMap[sectorName];
            return (
              <span className="hidden sm:flex items-center gap-2 text-sm font-bold text-foreground px-3 py-1 rounded-xl bg-card border border-border order-1 shadow-xs">
                {SectorIcon && <SectorIcon className="h-4 w-4 text-primary" />}
                <span className="tracking-wide uppercase font-mono-tech text-xs">{sectorName}</span>
              </span>
            );
          })()}
          {/* Alerta do Dia do Mural (Exibição Global no Topo - Conforme print de referência) */}
          <MuralHeaderBanner />
          <div className="flex items-center gap-1 sm:gap-2 lg:gap-2 ml-auto order-2 shrink-0">
            <div className="hidden sm:inline-flex items-center gap-1.5">
              {(isAdmin || role === "coordenador") && <SharePointStatusIndicator />}
              {(isAdmin || role === "coordenador" || Boolean(typeof window !== "undefined" && localStorage.getItem("kaban_msal_user_info"))) && <OutlookStatusIndicator />}
            </div>
            <ThemeToggle />
            <NotificationBell
              avisos={avisos}
              naoLidos={naoLidos}
              lidos={lidos}
              onRead={marcarComoLido}
              onMarkAllRead={marcarTodosComoLidos}
              onClear={limparAvisos}
              onViewAviso={(aviso) => setViewingAviso(aviso)}
            />
            {permissions.canCreateOS && location.pathname !== "/faturamento" && location.pathname !== "/comercial" && location.pathname !== "/manutencao" && location.pathname !== "/compras" && location.pathname !== "/entregas" && location.pathname !== "/pcp" && (
              <CreateOrderDialog onAdd={onAddOrder} />
            )}
            {permissions.canCreateOS && location.pathname === "/manutencao" && (
              <CreateOMDialog />
            )}
            {permissions.canCreateOS && location.pathname === "/compras" && (
              <CreateOCDialog />
            )}
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleFullscreen}
              className="hidden lg:flex h-9 w-9 text-muted-foreground hover:text-foreground"
              title={isFullscreen ? "Sair da tela inteira" : "Tela inteira"}
            >
              {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
            </Button>
          </div>
        </header>
        <main className={`flex-1 overflow-x-clip overflow-y-auto p-2 sm:p-4 transition-colors duration-300 ${mainSectorAlertBg}`}>{children}</main>
      </div>

      {/* Aviso popup */}
      <AvisoPopup aviso={viewingAviso} onDismiss={handleDismissAviso} />

      {/* Send aviso dialog (admin only) */}
      <SendAvisoDialog open={sendDialogOpen} onOpenChange={setSendDialogOpen} onSend={enviarAviso} />

      {/* Global Command Palette (Ctrl+K) */}
      <CommandPalette
        open={commandPaletteOpen}
        onOpenChange={setCommandPaletteOpen}
        onSelectOrder={(order) => setInspectOrder(order)}
      />

      {/* Modal Centralizado de Detalhes da O.S. (idêntico ao de abrir na coluna) */}
      <OrderDetailDialog
        order={inspectOrder}
        open={!!inspectOrder}
        onOpenChange={(open) => !open && setInspectOrder(null)}
        onUpdate={handleUpdateInspectOrder}
        onDuplicate={async (order) => {
          const osRef = cleanOsNumber(order.titulo) || order.titulo?.replace(/\D/g, "") || "";
          const input = window.prompt(
            `Duplicar serviço de: ${order.cliente || "Cliente"}\n` +
            `O.S. de referência: #${osRef}\n\n` +
            `Informe o NOVO NÚMERO DA O.S. (somente dígitos):`
          );
          if (!input) return; // cancelou
          const cleanNewOs = input.replace(/\D/g, "");
          if (!cleanNewOs) {
            toast.error("Informe um número de O.S. válido para a duplicata.");
            return;
          }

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

          const { id, created_at, updated_at, ...rest } = order;
          const { data, error } = await supabase.from("orders").insert({
            ...rest,
            titulo: cleanNewOs,
            criado_por: user?.id || null,
          }).select().single();
          if (error) {
            toast.error("Erro ao duplicar O.S.: " + error.message);
          } else {
            toast.success(`O.S. #${cleanNewOs} criada com sucesso!`);
            if (data) setInspectOrder(data as Order);
          }
        }}
        onArchive={async (id) => {
          await supabase.from("orders").update({ arquivado: true, atualizado_por: user?.id || null }).eq("id", id);
          toast.success("O.S. movida para O.S. Concluídas.");
          setInspectOrder(null);
        }}
        onDelete={async (id) => {
          try {
            const { data: rpcData, error: rpcError } = await supabase.rpc("delete_order_cascade" as any, {
              p_order_id: id,
            });
            if (!rpcError && rpcData && (rpcData as any)?.success) {
              toast.success("O.S. excluída com sucesso.");
              setInspectOrder(null);
              return;
            }
          } catch {
            // fallback
          }
          const { data: deletedRows, error } = await supabase.from("orders").delete().eq("id", id).select("id");
          if (error) {
            toast.error("Erro ao excluir: " + (error.message || "Acesso negado"));
          } else if (!deletedRows || deletedRows.length === 0) {
            toast.error("Não foi possível excluir a OS (bloqueio de permissão RLS no Supabase).");
          } else {
            toast.success("O.S. excluída.");
            setInspectOrder(null);
          }
        }}
        onSendToProduction={async (id, dept, machine) => {
          await supabase.from("orders").update({
            setor: dept,
            setor_status: "entrada",
            maquina: machine || null,
            atualizado_por: user?.id || null,
          }).eq("id", id);
          toast.success("O.S. enviada para produção!");
          setInspectOrder(null);
        }}
        onSendToInspecao={async (id) => {
          await supabase.from("orders").update({
            setor: "inspecao",
            setor_status: "entrada",
            maquina: null,
            atualizado_por: user?.id || null,
            prioridade_producao: false,
          }).eq("id", id);
          toast.success("O.S. enviada para Inspeção!");
          setInspectOrder(null);
        }}
        onSendToExpedicao={async (id) => {
          await supabase.from("orders").update({
            setor: "expedicao",
            setor_status: "entrada",
            atualizado_por: user?.id || null,
          }).eq("id", id);
          toast.success("O.S. enviada para expedição!");
          setInspectOrder(null);
        }}
      />
    </div>
  );
}
