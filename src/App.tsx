import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import Index from "./pages/Index";
import AuthPage from "./pages/AuthPage";

// Code-splitting em rotas pesadas para carregamento ultra rápido do bundle inicial
const ProductionPage = lazy(() => import("./pages/ProductionPage"));
const ProducaoPage = lazy(() => import("./pages/ProducaoPage"));
const InspecaoPage = lazy(() => import("./pages/InspecaoPage"));
const ExpedicaoPage = lazy(() => import("./pages/ExpedicaoPage"));
const UserManagementPage = lazy(() => import("./pages/UserManagementPage"));
const EquipamentosPage = lazy(() => import("./pages/EquipamentosPage"));
const ApresentacaoPage = lazy(() => import("./pages/ApresentacaoPage"));
const InstitucionalPage = lazy(() => import("./pages/InstitucionalPage"));
const EmConstrucaoPage = lazy(() => import("./pages/EmConstrucaoPage"));
const EntregasPage = lazy(() => import("./pages/EntregasPage"));
const RotasPage = lazy(() => import("./pages/RotasPage"));
const EntregadoresPage = lazy(() => import("./pages/EntregadoresPage"));
const RegionaisLocalidadesPage = lazy(() => import("./pages/RegionaisLocalidadesPage"));
const EntregadorPage = lazy(() => import("./pages/EntregadorPage"));
const ProvasPage = lazy(() => import("./pages/ProvasPage"));
const ComercialPage = lazy(() => import("./pages/ComercialPage"));
const PcpPage = lazy(() => import("./pages/PcpPage"));
const NotFound = lazy(() => import("./pages/NotFound"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const MuralAlertasPage = lazy(() => import("./pages/MuralAlertasPage"));
const TutorialPage = lazy(() => import("./pages/TutorialPage"));

import { ThemeProvider } from "@/components/theme-provider";
import { AutonomousEngineMonitor } from "@/components/AutonomousEngineMonitor";
import { securityLogger, checkDomainIntegrity } from "@/lib/securityGuardian";

// Executa verificação de integridade de ambiente no carregamento
if (typeof window !== "undefined") {
  checkDomainIntegrity();
}

// Configuração de alto desempenho para o React Query: evita refetches desnecessários ao trocar de aba
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 2, // 2 minutos de cache ativo
      gcTime: 1000 * 60 * 10,   // 10 minutos de retenção em memória
      refetchOnWindowFocus: false, // Evita travamentos por refetch ao alternar janelas
      retry: 1,
    },
  },
});

function PageLoadingFallback() {
  return (
    <div className="flex min-h-[60vh] w-full items-center justify-center bg-transparent">
      <div className="flex flex-col items-center gap-3">
        <div className="h-7 w-7 rounded-full border-2 border-[#4A5C6A]/30 border-t-[#CCD0CF] animate-spin" />
        <span className="text-[11px] font-mono-tech text-muted-foreground tracking-wider uppercase">
          Carregando...
        </span>
      </div>
    </div>
  );
}

function ProtectedRoute({
  children,
  module,
  requireAdmin = false,
  requireCoordinatorOrAdmin = false,
}: {
  children: React.ReactNode;
  module?: string | string[];
  requireAdmin?: boolean;
  requireCoordinatorOrAdmin?: boolean;
}) {
  const { session, loading, hasModule, isAdmin, role } = useAuth();
  if (loading) return <div className="flex min-h-screen items-center justify-center text-muted-foreground">Carregando...</div>;
  if (!session) return <Navigate to="/login" replace />;

  // Entregador: acesso exclusivo ao painel do entregador - NÃO ENXERGA O KABAN NEM OUTROS MÓDULOS
  if (role === "entregador" && module !== "entregador") {
    return <Navigate to="/entregador" replace />;
  }

  if (requireCoordinatorOrAdmin && !isAdmin && role !== "coordenador") {
    void securityLogger.log({
      event_type: "UNAUTHORIZED_ROUTE_ACCESS",
      severity: "warning",
      details: { attempted_route: typeof window !== "undefined" ? window.location.pathname : "" },
      target_resource: "UserManagement",
    });
    return <Navigate to="/" replace />;
  }

  if (requireAdmin && !isAdmin) {
    void securityLogger.log({
      event_type: "UNAUTHORIZED_ROUTE_ACCESS",
      severity: "warning",
      details: { attempted_route: typeof window !== "undefined" ? window.location.pathname : "" },
      target_resource: "UserManagement",
    });
    return <Navigate to="/" replace />;
  }
  if (module) {
    const allowed = Array.isArray(module) ? module.some((m) => hasModule(m)) : hasModule(module);
    if (!allowed) return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

function PublicRoute({ children }: { children: React.ReactNode }) {
  const { session, loading, role } = useAuth();
  if (loading) return <div className="flex min-h-screen items-center justify-center text-muted-foreground">Carregando...</div>;
  if (session) {
    if (role === "entregador") return <Navigate to="/entregador" replace />;
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

function ProducaoRedirect() {
  const { setorVinculado } = useAuth();
  if (setorVinculado === "qualidade") {
    return <Navigate to="/qualidade" replace />;
  }
  if (setorVinculado === "ctp") {
    return <Navigate to="/ctp" replace />;
  }
  if (setorVinculado === "digital") {
    return <Navigate to="/digital" replace />;
  }
  if (setorVinculado === "inspecao") {
    return <Navigate to="/inspecao" replace />;
  }
  return <Navigate to="/" replace />;
}

const App = () => (
  <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false} themes={["light", "dark"]} storageKey="primacor-theme">
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <AuthProvider>
            <AutonomousEngineMonitor />
            <Suspense fallback={<PageLoadingFallback />}>
              <Routes>
                <Route path="/login" element={<PublicRoute><AuthPage /></PublicRoute>} />
                <Route path="/apresentacao" element={<ApresentacaoPage />} />
                <Route path="/institucional" element={<InstitucionalPage />} />
                <Route path="/" element={<ProtectedRoute><PcpPage /></ProtectedRoute>} />
                <Route path="/pre" element={<ProtectedRoute><Index /></ProtectedRoute>} />
                <Route path="/dashboard" element={<ProtectedRoute module="dashboard"><DashboardPage /></ProtectedRoute>} />
                <Route path="/arquivados" element={<ProtectedRoute module="trabalhos_concluidos"><Index /></ProtectedRoute>} />
                <Route path="/ctp" element={<ProtectedRoute module="ctp"><ProductionPage /></ProtectedRoute>} />
                <Route path="/digital" element={<ProtectedRoute module="digital"><ProductionPage /></ProtectedRoute>} />
                <Route path="/qualidade" element={<ProtectedRoute module="qualidade"><ProductionPage /></ProtectedRoute>} />
                <Route path="/producao/:departamento" element={<ProtectedRoute module="producao"><ProductionPage /></ProtectedRoute>} />
                <Route path="/producao" element={<ProtectedRoute module="producao"><ProducaoPage /></ProtectedRoute>} />
                <Route path="/inspecao" element={<ProtectedRoute module="inspecao"><InspecaoPage /></ProtectedRoute>} />
                <Route path="/expedicao" element={<ProtectedRoute module="expedicao"><ExpedicaoPage /></ProtectedRoute>} />
                <Route path="/usuarios" element={<ProtectedRoute requireCoordinatorOrAdmin><UserManagementPage /></ProtectedRoute>} />
                <Route path="/equipamentos" element={<ProtectedRoute module="cadastros"><EquipamentosPage /></ProtectedRoute>} />
                <Route path="/regionais" element={<ProtectedRoute requireCoordinatorOrAdmin><RegionaisLocalidadesPage /></ProtectedRoute>} />
                <Route path="/comercial" element={<ProtectedRoute module="comercial"><ComercialPage /></ProtectedRoute>} />
                <Route path="/pcp" element={<ProtectedRoute module="pcp"><PcpPage /></ProtectedRoute>} />
                
                <Route path="/compras" element={<ProtectedRoute module="compras"><ProductionPage /></ProtectedRoute>} />
                <Route path="/manutencao" element={<ProtectedRoute module="manutencao"><ProductionPage /></ProtectedRoute>} />
                <Route path="/entregas" element={<ProtectedRoute module="entregas"><EntregasPage /></ProtectedRoute>} />
                <Route path="/expedicao/provas" element={<ProtectedRoute module={["entregas", "expedicao", "pre_impressao", "pre"]}><ProvasPage /></ProtectedRoute>} />
                <Route path="/expedicao/rotas" element={<ProtectedRoute module="entregas"><RotasPage /></ProtectedRoute>} />
                <Route path="/expedicao/entregadores" element={<ProtectedRoute module="entregas"><EntregadoresPage /></ProtectedRoute>} />
                <Route path="/entregador" element={<ProtectedRoute module="entregador"><EntregadorPage /></ProtectedRoute>} />
                <Route path="/chat" element={<Navigate to="/" replace />} />
                <Route path="/mural" element={<ProtectedRoute module="mural"><MuralAlertasPage /></ProtectedRoute>} />
                <Route path="/tutorial" element={<TutorialPage />} />
                <Route path="/turorial" element={<Navigate to="/tutorial" replace />} />

                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </AuthProvider>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  </ThemeProvider>
);

export default App;
