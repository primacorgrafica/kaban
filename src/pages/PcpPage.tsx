import { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import { useMuralAlertas } from "@/hooks/useMuralAlertas";
import { useRnc } from "@/hooks/useRnc";
import { supabase } from "@/integrations/supabase/client";
import { format, parseISO, isToday } from "date-fns";
import { ptBR } from "date-fns/locale";
import { subscribeOrders, subscribeOrdersIncremental } from "@/lib/realtimeManager";
import {
  Tv, Maximize2, Minimize2, Volume2, VolumeX, Clock,
  CheckCircle2, Layers, RefreshCw,
  AlertTriangle, Zap, Monitor, Factory, Truck, Link2, Sparkles,
  Search, X, ArrowRight, MapPin, RotateCcw, Archive, User, HardHat
} from "lucide-react";
import { FireworksOverlay } from "@/components/pcp/FireworksOverlay";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Order } from "@/types/order";
import { OrderDetailDialog } from "@/components/OrderDetailDialog";
import { getOrderRevision } from "@/lib/orderRevision";
import { searchOrdersGlobally, getOrderLocationInfo } from "@/lib/globalOrderSearch";
import { formatVendedorNome } from "@/lib/vendedores";
import { sortAndFilterProcessos, getProcessoCor } from "@/lib/processos";
import { toast } from "sonner";
import logoSidebar from "@/assets/logo-sidebar.png";
import logoLight from "@/assets/logo.png";
import mascoteImg from "@/assets/mascote.png";
import { getEffectiveOsAnterior } from "@/lib/orderAnterior";
import { getPosicaoFromCache } from "@/lib/csvPosicaoImporter";
import { syncExpedicaoCsvFromSharePoint } from "@/lib/expedicaoCsvSync";
import { cleanOsNumber, getEffectiveRelatedOrders } from "@/lib/orderRelationsService";
import { isProofDeliveryOrder, getProvaStage, PROVA_STAGE_CONFIG, type ProvaStage } from "@/lib/provasService";
import { isManualDeliveryDemand } from "@/lib/deliveryService";

interface LiberadaEntry {
  order_id: string;
  titulo: string;
  cliente: string;
  descricao: string;
  vendedor: string | null;
  chegou_em: string;
  urgente?: boolean;
  os_anterior?: string | null;
  related_orders_count?: number;
}

interface EmitidaEntry {
  order_id: string;
  titulo: string;
  cliente: string;
  descricao: string;
  vendedor: string | null;
  created_at: string;
  urgente?: boolean;
  os_anterior?: string | null;
  related_orders_count?: number;
}

interface ExpedicaoEntry {
  order_id: string;
  titulo: string;
  cliente: string;
  descricao: string;
  vendedor: string | null;
  chegou_em: string;
  display_date?: string;
  display_time?: string;
  urgente?: boolean;
  os_anterior?: string | null;
  related_orders_count?: number;
  status_entrega?: string | null;
  entregue_para?: string | null;
  setor_status?: string | null;
  entrega_data_limite?: string | null;
  previsao_cliente?: string | null;
  is_today?: boolean;
}

interface ProvaEmailEntry {
  order_id: string;
  titulo: string;
  cliente: string;
  descricao: string;
  vendedor: string | null;
  enviado_em: string;
  urgente?: boolean;
  os_anterior?: string | null;
  prova_email?: boolean;
}

interface ProvaDigitalEntry {
  order_id: string;
  titulo: string;
  cliente: string;
  descricao: string;
  vendedor: string | null;
  stage: ProvaStage;
  updated_at: string;
  urgente?: boolean;
}

function parseFlexiblePcpDate(raw?: string | null): { date: Date; hasExplicitTime: boolean } | null {
  const s = (raw || "").trim();
  if (!s) return null;

  // Formato brasileiro DD/MM/YYYY (com ou sem hora após espaço ou '-')
  const brMatch = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[\s-]+(\d{1,2}):(\d{2}))?/);
  if (brMatch) {
    const [, dd, mm, yyyy, hh, min] = brMatch;
    const d = new Date(
      Number(yyyy),
      Number(mm) - 1,
      Number(dd),
      hh ? Number(hh) : 12,
      min ? Number(min) : 0,
      0
    );
    if (!isNaN(d.getTime())) return { date: d, hasExplicitTime: Boolean(hh && min) };
  }

  // Formato ISO YYYY-MM-DD...
  const isoDateOnly = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateOnly) {
    const [, yyyy, mm, dd] = isoDateOnly;
    const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd), 12, 0, 0);
    if (!isNaN(d.getTime())) return { date: d, hasExplicitTime: false };
  }

  try {
    const d = parseISO(s);
    if (!isNaN(d.getTime())) {
      const hasExplicitTime = !(d.getHours() === 18 && d.getMinutes() === 0 && d.getSeconds() === 0);
      return { date: d, hasExplicitTime };
    }
  } catch {
    // ignore
  }
  return null;
}

function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function cleanOsTitle(titulo: string): string {
  if (!titulo) return "";
  return titulo.replace(/^O\.?S\.?[\s._-]*/i, "").trim() || titulo;
}

function formatPcpDate(dateStr: string | null | undefined, onlyTime = false): string {
  if (!dateStr) return "—";
  try {
    const d = typeof dateStr === "string" ? parseISO(dateStr) : new Date(dateStr);
    if (isNaN(d.getTime())) return "—";
    return onlyTime ? format(d, "HH:mm") : format(d, "dd/MM HH:mm");
  } catch {
    return "—";
  }
}

function formatPcpDateOnly(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  try {
    const d = typeof dateStr === "string" ? parseISO(dateStr) : new Date(dateStr);
    if (isNaN(d.getTime())) return "—";
    return format(d, "dd/MM");
  } catch {
    return "—";
  }
}

export interface SectorFlowCounts {
  digital: number;
  preImpressao: number;
  producao: number;
  expedicao: number;
}

export function computePcpSectorCounts(orders: Array<{
  id?: string;
  titulo?: string | null;
  setor?: string | null;
  setor_status?: string | null;
  status?: string | null;
  arquivado?: boolean | null;
  tipo_entrega?: string[] | null;
  tipo_trabalho?: string | null;
}>): SectorFlowCounts {
  const NON_PRODUCTION_SECTORS = ["faturamento", "compras", "manutencao", "provas"];

  const digitalTitulos = new Set<string>();
  const preTitulos = new Set<string>();
  const prodTitulos = new Set<string>();
  const expTitulos = new Set<string>();

  orders.forEach((row) => {
    if (row.arquivado) return;
    if (isManualDeliveryDemand(row)) return;
    const titulo = (row.titulo || "").trim().toUpperCase();
    if (!titulo) return;

    const setor = row.setor;
    const setorStatus = row.setor_status;
    const status = row.status;

    // 0. Digital: ordens ativas no setor digital (não finalizadas na saída)
    const isDigital = setor === "digital" && setorStatus !== "saida";

    // 1. Pré-Impressão (Entrada + Preparação)
    const isPre =
      (!setor && (status === "fila_de_entrada" || status === "preparando_arquivo")) ||
      ((setor === "desenvolvimento" || setor === "pre_impressao") &&
        (setorStatus === "entrada" || setorStatus === "preparacao"));

    // 2. Expedição: ordem ativa na expedição (não finalizada na saída)
    const isExp = setor === "expedicao" && setorStatus !== "saida";

    // 3. Produção: ordem liberada ou em setores produtivos (CTP, Digital, Produção, Qualidade)
    const isProd =
      !isExp &&
      !isPre &&
      (!setor || !NON_PRODUCTION_SECTORS.includes(setor)) &&
      (status === "arquivo_liberado" || (setor && setor !== "desenvolvimento" && setor !== "pre_impressao")) &&
      setorStatus !== "saida";

    if (isDigital) digitalTitulos.add(titulo);
    if (isPre) preTitulos.add(titulo);
    if (isProd) prodTitulos.add(titulo);
    if (isExp) expTitulos.add(titulo);
  });

  return {
    digital: digitalTitulos.size,
    preImpressao: preTitulos.size,
    producao: prodTitulos.size,
    expedicao: expTitulos.size,
  };
}

// Chime sintetizado via Web Audio API (som de alta fidelidade sem arquivos externos)
function playTvChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15); // A5
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch {}
}

// Gerenciamento e seleção contínua de vozes femininas em português do Brasil
let cachedPtVoices: SpeechSynthesisVoice[] = [];

function loadPtVoices() {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const allVoices = window.speechSynthesis.getVoices() || [];
  cachedPtVoices = allVoices.filter((v) => {
    const l = (v.lang || "").toLowerCase();
    return l.startsWith("pt") || l.includes("pt-br") || l.includes("pt_br");
  });
}

if (typeof window !== "undefined" && "speechSynthesis" in window) {
  loadPtVoices();
  window.speechSynthesis.onvoiceschanged = () => {
    loadPtVoices();
  };
}

function getFemaleVoice(): SpeechSynthesisVoice | null {
  if (cachedPtVoices.length === 0) {
    loadPtVoices();
  }
  if (cachedPtVoices.length === 0) return null;

  const femaleKeywords = [
    "francisca", "brenda", "thalita", "maria", "luciana", "elza",
    "giovanna", "leila", "leticia", "manuela", "yara", "joana",
    "alice", "heloisa", "google português do brasil", "google", "female", "mulher"
  ];

  for (const kw of femaleKeywords) {
    const match = cachedPtVoices.find((v) => v.name.toLowerCase().includes(kw));
    if (match) return match;
  }

  const maleKeywords = ["daniel", "antonio", "donato", "fabiano", "humberto", "julio", "nicolau", "valerio", "male", "homem"];
  const nonMale = cachedPtVoices.find((v) => {
    const n = v.name.toLowerCase();
    return !maleKeywords.some((m) => n.includes(m));
  });
  if (nonMale) return nonMale;

  return cachedPtVoices[0] || null;
}

function playFemaleVoice(text: string) {
  try {
    playTvChime();

    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

    window.speechSynthesis.cancel();

    const voice = getFemaleVoice();
    const isMaleName = voice && ["daniel", "antonio", "donato", "fabiano", "humberto", "julio", "nicolau", "valerio", "male", "homem"].some((m) => voice.name.toLowerCase().includes(m));

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "pt-BR";
    utterance.volume = 1.0;
    utterance.rate = 1.55;

    if (voice && !isMaleName) {
      utterance.voice = voice;
      utterance.pitch = 1.0;
    } else {
      if (voice) utterance.voice = voice;
      utterance.pitch = 1.35;
    }

    setTimeout(() => {
      window.speechSynthesis.speak(utterance);
    }, 280);
  } catch (err) {
    console.warn("[Voz PCP] Erro ao reproduzir locução:", err);
  }
}

function speakOsLiberada(titulo: string) {
  const cleanNumber = titulo.replace(/^O\.?S\.?[\s._-]*/i, "").trim();
  const frase = cleanNumber
    ? `Atenção: Ordem de serviço número ${cleanNumber} foi liberada para produção.`
    : `Atenção: Ordem de serviço ${titulo} foi liberada para produção.`;
  playFemaleVoice(frase);
}

export default function PcpPage() {
  const navigate = useNavigate();
  const { user, authReady, canAccessSector, isAdmin } = useAuth();
  const permissions = usePermissions();
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [globalSearchResults, setGlobalSearchResults] = useState<Order[]>([]);
  const [globalSearchLoading, setGlobalSearchLoading] = useState(false);
  const [searchViewMode, setSearchViewMode] = useState<"global" | "columns">("global");
  const [inspectOrder, setInspectOrder] = useState<Order | null>(null);
  const [liberadas, setLiberadas] = useState<LiberadaEntry[]>([]);
  const [emitidas, setEmitidas] = useState<EmitidaEntry[]>([]);
  const [expedicao, setExpedicao] = useState<ExpedicaoEntry[]>([]);
  const [provasEmail, setProvasEmail] = useState<ProvaEmailEntry[]>([]);
  const [provasDigitais, setProvasDigitais] = useState<ProvaDigitalEntry[]>([]);
  const [emitidasTab, setEmitidasTab] = useState<"hoje" | "anteriores">("hoje");
  const [liberadasTab, setLiberadasTab] = useState<"hoje" | "anteriores">("hoje");
  const [provasEmailTab, setProvasEmailTab] = useState<"hoje" | "anteriores">("hoje");
  const [provasDigitaisTab, setProvasDigitaisTab] = useState<"hoje" | "anteriores">("hoje");
  const [expedicaoTab, setExpedicaoTab] = useState<"hoje" | "anteriores">("hoje");
  const [fireworksEnabled, setFireworksEnabled] = useState(() => {
    const saved = localStorage.getItem("primacor_pcp_fireworks_enabled");
    return saved === null ? true : saved === "true";
  });
  const handleToggleFireworks = () => {
    setFireworksEnabled((prev) => {
      const next = !prev;
      localStorage.setItem("primacor_pcp_fireworks_enabled", String(next));
      return next;
    });
  };
  const [sectorCounts, setSectorCounts] = useState<SectorFlowCounts & { loading: boolean }>({
    digital: 0,
    preImpressao: 0,
    producao: 0,
    expedicao: 0,
    loading: true,
  });

  const { activeStatusBySector } = useMuralAlertas();
  const { ocorrencias: rncOcorrencias } = useRnc();
  const activeNcs = useMemo(
    () => rncOcorrencias.filter((o) => !o.arquivado && (o.etapa === "entrada" || o.etapa === "analise")),
    [rncOcorrencias]
  );

  const getSectorBoxBorderClass = (setorKey: "pre_impressao" | "digital" | "producao" | "expedicao") => {
    const st = activeStatusBySector[setorKey];
    if (st?.nivel === "vermelho") {
      return "border-red-500 ring-1 ring-red-500/70 shadow-[0_0_12px_rgba(239,68,68,0.25)]";
    }
    if (st?.nivel === "amarelo") {
      return "border-amber-400 ring-1 ring-amber-400/70 shadow-[0_0_12px_rgba(251,191,36,0.25)]";
    }
    return "border-border dark:border-[#4A5C6A]/60";
  };

  // TV Mode States
  const [isTvMode, setIsTvMode] = useState(() => {
    return localStorage.getItem("primacor_pcp_tv_mode") === "true";
  });

  // Som e Voz com persistência e Ref
  const [soundEnabled, setSoundEnabled] = useState(() => {
    return localStorage.getItem("primacor_pcp_sound_enabled") === "true";
  });
  const soundEnabledRef = useRef(soundEnabled);
  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const announcedOrderIdsRef = useRef<Set<string>>(new Set());
  const [mobileTab, setMobileTab] = useState<"todas" | "emitidas" | "liberadas" | "expedicao">("emitidas");

  // Relógio ao vivo atualizado a cada segundo
  const [currentTime, setCurrentTime] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Notificação de último evento em tempo real
  const [lastEventAlert, setLastEventAlert] = useState<{ text: string; time: string; type: "liberada" | "emitida" } | null>(null);
  const knownLiberadaIdsRef = useRef<Set<string> | null>(null);

  const toggleTvMode = () => {
    const next = !isTvMode;
    setIsTvMode(next);
    localStorage.setItem("primacor_pcp_tv_mode", String(next));
    if (next && !document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else if (!next && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  };

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    soundEnabledRef.current = next;
    localStorage.setItem("primacor_pcp_sound_enabled", String(next));
    if (next) {
      playTvChime();
      const recent = liberadas.find((d) => {
        const diffMs = Date.now() - new Date(d.chegou_em).getTime();
        return diffMs < 15 * 60 * 1000 && !announcedOrderIdsRef.current.has(d.order_id);
      });
      if (recent) {
        announcedOrderIdsRef.current.add(recent.order_id);
        setTimeout(() => {
          speakOsLiberada(recent.titulo);
        }, 600);
      }
    } else {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    }
  };

  const fetchLiberadas = async () => {
    const since = new Date();
    since.setDate(since.getDate() - 14);
    since.setHours(0, 0, 0, 0);
    const sinceISO = since.toISOString();

    const [statusRes, sectorRes, activePreRes, activeEmbRes] = await Promise.all([
      supabase
        .from("order_status_history")
        .select("order_id, created_at")
        .eq("status_novo", "arquivo_liberado")
        .gte("created_at", sinceISO),
      supabase
        .from("sector_history")
        .select("order_id, setor_anterior, setor_novo, setor_status_novo, created_at")
        .or("setor_status_novo.eq.saida,setor_anterior.eq.desenvolvimento")
        .gte("created_at", sinceISO),
      supabase
        .from("orders")
        .select("id, created_at")
        .eq("status", "arquivo_liberado")
        .eq("arquivado", false),
      supabase
        .from("orders")
        .select("id, created_at")
        .eq("setor", "desenvolvimento")
        .eq("setor_status", "saida")
        .eq("arquivado", false),
    ]);

    const ids = new Set<string>();
    (statusRes.data || []).forEach((r: any) => ids.add(r.order_id));
    (sectorRes.data || []).forEach((r: any) => ids.add(r.order_id));
    (activePreRes.data || []).forEach((r: any) => ids.add(r.id));
    (activeEmbRes.data || []).forEach((r: any) => ids.add(r.id));

    if (ids.size === 0) { setLiberadas([]); return; }

    const { data: ordersData } = await supabase
      .from("orders")
      .select("id, titulo, cliente, descricao, vendedor, status, setor, setor_status, urgente, urgente_impressao, urgente_acabamento, urgente_expedicao, tipo_trabalho, tipo_entrega, os_anterior, observacao")
      .in("id", Array.from(ids));

    const map = new Map<string, { titulo: string; cliente: string; descricao: string; vendedor: string | null; urgente?: boolean; os_anterior?: string | null; related_orders_count?: number }>();
    const stateMap = new Map<string, any>();
    (ordersData || []).forEach((o: any) => {
      if (isManualDeliveryDemand(o)) return;
      const isUrg = !!(o.urgente || o.urgente_impressao || o.urgente_acabamento || o.urgente_expedicao);
      map.set(o.id, {
        titulo: o.titulo,
        cliente: o.cliente,
        descricao: o.descricao,
        vendedor: o.vendedor,
        urgente: isUrg,
        os_anterior: getEffectiveOsAnterior(o) || null,
        related_orders_count: getEffectiveRelatedOrders(o).length,
      });
      stateMap.set(o.id, o);
    });

    const isLiberada = (id: string) => {
      const o = stateMap.get(id);
      if (!o) return false;
      if (o.status === "arquivo_liberado") return true;
      if (o.setor === "desenvolvimento" && o.setor_status === "saida") return true;
      if (o.setor && o.setor !== "desenvolvimento") return true;
      return false;
    };

    const entries: LiberadaEntry[] = [];
    (statusRes.data || []).forEach((r: any) => {
      const m = isLiberada(r.order_id) ? map.get(r.order_id) : undefined;
      if (m) entries.push({ order_id: r.order_id, ...m, chegou_em: r.created_at });
    });
    (sectorRes.data || []).forEach((r: any) => {
      const m = map.get(r.order_id);
      if (m && isLiberada(r.order_id)) entries.push({ order_id: r.order_id, ...m, chegou_em: r.created_at });
    });
    (activePreRes.data || []).forEach((r: any) => {
      const m = map.get(r.id);
      if (m) entries.push({ order_id: r.id, ...m, chegou_em: r.created_at });
    });
    (activeEmbRes.data || []).forEach((r: any) => {
      const m = map.get(r.id);
      if (m) entries.push({ order_id: r.id, ...m, chegou_em: r.created_at });
    });

    const latestByKey = new Map<string, LiberadaEntry>();
    for (const e of entries) {
      const key = (e.titulo || "").trim().toUpperCase() || e.order_id;
      const prev = latestByKey.get(key);
      if (!prev || e.chegou_em > prev.chegou_em) latestByKey.set(key, e);
    }
    const deduped = Array.from(latestByKey.values());
    deduped.sort((a, b) => b.chegou_em.localeCompare(a.chegou_em));

    if (knownLiberadaIdsRef.current === null) {
      knownLiberadaIdsRef.current = new Set(deduped.map((d) => d.order_id));
      const recemLiberada = deduped.find((d) => {
        const diffMs = Date.now() - new Date(d.chegou_em).getTime();
        return diffMs < 15 * 60 * 1000;
      });
      if (recemLiberada && soundEnabledRef.current && !announcedOrderIdsRef.current.has(recemLiberada.order_id)) {
        announcedOrderIdsRef.current.add(recemLiberada.order_id);
        speakOsLiberada(recemLiberada.titulo);
      }
    } else {
      const recemLiberadas = deduped.filter((d) => !knownLiberadaIdsRef.current!.has(d.order_id));
      if (recemLiberadas.length > 0) {
        const newlyLiberada = recemLiberadas[0];
        setLastEventAlert({
          text: `O.S. ${cleanOsTitle(newlyLiberada.titulo)} liberada para Produção! (${newlyLiberada.cliente})`,
          time: format(new Date(), "HH:mm:ss"),
          type: "liberada"
        });
        if (soundEnabledRef.current && !announcedOrderIdsRef.current.has(newlyLiberada.order_id)) {
          announcedOrderIdsRef.current.add(newlyLiberada.order_id);
          speakOsLiberada(newlyLiberada.titulo);
        }
      }
      knownLiberadaIdsRef.current = new Set(deduped.map((d) => d.order_id));
    }

    setLiberadas(deduped);
    setLoading(false);
  };

  const fetchLiberadasRef = useRef<() => Promise<void>>();
  fetchLiberadasRef.current = fetchLiberadas;

  const fetchEmitidas = async () => {
    const since = new Date();
    since.setDate(since.getDate() - 14);
    since.setHours(0, 0, 0, 0);
    const { data } = await supabase
      .from("orders")
      .select("id, titulo, cliente, descricao, vendedor, created_at, om_numero, oc_numero, nc_numero, setor, parent_order_id, urgente, urgente_impressao, urgente_acabamento, urgente_expedicao, tipo_trabalho, tipo_entrega, os_anterior, observacao")
      .is("parent_order_id", null)
      .gte("created_at", since.toISOString())
      .order("created_at", { ascending: false });

    if (!data) { setEmitidas([]); return; }
    const filtered = (data as any[]).filter(o =>
      !o.om_numero &&
      !o.oc_numero &&
      !o.nc_numero &&
      !o.parent_order_id &&
      !isManualDeliveryDemand(o)
    );
    const mapped: EmitidaEntry[] = filtered.map((o: any) => ({
      order_id: o.id,
      titulo: o.titulo,
      cliente: o.cliente,
      descricao: o.descricao,
      vendedor: o.vendedor,
      created_at: o.created_at,
      urgente: !!(o.urgente || o.urgente_impressao || o.urgente_acabamento || o.urgente_expedicao),
      os_anterior: getEffectiveOsAnterior(o) || null,
      related_orders_count: getEffectiveRelatedOrders(o).length,
    }));

    const byId = new Map<string, EmitidaEntry>();
    for (const e of mapped) {
      const key = (e.titulo || "").trim().toUpperCase() || e.order_id;
      const prev = byId.get(key);
      if (!prev || e.created_at > prev.created_at) byId.set(key, e);
    }
    const deduped = Array.from(byId.values());
    deduped.sort((a, b) => b.created_at.localeCompare(a.created_at));
    setEmitidas(deduped);
    setLoading(false);
  };

  const fetchExpedicao = async () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayISO = today.toISOString();

    // Busca TODAS as ordens ativas (paginado de 1000 em 1000) + entregues hoje (mesmo arquivadas)
    // para que nenhuma O.S. com data de entrega / Previsão Cliente de HOJE fique de fora.
    const activeRows: any[] = [];
    const pageSize = 1000;
    let from = 0;

    while (true) {
      const { data, error } = await (supabase.from("orders") as any)
        .select(
          "id, titulo, cliente, descricao, vendedor, created_at, updated_at, setor, setor_status, arquivado, urgente, urgente_impressao, urgente_acabamento, urgente_expedicao, tipo_trabalho, os_anterior, observacao, status_entrega, entregue_em, data_chegada_entrega, data_saida_entrega, entregue_para, entregue_por, tipo_entrega, entrega_data_limite, previsao_cliente, om_numero, oc_numero, nc_numero, parent_order_id"
        )
        .eq("arquivado", false)
        .order("created_at", { ascending: false })
        .range(from, from + pageSize - 1);

      if (error) {
        if (error.message?.includes("column") || error.code === "42703" || error.code === "PGRST204") {
          const fb = await (supabase.from("orders") as any)
            .select(
              "id, titulo, cliente, descricao, vendedor, created_at, updated_at, setor, setor_status, arquivado, urgente, urgente_impressao, urgente_acabamento, urgente_expedicao, tipo_trabalho, os_anterior, observacao, status_entrega, entregue_em, data_chegada_entrega, data_saida_entrega, entregue_para, entregue_por, tipo_entrega, entrega_data_limite, om_numero, oc_numero, nc_numero, parent_order_id"
            )
            .eq("arquivado", false)
            .order("created_at", { ascending: false })
            .range(from, from + pageSize - 1);
          if (fb.data) activeRows.push(...fb.data);
          if (!fb.data || fb.data.length < pageSize) break;
          from += pageSize;
          continue;
        }
        break;
      }

      if (data) activeRows.push(...data);
      if (!data || data.length < pageSize) break;
      from += pageSize;
    }

    // Inclui também ordens arquivadas cuja entrega ocorreu HOJE
    const { data: deliveredTodayData } = await (supabase.from("orders") as any)
      .select(
        "id, titulo, cliente, descricao, vendedor, created_at, updated_at, setor, setor_status, arquivado, urgente, urgente_impressao, urgente_acabamento, urgente_expedicao, tipo_trabalho, os_anterior, observacao, status_entrega, entregue_em, data_chegada_entrega, data_saida_entrega, entregue_para, entregue_por, tipo_entrega, entrega_data_limite, om_numero, oc_numero, nc_numero, parent_order_id"
      )
      .eq("arquivado", true)
      .gte("entregue_em", todayISO);

    const orderMap = new Map<string, any>();
    activeRows.forEach((o: any) => orderMap.set(o.id, o));
    (deliveredTodayData || []).forEach((o: any) => orderMap.set(o.id, o));

    const entries: ExpedicaoEntry[] = [];
    orderMap.forEach((o: any) => {
      // Exclui sub-ordens, inserções manuais da expedição e setores internos que não representam entrega
      if (o.om_numero || o.oc_numero || o.nc_numero) return;
      if (isManualDeliveryDemand(o)) return;
      if (o.setor === "faturamento" || o.setor === "qualidade" || o.setor === "ctp" || o.setor === "digital" || o.setor === "provas") return;
      if (isProofDeliveryOrder(o)) return;
      if (o.parent_order_id) return;

      const isUrg = !!(o.urgente || o.urgente_impressao || o.urgente_acabamento || o.urgente_expedicao);
      const isDelivered =
        o.status_entrega === "entregue" ||
        !!o.entregue_em ||
        (o.setor === "expedicao" && (o.setor_status === "saida" || o.arquivado));

      const cleanNum = cleanOsNumber(o.titulo);
      const cachedPos = getPosicaoFromCache(o.id, cleanNum);
      const rawPrevisao = o.previsao_cliente || cachedPos?.previsaoCliente || null;

      const parsedEntrega = parseFlexiblePcpDate(o.entrega_data_limite);
      const parsedPrevisao = parseFlexiblePcpDate(rawPrevisao);
      const parsedEntregueEm = o.entregue_em ? parseFlexiblePcpDate(o.entregue_em) : null;

      // Usa entrega_data_limite como fonte principal (igual à rota /entregas);
      // só recorre a previsao_cliente se entrega_data_limite estiver vazia.
      const effectiveDelivery = parsedEntrega || parsedPrevisao;
      const isDeliveryToday = Boolean(effectiveDelivery && isSameDay(effectiveDelivery.date, today));
      const isDeliveredToday = Boolean(parsedEntregueEm && isSameDay(parsedEntregueEm.date, today));
      const isPastDue = Boolean(
        effectiveDelivery &&
        !isSameDay(effectiveDelivery.date, today) &&
        effectiveDelivery.date < today &&
        !isDelivered
      );

      if (!isDeliveryToday && !isDeliveredToday && !isPastDue) {
        return;
      }

      const bestDate =
        parsedEntregueEm?.date ||
        effectiveDelivery?.date ||
        today;

      const displayDate = format(effectiveDelivery?.date || parsedEntregueEm?.date || today, "dd/MM");
      let displayTime = "—";
      if (isDeliveredToday && parsedEntregueEm) {
        displayTime = format(parsedEntregueEm.date, "HH:mm");
      } else if (parsedEntrega?.hasExplicitTime) {
        displayTime = format(parsedEntrega.date, "HH:mm");
      } else if (parsedPrevisao?.hasExplicitTime) {
        displayTime = format(parsedPrevisao.date, "HH:mm");
      }

      entries.push({
        order_id: o.id,
        titulo: o.titulo,
        cliente: o.cliente,
        descricao: o.descricao,
        vendedor: o.vendedor,
        chegou_em: bestDate.toISOString(),
        display_date: displayDate,
        display_time: displayTime,
        urgente: isUrg,
        os_anterior: getEffectiveOsAnterior(o) || null,
        related_orders_count: getEffectiveRelatedOrders(o).length,
        status_entrega: isDelivered ? "entregue" : (o.status_entrega || null),
        entregue_para: o.entregue_para || null,
        setor_status: o.setor_status || null,
        entrega_data_limite: o.entrega_data_limite || null,
        previsao_cliente: rawPrevisao,
        is_today: isDeliveryToday || isDeliveredToday,
      });
    });

    const latestByKey = new Map<string, ExpedicaoEntry>();
    for (const e of entries) {
      const key = cleanOsNumber(e.titulo) || (e.titulo || "").trim().toUpperCase() || e.order_id;
      const prev = latestByKey.get(key);
      if (!prev || (e.status_entrega === "entregue" && prev.status_entrega !== "entregue")) {
        latestByKey.set(key, e);
      }
    }

    const deduped = Array.from(latestByKey.values());
    // Ordena: pendentes no topo (urgentes primeiro), depois por número de OS decrescente
    deduped.sort((a, b) => {
      if (a.urgente && !b.urgente) return -1;
      if (!a.urgente && b.urgente) return 1;
      return b.titulo.localeCompare(a.titulo, undefined, { numeric: true });
    });
    setExpedicao(deduped);
  };

  const fetchExpedicaoRef = useRef<() => Promise<void>>();
  fetchExpedicaoRef.current = fetchExpedicao;

  const fetchProvasPanel = async () => {
    try {
      const selectCols =
        "id, titulo, cliente, descricao, vendedor, status, setor, setor_status, status_entrega, tipo_entrega, prova_email, prova_digital, arquivado, urgente, urgente_impressao, urgente_acabamento, urgente_expedicao, os_anterior, observacao, parent_order_id, om_numero, oc_numero, nc_numero, created_at, updated_at";

      const [emailRes, digitalRes] = await Promise.all([
        (supabase.from("orders") as any)
          .select(selectCols)
          .eq("arquivado", false)
          .or("status.eq.aguardando_aprovacao,setor_status.eq.aguardando_aprovacao")
          .order("updated_at", { ascending: false }),
        (supabase.from("orders") as any)
          .select(selectCols)
          .eq("arquivado", false)
          .or("setor.eq.provas,titulo.ilike.P%")
          .order("updated_at", { ascending: false }),
      ]);

      if (emailRes.error) {
        console.error("[PCP] Erro na query de provas por e-mail:", emailRes.error);
      }
      if (digitalRes.error) {
        console.error("[PCP] Erro na query de provas digitais:", digitalRes.error);
      }

      const emailOrders = ((emailRes.data || []) as any[]).filter(
        (o) =>
          !o.om_numero &&
          !o.oc_numero &&
          !o.nc_numero &&
          !o.parent_order_id &&
          (!o.setor || o.setor === "pre_impressao" || o.setor === "desenvolvimento") &&
          (o.status === "aguardando_aprovacao" || o.setor_status === "aguardando_aprovacao")
      );

      const emailOrderIds = emailOrders.map((o) => o.id);
      const approvalTimeMap = new Map<string, string>();
      if (emailOrderIds.length > 0) {
        const { data: histRows } = await supabase
          .from("order_history")
          .select("order_id, created_at")
          .in("order_id", emailOrderIds)
          .eq("status_novo", "aguardando_aprovacao")
          .order("created_at", { ascending: false });

        if (histRows) {
          for (const h of histRows as any[]) {
            if (!approvalTimeMap.has(h.order_id)) {
              approvalTimeMap.set(h.order_id, h.created_at);
            }
          }
        }
      }

      const mappedEmail: ProvaEmailEntry[] = emailOrders.map((o) => ({
        order_id: o.id,
        titulo: o.titulo,
        cliente: o.cliente,
        descricao: o.descricao || "",
        vendedor: o.vendedor || null,
        enviado_em: approvalTimeMap.get(o.id) || o.updated_at || o.created_at,
        urgente: !!(o.urgente || o.urgente_impressao || o.urgente_acabamento || o.urgente_expedicao),
        os_anterior: getEffectiveOsAnterior(o) || null,
        prova_email: Boolean(o.prova_email),
      }));
      mappedEmail.sort((a, b) => b.enviado_em.localeCompare(a.enviado_em));
      setProvasEmail(mappedEmail);

      const digitalProofs = ((digitalRes.data || []) as any[])
        .filter((o) => isProofDeliveryOrder(o))
        .map((o): ProvaDigitalEntry => ({
          order_id: o.id,
          titulo: o.titulo,
          cliente: o.cliente,
          descricao: o.descricao || "",
          vendedor: o.vendedor || null,
          stage: getProvaStage(o),
          updated_at: o.updated_at || o.created_at,
          urgente: !!(o.urgente || o.urgente_impressao || o.urgente_acabamento || o.urgente_expedicao),
        }))
        .filter((p) => p.stage !== "devolvida");

      digitalProofs.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      setProvasDigitais(digitalProofs);
    } catch (err) {
      console.error("[PCP] Erro ao carregar posicionamento de provas:", err);
    }
  };

  const fetchProvasPanelRef = useRef<() => Promise<void>>();
  fetchProvasPanelRef.current = fetchProvasPanel;

  useEffect(() => {
    // Força re-leitura do CSV ao abrir o Painel limpando o cache de modificação.
    // Isso garante que o arquivo mais recente do SharePoint seja sempre lido
    // sem depender de mudança de lastModifiedDateTime.
    if (typeof window !== "undefined") {
      localStorage.removeItem("kaban_expedicao_csv_last_modified_v2");
    }
    void syncExpedicaoCsvFromSharePoint(false).then((res) => {
      if (res.success && (res.updatedCount > 0 || res.totalRows > 0)) {
        fetchExpedicaoRef.current?.();
      }
    });
  }, []);

  const fetchSectorCounts = async () => {
    try {
      const { data, error } = await supabase
        .from("orders")
        .select("id, titulo, setor, setor_status, status, arquivado, tipo_entrega, tipo_trabalho")
        .eq("arquivado", false);

      if (error || !data) return;

      const counts = computePcpSectorCounts(data);
      setSectorCounts({
        ...counts,
        loading: false,
      });
    } catch (err) {
      console.error("[PCP] Erro ao carregar contadores de setor:", err);
    }
  };

  const fetchSectorCountsRef = useRef<() => Promise<void>>();
  fetchSectorCountsRef.current = fetchSectorCounts;

  useEffect(() => {
    if (!authReady || !user) return;
    fetchLiberadas();
    fetchEmitidas();
    fetchExpedicao();
    fetchProvasPanel();
    fetchSectorCounts();

    const unsubInc = subscribeOrdersIncremental((payload) => {
      if (!payload) return;

      if (payload.eventType === "UPDATE") {
        const newRow = payload.new as any;
        const oldRow = payload.old as any;
        if (!newRow) return;

        const preLiberada = newRow.status === "arquivo_liberado" && oldRow?.status !== "arquivo_liberado";
        const embLiberada = newRow.setor === "desenvolvimento" && newRow.setor_status === "saida" && oldRow?.setor_status !== "saida";
        const devTransfer = oldRow?.setor === "desenvolvimento" && newRow.setor && newRow.setor !== "desenvolvimento";

        if (preLiberada || embLiberada || devTransfer) {
          setLastEventAlert({
            text: `O.S. ${cleanOsTitle(newRow.titulo)} liberada para Produção! (${newRow.cliente || ""})`,
            time: format(new Date(), "HH:mm:ss"),
            type: "liberada",
          });

          const announceKey = cleanOsNumber(newRow.titulo) || newRow.id;
          const storageKey = "pcp_announced_liberadas_v1";
          let alreadyAnnounced = announcedOrderIdsRef.current.has(announceKey) || announcedOrderIdsRef.current.has(newRow.id);
          if (!alreadyAnnounced && typeof window !== "undefined") {
            try {
              const saved = JSON.parse(localStorage.getItem(storageKey) || "[]") as string[];
              if (saved.includes(announceKey) || saved.includes(newRow.id)) {
                alreadyAnnounced = true;
              }
            } catch {
              // ignore
            }
          }

          if (soundEnabledRef.current && !alreadyAnnounced) {
            announcedOrderIdsRef.current.add(announceKey);
            announcedOrderIdsRef.current.add(newRow.id);
            if (typeof window !== "undefined") {
              try {
                const saved = JSON.parse(localStorage.getItem(storageKey) || "[]") as string[];
                const next = Array.from(new Set([announceKey, newRow.id, ...saved])).slice(0, 300);
                localStorage.setItem(storageKey, JSON.stringify(next));
              } catch {
                // ignore
              }
            }
            speakOsLiberada(newRow.titulo);
          }

          fetchLiberadasRef.current?.();
          fetchProvasPanelRef.current?.();
          fetchSectorCountsRef.current?.();
          return;
        }

        if (
          newRow.status !== oldRow?.status ||
          newRow.setor_status !== oldRow?.setor_status ||
          newRow.setor !== oldRow?.setor ||
          newRow.arquivado !== oldRow?.arquivado ||
          newRow.status_entrega !== oldRow?.status_entrega ||
          newRow.entregue_em !== oldRow?.entregue_em ||
          newRow.entrega_data_limite !== oldRow?.entrega_data_limite ||
          newRow.previsao_cliente !== oldRow?.previsao_cliente
        ) {
          fetchLiberadasRef.current?.();
          fetchEmitidas();
          fetchExpedicaoRef.current?.();
          fetchProvasPanelRef.current?.();
          fetchSectorCountsRef.current?.();
        }
      } else if (payload.eventType === "INSERT") {
        fetchEmitidas();
        fetchExpedicaoRef.current?.();
        fetchProvasPanelRef.current?.();
        fetchSectorCountsRef.current?.();
      } else if (payload.eventType === "DELETE") {
        fetchLiberadasRef.current?.();
        fetchEmitidas();
        fetchExpedicaoRef.current?.();
        fetchProvasPanelRef.current?.();
        fetchSectorCountsRef.current?.();
      }
    });

    const scheduleRefresh = () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => {
        fetchLiberadasRef.current?.();
        fetchEmitidas();
        fetchExpedicaoRef.current?.();
        fetchProvasPanelRef.current?.();
        fetchSectorCountsRef.current?.();
      }, 400);
    };

    const unsubOrders = subscribeOrders(() => {
      scheduleRefresh();
    });

    const interval = setInterval(() => {
      scheduleRefresh();
    }, 15000);

    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      unsubInc();
      unsubOrders();
      clearInterval(interval);
    };
  }, [authReady, user]);

  // Recalcula os grupos "Hoje/Anteriores" na virada do dia
  const [dayKey, setDayKey] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  });
  useEffect(() => {
    const check = () => {
      const d = new Date();
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      setDayKey(prev => (prev === key ? prev : key));
    };
    const interval = setInterval(check, 30000);
    return () => clearInterval(interval);
  }, []);

  // Busca global em todas as O.S. (todos os setores, etapas e arquivadas) quando o usuário digita no campo de busca do Painel
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setGlobalSearchResults([]);
      setGlobalSearchLoading(false);
      return;
    }

    setSearchViewMode("global");
    setGlobalSearchLoading(true);
    let cancelled = false;

    const timer = setTimeout(() => {
      void searchOrdersGlobally(q, 60)
        .then((results) => {
          if (!cancelled) {
            setGlobalSearchResults(results);
          }
        })
        .catch((err) => {
          console.warn("[Painel:BuscaGlobal] Erro ao buscar O.S.:", err);
          if (!cancelled) setGlobalSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setGlobalSearchLoading(false);
        });
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery]);

  const handleNavigateToGlobalOrder = (order: Order, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (isTvMode) return;
    const loc = getOrderLocationInfo(order);
    const targetSector = (order.setor || "").toLowerCase().trim();
    if (targetSector && targetSector !== "pre_impressao" && targetSector !== "desenvolvimento" && !order.arquivado && !isAdmin) {
      if (!canAccessSector(targetSector)) {
        toast.warning(
          `A O.S. #${cleanOsTitle(order.titulo)} está em ${loc.fullLabel}, mas seu perfil não possui acesso a este setor.`
        );
        return;
      }
    }
    navigate(`${loc.route}?highlight=${order.id}`);
  };

  const handleUpdateInspectOrder = async (id: string, data: Partial<Order>) => {
    const { error } = await supabase
      .from("orders")
      .update({ ...data, atualizado_por: user?.id || null } as any)
      .eq("id", id);
    if (error) {
      toast.error("Erro ao atualizar O.S.");
    } else {
      toast.success("O.S. atualizada!");
      setInspectOrder((prev) => (prev ? { ...prev, ...data } : null));
      setGlobalSearchResults((prev) => prev.map((o) => (o.id === id ? { ...o, ...data } : o)));
    }
  };

  const liberadasGrouped = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const q = searchQuery.trim().toLowerCase();
    const filterFn = (e: LiberadaEntry) =>
      !q || e.titulo.toLowerCase().includes(q) || e.cliente.toLowerCase().includes(q) || e.descricao.toLowerCase().includes(q) || (e.vendedor || "").toLowerCase().includes(q);

    const hoje: LiberadaEntry[] = [];
    const anteriores: LiberadaEntry[] = [];
    liberadas.filter(filterFn).forEach(e => {
      const d = new Date(e.chegou_em);
      if (isSameDay(d, today)) hoje.push(e);
      else if (d < today) anteriores.push(e);
    });
    return { hoje, anteriores };
  }, [liberadas, searchQuery, dayKey]);

  const emitidasGrouped = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const q = searchQuery.trim().toLowerCase();
    const filterFn = (e: EmitidaEntry) =>
      !q || e.titulo.toLowerCase().includes(q) || e.cliente.toLowerCase().includes(q) || e.descricao.toLowerCase().includes(q) || (e.vendedor || "").toLowerCase().includes(q);

    const hoje: EmitidaEntry[] = [];
    const anteriores: EmitidaEntry[] = [];
    emitidas.filter(filterFn).forEach(e => {
      const d = new Date(e.created_at);
      if (isSameDay(d, today)) hoje.push(e);
      else if (d < today) anteriores.push(e);
    });
    return { hoje, anteriores };
  }, [emitidas, searchQuery, dayKey]);

  const expedicaoGrouped = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filterFn = (e: ExpedicaoEntry) =>
      !q ||
      e.titulo.toLowerCase().includes(q) ||
      e.cliente.toLowerCase().includes(q) ||
      e.descricao.toLowerCase().includes(q) ||
      (e.vendedor || "").toLowerCase().includes(q);

    const parseTimeMinutes = (t?: string | null) => {
      if (!t) return Number.MAX_SAFE_INTEGER;
      const m = t.match(/^(\d{1,2}):(\d{2})/);
      if (!m) return Number.MAX_SAFE_INTEGER;
      return Number(m[1]) * 60 + Number(m[2]);
    };
    const sortByHora = (a: ExpedicaoEntry, b: ExpedicaoEntry) =>
      parseTimeMinutes(a.display_time) - parseTimeMinutes(b.display_time);

    const hoje: ExpedicaoEntry[] = [];
    const anteriores: ExpedicaoEntry[] = [];
    expedicao.filter(filterFn).forEach((e) => {
      if (e.is_today !== false) hoje.push(e);
      else anteriores.push(e);
    });
    hoje.sort(sortByHora);
    anteriores.sort(sortByHora);
    return { hoje, anteriores };
  }, [expedicao, searchQuery, dayKey]);

  const provasEmailGrouped = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const q = searchQuery.trim().toLowerCase();
    const filterFn = (e: ProvaEmailEntry) =>
      !q ||
      e.titulo.toLowerCase().includes(q) ||
      e.cliente.toLowerCase().includes(q) ||
      e.descricao.toLowerCase().includes(q) ||
      (e.vendedor || "").toLowerCase().includes(q);

    const hoje: ProvaEmailEntry[] = [];
    const anteriores: ProvaEmailEntry[] = [];
    provasEmail.filter(filterFn).forEach((e) => {
      const sentDate = new Date(e.enviado_em);
      if (!isNaN(sentDate.getTime()) && isSameDay(sentDate, today)) {
        if (e.prova_email) hoje.push(e);
      } else {
        anteriores.push(e);
      }
    });
    return { hoje, anteriores };
  }, [provasEmail, searchQuery, dayKey]);

  const provasDigitaisGrouped = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const q = searchQuery.trim().toLowerCase();
    const filterFn = (e: ProvaDigitalEntry) =>
      !q ||
      e.titulo.toLowerCase().includes(q) ||
      e.cliente.toLowerCase().includes(q) ||
      e.descricao.toLowerCase().includes(q) ||
      (e.vendedor || "").toLowerCase().includes(q) ||
      PROVA_STAGE_CONFIG[e.stage].label.toLowerCase().includes(q);

    const hoje: ProvaDigitalEntry[] = [];
    const anteriores: ProvaDigitalEntry[] = [];
    provasDigitais.filter(filterFn).forEach((e) => {
      const updDate = new Date(e.updated_at);
      if (!isNaN(updDate.getTime()) && isSameDay(updDate, today)) {
        hoje.push(e);
      } else {
        anteriores.push(e);
      }
    });
    return { hoje, anteriores };
  }, [provasDigitais, searchQuery, dayKey]);

  // Contadores
  const totalEmitidasHoje = emitidasGrouped.hoje.length;
  const totalLiberadasHoje = liberadasGrouped.hoje.length;
  const totalExpedicaoHoje = expedicaoGrouped.hoje.length;
  const lastLiberada = liberadasGrouped.hoje[0] || liberadas[0] || null;
  const listRefLeft = useRef<HTMLDivElement>(null);
  const listRefRight = useRef<HTMLDivElement>(null);
  const listRefThird = useRef<HTMLDivElement>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Regra dinâmica de cores por faixa de quantidade de O.S. nos boxes do cabeçalho
  const getBoxColorTheme = (count: number, redThreshold: number, yellowThreshold = 6) => {
    if (count >= redThreshold) {
      return {
        text: "text-rose-500",
        iconBg: "bg-rose-500/15 border-rose-500/30 text-rose-500",
        hover: "hover:border-rose-500/60 hover:bg-rose-500/10",
      };
    }
    if (count >= yellowThreshold) {
      return {
        text: "text-amber-400",
        iconBg: "bg-amber-500/15 border-amber-500/30 text-amber-400",
        hover: "hover:border-amber-500/60 hover:bg-amber-500/10",
      };
    }
    return {
      text: "text-emerald-400",
      iconBg: "bg-emerald-500/15 border-emerald-500/30 text-emerald-400",
      hover: "hover:border-emerald-500/60 hover:bg-emerald-500/10",
    };
  };

  const digitalTheme = getBoxColorTheme(sectorCounts.digital, 11);
  const preTheme = getBoxColorTheme(sectorCounts.preImpressao, 16);
  const prodTheme = getBoxColorTheme(sectorCounts.producao, 121, 71);
  const expTheme = getBoxColorTheme(totalExpedicaoHoje, 21, 11);

  // Conteúdo principal
  const mainContent = (
    <div className={`flex flex-col h-auto min-h-full lg:h-full font-pcp ${isTvMode ? "bg-[#050811] text-slate-100 p-3 sm:p-4 select-none" : "space-y-3 text-foreground"}`}>
      <FireworksOverlay enabled={fireworksEnabled} />
      {/* BARRA SUPERIOR: CABEÇALHO COM LOGO & RELÓGIO */}
      <div className="flex flex-col xl:flex-row items-center justify-between gap-2.5 sm:gap-3 p-2.5 sm:p-4 rounded-2xl glass-bento shrink-0">
        {/* Identificação: Logo Primacor à esquerda antes do título PAINEL */}
        <div className="flex items-center gap-2 sm:gap-4 w-full xl:w-auto justify-between xl:justify-start">
          <div className="flex items-center gap-2 sm:gap-4 min-w-0">
            <img
              src={logoSidebar}
              alt="Primacor Gráfica"
              className={`h-7 sm:h-9 w-auto object-contain shrink-0 ${isTvMode ? "block" : "dark:block hidden"}`}
            />
            <img
              src={logoLight}
              alt="Primacor Gráfica"
              className={`h-7 sm:h-9 w-auto object-contain shrink-0 ${isTvMode ? "hidden" : "dark:hidden block"}`}
            />
            <div className="h-6 w-px bg-border/80 dark:bg-[#4A5C6A]/60 hidden sm:block" />
            <div className="flex items-center gap-2 sm:gap-2.5">
              <div className="relative p-1.5 sm:p-2.5 rounded-xl bg-[#253745] border border-[#4A5C6A] text-[#CCD0CF] shadow-xs shrink-0">
                <Tv className="h-4 w-4 sm:h-5 sm:w-5" />
                <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5 sm:h-3 sm:w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 sm:h-3 sm:w-3 bg-emerald-500 shadow-[0_0_8px_#10b981]" />
                </span>
              </div>
              <h1 className="text-lg sm:text-2xl font-black tracking-tight text-foreground dark:text-white uppercase whitespace-nowrap">
                PAINEL
              </h1>
              <img
                src={mascoteImg}
                alt="Mascote Primacor"
                className="h-11 sm:h-20 w-auto object-contain shrink-0 ml-1 sm:ml-2 -mb-2 sm:-mb-4 self-end"
              />
            </div>
          </div>
        </div>

        {/* Indicadores de Fluxo em Tempo Real: Pré-Impressão, Digital, Produção e Expedição */}
        <div className="grid grid-cols-2 w-full sm:w-auto sm:flex sm:items-center gap-2 sm:gap-3 sm:flex-wrap justify-center my-0.5 sm:my-1 xl:my-0">
          {/* Card: Pré-impressão (Entrada: <=5 verde, 6-15 amarelo, >=16 vermelho) */}
          <div
            onClick={() => !isTvMode && navigate("/pre")}
            className={`flex items-center gap-2.5 px-3.5 py-1.5 rounded-xl transition-all border shadow-xs ${
              !isTvMode ? `cursor-pointer ${preTheme.hover} active:scale-95` : ""
            } bg-card/60 dark:bg-[#11212D]/80 ${getSectorBoxBorderClass("pre_impressao")} text-foreground dark:text-white`}
          >
            <div className={`p-1.5 rounded-lg border shrink-0 ${preTheme.iconBg}`}>
              <Monitor className="h-4 w-4" />
            </div>
            <div className="flex flex-col">
              <span className="text-[10px] font-semibold text-muted-foreground dark:text-slate-300 uppercase tracking-wider leading-none whitespace-nowrap">
                Pré-Impressão
              </span>
              <div className="flex items-baseline gap-1 mt-1">
                <span className={`text-lg sm:text-xl font-black font-pcp leading-none ${preTheme.text}`}>
                  {sectorCounts.loading ? "—" : sectorCounts.preImpressao}
                </span>
                <span className="text-[10px] font-medium text-muted-foreground dark:text-slate-400 uppercase">
                  O.S.
                </span>
              </div>
            </div>
          </div>

          {/* Card: Digital (<=5 verde, 6-10 amarelo, >=11 vermelho) */}
          <div
            onClick={() => !isTvMode && navigate("/digital")}
            className={`flex items-center gap-2.5 px-3.5 py-1.5 rounded-xl transition-all border shadow-xs ${
              !isTvMode ? `cursor-pointer ${digitalTheme.hover} active:scale-95` : ""
            } bg-card/60 dark:bg-[#11212D]/80 ${getSectorBoxBorderClass("digital")} text-foreground dark:text-white`}
          >
            <div className={`p-1.5 rounded-lg border shrink-0 ${digitalTheme.iconBg}`}>
              <Zap className="h-4 w-4" />
            </div>
            <div className="flex flex-col">
              <span className="text-[10px] font-semibold text-muted-foreground dark:text-slate-300 uppercase tracking-wider leading-none whitespace-nowrap">
                Digital
              </span>
              <div className="flex items-baseline gap-1 mt-1">
                <span className={`text-lg sm:text-xl font-black font-pcp leading-none ${digitalTheme.text}`}>
                  {sectorCounts.loading ? "—" : sectorCounts.digital}
                </span>
                <span className="text-[10px] font-medium text-muted-foreground dark:text-slate-400 uppercase">
                  O.S.
                </span>
              </div>
            </div>
          </div>

          {/* Card: Produção (<=5 verde, 6-10 amarelo, >=11 vermelho) */}
          <div
            onClick={() => !isTvMode && navigate("/producao")}
            className={`flex items-center gap-2.5 px-3.5 py-1.5 rounded-xl transition-all border shadow-xs ${
              !isTvMode ? `cursor-pointer ${prodTheme.hover} active:scale-95` : ""
            } bg-card/60 dark:bg-[#11212D]/80 ${getSectorBoxBorderClass("producao")} text-foreground dark:text-white`}
          >
            <div className={`p-1.5 rounded-lg border shrink-0 ${prodTheme.iconBg}`}>
              <Factory className="h-4 w-4" />
            </div>
            <div className="flex flex-col">
              <span className="text-[10px] font-semibold text-muted-foreground dark:text-slate-300 uppercase tracking-wider leading-none whitespace-nowrap">
                Produção
              </span>
              <div className="flex items-baseline gap-1 mt-1">
                <span className={`text-lg sm:text-xl font-black font-pcp leading-none ${prodTheme.text}`}>
                  {sectorCounts.loading ? "—" : sectorCounts.producao}
                </span>
                <span className="text-[10px] font-medium text-muted-foreground dark:text-slate-400 uppercase">
                  O.S.
                </span>
              </div>
            </div>
          </div>

          {/* Card: Expedição (<=10 verde, 11-20 amarelo, >=21 vermelho — sincronizado com coluna O.S EXPEDIÇÃO) */}
          <div
            onClick={() => !isTvMode && navigate("/expedicao")}
            className={`flex items-center gap-2.5 px-3.5 py-1.5 rounded-xl transition-all border shadow-xs ${
              !isTvMode ? `cursor-pointer ${expTheme.hover} active:scale-95` : ""
            } bg-card/60 dark:bg-[#11212D]/80 ${getSectorBoxBorderClass("expedicao")} text-foreground dark:text-white`}
          >
            <div className={`p-1.5 rounded-lg border shrink-0 ${expTheme.iconBg}`}>
              <Truck className="h-4 w-4" />
            </div>
            <div className="flex flex-col">
              <span className="text-[10px] font-semibold text-muted-foreground dark:text-slate-300 uppercase tracking-wider leading-none whitespace-nowrap">
                Expedição
              </span>
              <div className="flex items-baseline gap-1 mt-1">
                <span className={`text-lg sm:text-xl font-black font-pcp leading-none ${expTheme.text}`}>
                  {loading ? "—" : totalExpedicaoHoje}
                </span>
                <span className="text-[10px] font-medium text-muted-foreground dark:text-slate-400 uppercase">
                  O.S.
                </span>
              </div>
            </div>
          </div>

          {activeNcs.length > 0 && (() => {
            const hasExterna = activeNcs.some((nc) => nc.tipo_nf === "externa");
            return (
              <div
                onClick={() => !isTvMode && navigate("/qualidade")}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border shadow-xs animate-pulse shrink-0 ${
                  hasExterna
                    ? "border-red-500/50 bg-red-500/15 text-red-300 hover:bg-red-500/25"
                    : "border-amber-500/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                } ${!isTvMode ? "cursor-pointer transition-colors" : ""}`}
                title={activeNcs
                  .map((nc) => {
                    const tipo = nc.tipo_nf === "externa" ? "EXTERNA" : nc.tipo_nf === "interna" ? "INTERNA" : "SEM TIPO";
                    const etapa = nc.etapa === "entrada" ? "Entrada" : "Análise";
                    return `NC ${nc.numero} [${tipo}] - ${nc.cliente} (${etapa})`;
                  })
                  .join("\n")}
              >
                <AlertTriangle className={`h-5 w-5 shrink-0 ${hasExterna ? "text-red-400" : "text-amber-400"}`} />
                <span className="text-sm font-bold tracking-wide whitespace-nowrap px-1 py-0.5">
                  {activeNcs.length === 1
                    ? `NC ${activeNcs[0].numero}`
                    : `NC ${activeNcs[0].numero} +${activeNcs.length - 1}`}
                </span>
                {activeNcs[0].cliente && (
                  <span className="text-sm font-semibold opacity-90 truncate max-w-[200px] pr-1">
                    — {activeNcs[0].cliente}
                  </span>
                )}
              </div>
            );
          })()}
        </div>

        {/* Relógio Digital & Botões de Ação */}
        <div className="flex items-center gap-4 w-full xl:w-auto justify-between xl:justify-end">
          <div className="text-left md:text-right">
            <div className="text-xl sm:text-2xl font-black text-foreground dark:text-white tracking-wider flex items-center md:justify-end gap-1.5 drop-shadow-[0_0_12px_rgba(255,255,255,0.15)]">
              <Clock className="h-4 w-4 text-[#CCD0CF] hidden sm:inline" />
              <span>{format(currentTime, "HH:mm:ss")}</span>
            </div>
            <div className="text-[10px] font-medium text-muted-foreground dark:text-slate-400 uppercase tracking-wide">
              {format(currentTime, "EEEE, dd 'de' MMMM", { locale: ptBR })}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              onClick={handleToggleFireworks}
              aria-pressed={fireworksEnabled}
              className={`h-8 px-2.5 rounded-xl border text-xs gap-1.5 transition-all cursor-pointer ${
                fireworksEnabled
                  ? "bg-amber-500/15 border-amber-400/50 text-amber-200 shadow-xs hover:bg-amber-500/25"
                  : "bg-muted/60 dark:bg-[#11212D]/80 border-border dark:border-[#4A5C6A]/40 text-muted-foreground dark:text-[#CCD0CF] hover:text-foreground dark:hover:text-white"
              }`}
              title={fireworksEnabled ? "Fogos ativados — clique para desativar" : "Fogos desativados — clique para ativar"}
            >
              <Sparkles className={`h-3.5 w-3.5 ${fireworksEnabled ? "text-amber-300" : ""}`} />
              <span className="hidden xl:inline">{fireworksEnabled ? "Fogos ativados" : "Fogos desativados"}</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={handleToggleSound}
              className={`h-8 px-2.5 rounded-xl border text-xs gap-1.5 transition-all ${
                soundEnabled
                  ? "bg-[#253745] border-[#4A5C6A] text-[#CCD0CF] shadow-xs"
                  : "bg-muted/60 dark:bg-[#11212D]/80 border-border dark:border-[#4A5C6A]/40 text-muted-foreground dark:text-[#CCD0CF] hover:text-foreground dark:hover:text-white"
              }`}
              title={soundEnabled ? "Som e voz feminina ativados" : "Ativar som e voz feminina"}
            >
              {soundEnabled ? <Volume2 className="h-3.5 w-3.5 text-[#CCD0CF]" /> : <VolumeX className="h-3.5 w-3.5" />}
              <span className="hidden xl:inline">{soundEnabled ? "Som Ativo" : "Mudo"}</span>
            </Button>

            <Button
              variant="default"
              size="sm"
              onClick={toggleTvMode}
              className="h-8 px-2.5 sm:px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#CCD0CF] dark:hover:bg-white dark:text-[#06141B] font-bold text-xs gap-1.5 shadow-md transition-all shrink-0"
            >
              {isTvMode ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{isTvMode ? "Sair TV" : "Modo TV"}</span>
            </Button>
          </div>
        </div>
      </div>

      {/* BARRA DE BUSCA GLOBAL NO PAINEL (quando há texto no campo de busca) */}
      {searchQuery.trim().length > 0 && !isTvMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-sky-500/40 bg-sky-500/10 dark:bg-[#11212D]/95 shrink-0 shadow-xs">
          <div className="flex items-center gap-2 min-w-0">
            <Search className="h-4 w-4 text-sky-400 shrink-0" />
            <span className="text-xs font-bold text-foreground truncate">
              Busca global: <span className="text-sky-400 font-mono">&ldquo;{searchQuery.trim()}&rdquo;</span>
            </span>
            <Badge variant="secondary" className="text-[10px] font-bold bg-sky-500/20 text-sky-300 border border-sky-500/30">
              {globalSearchLoading ? "Buscando..." : `${globalSearchResults.length} encontrada${globalSearchResults.length === 1 ? "" : "s"}`}
            </Badge>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex items-center bg-muted/70 dark:bg-[#0c1822] p-0.5 rounded-lg border border-border/60 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setSearchViewMode("global")}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  searchViewMode === "global"
                    ? "bg-sky-600 text-white shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Todos os Setores ({globalSearchResults.length})
              </button>
              <button
                type="button"
                onClick={() => setSearchViewMode("columns")}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  searchViewMode === "columns"
                    ? "bg-sky-600 text-white shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Colunas do Painel
              </button>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSearchQuery("")}
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground gap-1"
            >
              <X className="h-3.5 w-3.5" />
              Limpar
            </Button>
          </div>
        </div>
      )}

      {searchQuery.trim().length > 0 && searchViewMode === "global" && !isTvMode ? (
        <div className="flex-1 min-h-0 flex flex-col rounded-2xl glass-bento border border-sky-500/30 overflow-hidden shadow-sm bg-card/70 dark:bg-[#11212D]/85">
          <div className="flex-1 overflow-auto">
            {globalSearchLoading ? (
              <div className="flex items-center justify-center h-48 text-xs text-muted-foreground gap-2">
                <RefreshCw className="h-4 w-4 animate-spin text-sky-400" />
                <span>Buscando em todos os setores e O.S. concluídas...</span>
              </div>
            ) : globalSearchResults.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-48 text-center px-4 gap-2 text-muted-foreground">
                <Search className="h-7 w-7 opacity-40" />
                <p className="text-sm font-semibold text-foreground">
                  Nenhuma O.S. encontrada para &ldquo;{searchQuery.trim()}&rdquo;
                </p>
                <p className="text-xs max-w-md">
                  A busca verifica número da O.S., cliente, descrição, vendedor, operador, O.S. anterior, processos e O.S. concluídas.
                </p>
              </div>
            ) : (
              <table className="w-full text-left text-xs select-none">
                <thead className="sticky top-0 bg-muted/95 dark:bg-[#0c1822]/98 backdrop-blur-xs text-[10px] font-extrabold uppercase tracking-wider text-muted-foreground border-b border-border/50 z-10">
                  <tr>
                    <th className="py-2.5 pl-3 pr-2 w-[140px]">O.S.</th>
                    <th className="py-2.5 px-2 w-[230px]">Localização Atual</th>
                    <th className="py-2.5 px-2">Cliente / Serviço</th>
                    <th className="py-2.5 px-2 w-[170px]">Vendedor / Operador</th>
                    <th className="py-2.5 px-2 w-[135px]">Prazo / Atualiz.</th>
                    <th className="py-2.5 pl-2 pr-3 text-right w-[135px]">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/30">
                  {globalSearchResults.map((order) => {
                    const loc = getOrderLocationInfo(order);
                    const rev = getOrderRevision(order);
                    const effectiveOsAnt = getEffectiveOsAnterior(order);
                    const procs = sortAndFilterProcessos(order.processos || []);
                    const isUrg = Boolean(
                      order.urgente ||
                        (order.urgente_prova && order.status === "aguardando_prova") ||
                        order.urgente_impressao ||
                        order.urgente_acabamento ||
                        order.urgente_expedicao
                    );
                    const isExpired =
                      Boolean(order.prazo) &&
                      !order.arquivado &&
                      order.status !== "aguardando_aprovacao" &&
                      order.status !== "arquivo_liberado" &&
                      new Date(order.prazo!).getTime() <= Date.now();

                    return (
                      <tr
                        key={order.id}
                        onClick={() => setInspectOrder(order)}
                        className="hover:bg-sky-500/10 transition-colors cursor-pointer group"
                      >
                        <td className="py-2.5 pl-3 pr-2 align-top">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="font-mono font-bold text-xs px-1.5 py-0.5 rounded bg-[#253745] text-[#CCD0CF] border border-[#4A5C6A]/60">
                              {cleanOsTitle(order.titulo)}
                            </span>
                            {rev >= 1 && (
                              <span className="font-mono text-[9.5px] font-bold px-1 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/40 inline-flex items-center gap-0.5">
                                <RotateCcw className="h-2.5 w-2.5" />
                                REV{rev}
                              </span>
                            )}
                            {effectiveOsAnt && (
                              <span className="font-mono text-[9.5px] font-bold px-1 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                REP #{effectiveOsAnt}
                              </span>
                            )}
                            {isUrg && (
                              <span className="text-[9px] font-black px-1 py-0.5 rounded bg-rose-600 text-white uppercase">
                                Urgente
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-2 align-top">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold ${loc.badgeClass}`}
                          >
                            {order.arquivado ? (
                              <Archive className="h-3 w-3 shrink-0" />
                            ) : (
                              <MapPin className="h-3 w-3 shrink-0" />
                            )}
                            <span className="truncate max-w-[200px]" title={loc.fullLabel}>
                              {loc.fullLabel}
                            </span>
                          </span>
                        </td>

                        <td className="py-2.5 px-2 align-top min-w-0">
                          <div className="font-bold text-foreground uppercase truncate max-w-[340px]" title={order.cliente}>
                            {order.cliente}
                          </div>
                          <div className="text-[11px] text-muted-foreground truncate max-w-[340px]" title={order.descricao}>
                            {order.descricao || "—"}
                          </div>
                          {procs.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {procs.slice(0, 6).map((p) => (
                                <span key={p} className={`text-[8.5px] font-bold px-1 py-0.2 rounded border ${getProcessoCor(p)}`}>
                                  {p}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-2 align-top">
                          <div className="space-y-0.5 text-[11px]">
                            <div className="flex items-center gap-1 text-foreground truncate">
                              <User className="h-3 w-3 text-muted-foreground shrink-0" />
                              <span className="truncate">{formatVendedorNome(order.vendedor) || "—"}</span>
                            </div>
                            {order.operador && (
                              <div className="flex items-center gap-1 text-amber-400 truncate">
                                <HardHat className="h-3 w-3 shrink-0" />
                                <span className="truncate">{order.operador}</span>
                              </div>
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-2 align-top font-mono text-[10.5px]">
                          {order.prazo && (
                            <div className={isExpired ? "text-rose-400 font-bold" : "text-muted-foreground"}>
                              Prazo: {formatPcpDate(order.prazo)}
                            </div>
                          )}
                          <div className="text-muted-foreground/75">
                            Atz: {formatPcpDate(order.updated_at)}
                          </div>
                        </td>

                        <td className="py-2.5 pl-2 pr-3 align-top text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={(e) => handleNavigateToGlobalOrder(order, e)}
                            className="h-7 px-2.5 text-[11px] font-bold rounded-lg border-sky-500/40 text-sky-400 hover:bg-sky-500/20 hover:text-sky-300 gap-1 cursor-pointer"
                            title={`Abrir no setor: ${loc.sectorLabel}`}
                          >
                            <span>Ir p/ Setor</span>
                            <ArrowRight className="h-3 w-3" />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : (
      <>
      {/* SELETOR DE COLUNAS EM TELAS MENORES / MOBILE (< lg) */}
      <div className="flex lg:hidden items-center gap-1 p-1 bg-muted/60 dark:bg-[#11212D]/80 rounded-xl border border-border/70 shrink-0 text-[11px] sm:text-xs font-bold overflow-x-auto scrollbar-none">
        <button
          onClick={() => setMobileTab("emitidas")}
          className={`flex-1 py-1.5 px-2 rounded-lg transition-all flex items-center justify-center gap-1 whitespace-nowrap shrink-0 ${
            mobileTab === "emitidas"
              ? "bg-blue-600 text-white shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Layers className="h-3.5 w-3.5 shrink-0" />
          <span>Emitidas ({totalEmitidasHoje})</span>
        </button>
        <button
          onClick={() => setMobileTab("liberadas")}
          className={`flex-1 py-1.5 px-2 rounded-lg transition-all flex items-center justify-center gap-1 whitespace-nowrap shrink-0 ${
            mobileTab === "liberadas"
              ? "bg-emerald-600 text-white shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>Liberadas ({totalLiberadasHoje})</span>
        </button>
        <button
          onClick={() => setMobileTab("expedicao")}
          className={`flex-1 py-1.5 px-2 rounded-lg transition-all flex items-center justify-center gap-1 whitespace-nowrap shrink-0 ${
            mobileTab === "expedicao"
              ? "bg-violet-600 text-white shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Truck className="h-3.5 w-3.5 shrink-0" />
          <span>Expedição ({totalExpedicaoHoje})</span>
        </button>
        <button
          onClick={() => setMobileTab("todas")}
          className={`py-1.5 px-2.5 rounded-lg transition-all whitespace-nowrap shrink-0 ${
            mobileTab === "todas"
              ? "bg-slate-800 text-white dark:bg-slate-700 shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          Todas
        </button>
      </div>

      {/* TRÊS COLUNAS PRINCIPAIS: OS EMITIDAS | OS LIBERADAS | O.S EXPEDIÇÃO */}
      <div className="gap-2 sm:gap-2.5 lg:flex-1 lg:min-h-0 flex flex-col lg:grid lg:grid-cols-3 lg:overflow-hidden pb-6 lg:pb-0">
        {/* ========================================================= */}
        {/* COLUNA 1: OS EMITIDAS                                     */}
        {/* ========================================================= */}
        <div className={`flex flex-col rounded-2xl glass-bento border border-blue-500/30 overflow-hidden shadow-sm bg-card/60 dark:bg-[#11212D]/80 ${
          mobileTab !== "emitidas" && mobileTab !== "todas" ? "hidden lg:flex" : "flex"
        } ${mobileTab === "todas" ? "min-h-[440px] lg:min-h-0" : ""}`}>
          {/* TÍTULO PRINCIPAL: OS EMITIDAS */}
          <div className="py-2 px-3 bg-gradient-to-r from-blue-600/20 via-blue-500/10 to-blue-600/20 border-b border-blue-500/30 text-center flex items-center justify-center gap-2 shrink-0">
            <Layers className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-xs sm:text-sm font-black tracking-wider text-blue-700 dark:text-blue-400 uppercase drop-shadow-[0_0_10px_rgba(59,130,246,0.25)]">
              OS EMITIDAS
            </h2>
          </div>

          {/* SEÇÃO 1: HOJE / ANTERIORES (em guias) */}
          <div className="flex flex-col shrink-0 border-b border-blue-500/20">
            <div className="py-1 px-3 bg-blue-100/80 dark:bg-blue-950/40 border-b border-blue-500/20 flex items-center justify-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setEmitidasTab("hoje")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                  emitidasTab === "hoje"
                    ? "bg-blue-600 text-white shadow-xs"
                    : "text-blue-900/70 dark:text-blue-300/70 hover:text-blue-900 dark:hover:text-blue-200"
                }`}
              >
                <span>Hoje</span>
                <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${emitidasTab === "hoje" ? "bg-white/20 text-white" : "bg-blue-600/20 text-blue-500"}`}>
                  {emitidasGrouped.hoje.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setEmitidasTab("anteriores")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                  emitidasTab === "anteriores"
                    ? "bg-blue-600 text-white shadow-xs"
                    : "text-blue-900/70 dark:text-blue-300/70 hover:text-blue-900 dark:hover:text-blue-200"
                }`}
              >
                <span>Anteriores</span>
                <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${emitidasTab === "anteriores" ? "bg-white/20 text-white" : "bg-blue-600/20 text-blue-500"}`}>
                  {emitidasGrouped.anteriores.length}
                </span>
              </button>
            </div>

            <div className="overflow-x-hidden max-h-[190px] sm:max-h-[210px] overflow-y-auto">
              <table className="w-full text-left text-[11px] table-fixed select-none">
                <colgroup>
                  <col className="w-[14%]" />
                  <col className="w-[25%]" />
                  <col className="w-[25%]" />
                  <col className="w-[13%]" />
                  <col className="w-[12%]" />
                  <col className="w-[11%]" />
                </colgroup>
                <thead className="sticky top-0 bg-muted/95 dark:bg-[#0c1822]/98 backdrop-blur-xs text-[9px] font-extrabold uppercase tracking-wider text-muted-foreground border-b border-border/40 select-none z-10">
                  <tr>
                    <th className="py-1.5 pl-2 text-left truncate">OS</th>
                    <th className="py-1.5 px-1 text-left truncate">CLIENTE</th>
                    <th className="py-1.5 px-1 text-left truncate">DESCRIÇÃO</th>
                    <th className="py-1.5 px-1 text-left truncate text-white dark:text-white">VENDEDOR</th>
                    <th className="py-1.5 px-1 text-right truncate text-white dark:text-white">DATA</th>
                    <th className="py-1.5 pr-2 text-right truncate text-white dark:text-white">HORA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/20">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-xs text-muted-foreground">
                        <RefreshCw className="h-4 w-4 animate-spin inline mr-1.5 text-blue-500" />
                        Carregando...
                      </td>
                    </tr>
                  ) : (emitidasTab === "hoje" ? emitidasGrouped.hoje : emitidasGrouped.anteriores).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-xs text-muted-foreground italic font-medium">
                        {emitidasTab === "hoje" ? "Nenhuma OS" : "Nenhuma OS anterior"}
                      </td>
                    </tr>
                  ) : (
                    (emitidasTab === "hoje" ? emitidasGrouped.hoje : emitidasGrouped.anteriores).map((e) => (
                      <tr
                        key={`${e.order_id}-${e.created_at}`}
                        className={`hover:bg-blue-500/10 transition-colors ${
                          e.urgente ? "bg-rose-500/10 text-rose-600 dark:text-rose-300 font-semibold" : ""
                        }`}
                      >
                        <td className="py-1.5 pl-2 font-bold text-blue-600 dark:text-blue-400 truncate">
                          <div className="flex items-center gap-1 min-w-0 truncate">
                            <span className="truncate">{cleanOsTitle(e.titulo)}</span>
                            {e.os_anterior && (
                              <span
                                className="shrink-0 px-1 py-0.2 rounded text-[8px] bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-500/40 font-mono font-bold tracking-tight inline-flex items-center"
                                title={`Repetição da O.S. Anterior: #${e.os_anterior}`}
                              >
                                REP
                              </span>
                            )}
                            {!!e.related_orders_count && e.related_orders_count > 0 && (
                              <span
                                className="shrink-0 px-1 py-0.2 rounded text-[8px] bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-500/40 font-mono font-bold tracking-tight inline-flex items-center gap-0.5"
                                title={`${e.related_orders_count} O.S. vinculada(s)`}
                              >
                                <Link2 className="h-2.5 w-2.5" />
                                {e.related_orders_count}
                              </span>
                            )}
                            {e.urgente && (
                              <span className="shrink-0 text-[8.5px] text-rose-500 font-extrabold" title="Urgente">
                                🚨
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-1.5 px-1 font-semibold text-foreground truncate" title={e.cliente}>
                          {e.cliente}
                        </td>
                        <td className="py-1.5 px-1 text-muted-foreground dark:text-slate-300 truncate" title={e.descricao}>
                          {e.descricao || "—"}
                        </td>
                        <td className="py-1.5 px-1 text-white dark:text-white font-medium truncate" title={e.vendedor || ""}>
                          {e.vendedor || "—"}
                        </td>
                        <td className="py-1.5 px-1 text-right text-white dark:text-white font-mono text-[10px] whitespace-nowrap truncate">
                          {formatPcpDateOnly(e.created_at)}
                        </td>
                        <td className="py-1.5 pr-2 text-right text-white dark:text-white font-mono text-[10px] whitespace-nowrap truncate">
                          {formatPcpDate(e.created_at, true)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* SEÇÃO 2: PROVAS POR E-MAIL (somente marcadas como prova_email em aguardando_aprovacao) */}
          <div className="flex flex-col flex-1 min-h-0 border-b border-blue-500/20">
            <div className="py-1.5 px-3 bg-blue-100/80 dark:bg-blue-950/40 border-b border-blue-500/20 flex flex-col items-center justify-center gap-1 shrink-0">
              <span className="text-xs sm:text-sm font-black tracking-wider uppercase text-blue-700 dark:text-blue-400 drop-shadow-[0_0_10px_rgba(59,130,246,0.25)]">
                PROVAS POR E-MAIL
              </span>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setProvasEmailTab("hoje")}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                    provasEmailTab === "hoje"
                      ? "bg-blue-600 text-white shadow-xs"
                      : "text-blue-900/70 dark:text-blue-300/70 hover:text-blue-900 dark:hover:text-blue-200"
                  }`}
                >
                  <span>Hoje</span>
                  <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${provasEmailTab === "hoje" ? "bg-white/20 text-white" : "bg-blue-600/20 text-blue-500"}`}>
                    {provasEmailGrouped.hoje.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setProvasEmailTab("anteriores")}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                    provasEmailTab === "anteriores"
                      ? "bg-blue-600 text-white shadow-xs"
                      : "text-blue-900/70 dark:text-blue-300/70 hover:text-blue-900 dark:hover:text-blue-200"
                  }`}
                >
                  <span>Anteriores</span>
                  <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${provasEmailTab === "anteriores" ? "bg-white/20 text-white" : "bg-blue-600/20 text-blue-500"}`}>
                    {provasEmailGrouped.anteriores.length}
                  </span>
                </button>
              </div>
            </div>

            <div ref={listRefLeft} className="max-lg:min-h-[180px] max-lg:max-h-[260px] flex-1 overflow-y-auto overflow-x-hidden scroll-smooth">
              <table className="w-full text-left text-[11px] table-fixed select-none">
                <colgroup>
                  <col className="w-[14%]" />
                  <col className="w-[25%]" />
                  <col className="w-[25%]" />
                  <col className="w-[13%]" />
                  <col className="w-[12%]" />
                  <col className="w-[11%]" />
                </colgroup>
                <thead className="sticky top-0 bg-muted/95 dark:bg-[#0c1822]/98 backdrop-blur-xs text-[9px] font-extrabold uppercase tracking-wider text-muted-foreground border-b border-border/40 select-none z-10">
                  <tr>
                    <th className="py-1.5 pl-2 text-left truncate">OS</th>
                    <th className="py-1.5 px-1 text-left truncate">CLIENTE</th>
                    <th className="py-1.5 px-1 text-left truncate">DESCRIÇÃO</th>
                    <th className="py-1.5 px-1 text-left truncate text-white dark:text-white">VENDEDOR</th>
                    <th className="py-1.5 px-1 text-right truncate text-white dark:text-white">DATA</th>
                    <th className="py-1.5 pr-2 text-right truncate text-white dark:text-white">HORA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/20">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-xs text-muted-foreground">
                        <RefreshCw className="h-4 w-4 animate-spin inline mr-1.5 text-blue-500" />
                        Carregando provas por e-mail...
                      </td>
                    </tr>
                  ) : (provasEmailTab === "hoje" ? provasEmailGrouped.hoje : provasEmailGrouped.anteriores).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-xs text-muted-foreground italic font-medium">
                        {provasEmailTab === "hoje" ? "Nenhuma prova por e-mail enviada hoje" : "Nenhuma prova por e-mail anterior"}
                      </td>
                    </tr>
                  ) : (
                    (provasEmailTab === "hoje" ? provasEmailGrouped.hoje : provasEmailGrouped.anteriores).map((e) => (
                      <tr
                        key={`${e.order_id}-${e.enviado_em}`}
                        className={`hover:bg-blue-500/10 transition-colors ${
                          e.urgente ? "bg-rose-500/10 text-rose-600 dark:text-rose-300 font-semibold" : ""
                        }`}
                      >
                        <td className="py-1.5 pl-2 font-bold text-blue-600 dark:text-blue-400 truncate">
                          <div className="flex items-center gap-1 min-w-0 truncate">
                            <span className="truncate">{cleanOsTitle(e.titulo)}</span>
                            {e.os_anterior && (
                              <span
                                className="shrink-0 px-1 py-0.2 rounded text-[8px] bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-500/40 font-mono font-bold tracking-tight inline-flex items-center"
                                title={`Repetição da O.S. Anterior: #${e.os_anterior}`}
                              >
                                REP
                              </span>
                            )}
                            {e.urgente && (
                              <span className="ml-0.5 text-[8.5px] text-rose-500 font-extrabold" title="Urgente">
                                🚨
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-1.5 px-1 font-semibold text-foreground truncate" title={e.cliente}>
                          {e.cliente}
                        </td>
                        <td className="py-1.5 px-1 text-muted-foreground dark:text-slate-300 truncate" title={e.descricao}>
                          {e.descricao || "—"}
                        </td>
                        <td className="py-1.5 px-1 text-white dark:text-white font-medium truncate" title={e.vendedor || ""}>
                          {e.vendedor || "—"}
                        </td>
                        <td className="py-1.5 px-1 text-right text-white dark:text-white font-mono text-[10px] whitespace-nowrap truncate">
                          {formatPcpDateOnly(e.enviado_em)}
                        </td>
                        <td className="py-1.5 pr-2 text-right text-white dark:text-white font-mono text-[10px] whitespace-nowrap truncate">
                          {formatPcpDate(e.enviado_em, true)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* SEÇÃO 3: PROVAS DIGITAIS (status em tempo real da Gestão de Provas) */}
          <div className="flex flex-col flex-1 min-h-0">
            <div className="py-1.5 px-3 bg-blue-100/80 dark:bg-blue-950/40 border-b border-blue-500/20 flex flex-col items-center justify-center gap-1 shrink-0">
              <span className="text-xs sm:text-sm font-black tracking-wider uppercase text-blue-700 dark:text-blue-400 drop-shadow-[0_0_10px_rgba(59,130,246,0.25)]">
                PROVAS DIGITAIS
              </span>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setProvasDigitaisTab("hoje")}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                    provasDigitaisTab === "hoje"
                      ? "bg-blue-600 text-white shadow-xs"
                      : "text-blue-900/70 dark:text-blue-300/70 hover:text-blue-900 dark:hover:text-blue-200"
                  }`}
                >
                  <span>Hoje</span>
                  <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${provasDigitaisTab === "hoje" ? "bg-white/20 text-white" : "bg-blue-600/20 text-blue-500"}`}>
                    {provasDigitaisGrouped.hoje.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setProvasDigitaisTab("anteriores")}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                    provasDigitaisTab === "anteriores"
                      ? "bg-blue-600 text-white shadow-xs"
                      : "text-blue-900/70 dark:text-blue-300/70 hover:text-blue-900 dark:hover:text-blue-200"
                  }`}
                >
                  <span>Anteriores</span>
                  <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${provasDigitaisTab === "anteriores" ? "bg-white/20 text-white" : "bg-blue-600/20 text-blue-500"}`}>
                    {provasDigitaisGrouped.anteriores.length}
                  </span>
                </button>
              </div>
            </div>

            <div className="max-lg:min-h-[180px] max-lg:max-h-[260px] flex-1 overflow-y-auto overflow-x-hidden scroll-smooth">
              <table className="w-full text-left text-[11px] table-fixed select-none">
                <colgroup>
                  <col className="w-[14%]" />
                  <col className="w-[23%]" />
                  <col className="w-[27%]" />
                  <col className="w-[13%]" />
                  <col className="w-[12%]" />
                  <col className="w-[11%]" />
                </colgroup>
                <thead className="sticky top-0 bg-muted/95 dark:bg-[#0c1822]/98 backdrop-blur-xs text-[9px] font-extrabold uppercase tracking-wider text-muted-foreground border-b border-border/40 select-none z-10">
                  <tr>
                    <th className="py-1.5 pl-2 text-left truncate">OS</th>
                    <th className="py-1.5 px-1 text-left truncate">CLIENTE</th>
                    <th className="py-1.5 px-1 text-left truncate">ETAPA</th>
                    <th className="py-1.5 px-1 text-left truncate text-white dark:text-white">VENDEDOR</th>
                    <th className="py-1.5 px-1 text-right truncate text-white dark:text-white">DATA</th>
                    <th className="py-1.5 pr-2 text-right truncate text-white dark:text-white">HORA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/20">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-xs text-muted-foreground">
                        <RefreshCw className="h-4 w-4 animate-spin inline mr-1.5 text-blue-500" />
                        Carregando provas digitais...
                      </td>
                    </tr>
                  ) : (provasDigitaisTab === "hoje" ? provasDigitaisGrouped.hoje : provasDigitaisGrouped.anteriores).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-xs text-muted-foreground italic font-medium">
                        {provasDigitaisTab === "hoje" ? "Nenhuma prova digital hoje" : "Nenhuma prova digital anterior"}
                      </td>
                    </tr>
                  ) : (
                    (provasDigitaisTab === "hoje" ? provasDigitaisGrouped.hoje : provasDigitaisGrouped.anteriores).map((e) => {
                      const stageCfg = PROVA_STAGE_CONFIG[e.stage];
                      return (
                        <tr
                          key={e.order_id}
                          className={`hover:bg-blue-500/10 transition-colors ${
                            e.urgente ? "bg-rose-500/10 text-rose-600 dark:text-rose-300 font-semibold" : ""
                          }`}
                        >
                          <td className="py-1.5 pl-2 font-mono font-bold text-sky-400 truncate">
                            {cleanOsTitle(e.titulo)}
                          </td>
                          <td className="py-1.5 px-1 font-semibold text-foreground truncate" title={e.cliente}>
                            {e.cliente}
                          </td>
                          <td className="py-1.5 px-1 truncate">
                            <Badge variant="outline" className={`text-[9px] px-1.5 py-0 font-semibold whitespace-nowrap ${stageCfg.badgeClass}`}>
                              {stageCfg.label}
                            </Badge>
                          </td>
                          <td className="py-1.5 px-1 text-white dark:text-white font-medium truncate" title={e.vendedor || ""}>
                            {e.vendedor || "—"}
                          </td>
                          <td className="py-1.5 px-1 text-right text-white dark:text-white font-mono text-[10px] whitespace-nowrap truncate">
                            {formatPcpDateOnly(e.updated_at)}
                          </td>
                          <td className="py-1.5 pr-2 text-right text-white dark:text-white font-mono text-[10px] whitespace-nowrap truncate">
                            {formatPcpDate(e.updated_at, true)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* ========================================================= */}
        {/* COLUNA 2: OS LIBERADAS                                    */}
        {/* ========================================================= */}
        <div className={`flex flex-col rounded-2xl glass-bento border border-emerald-500/30 overflow-hidden shadow-sm bg-card/60 dark:bg-[#11212D]/80 ${
          mobileTab !== "liberadas" && mobileTab !== "todas" ? "hidden lg:flex" : "flex"
        } ${mobileTab === "todas" ? "min-h-[440px] lg:min-h-0" : ""}`}>
          {/* TÍTULO PRINCIPAL: OS LIBERADAS */}
          <div className="py-2 px-3 bg-gradient-to-r from-emerald-600/20 via-emerald-500/10 to-emerald-600/20 border-b border-emerald-500/30 text-center flex items-center justify-center gap-2 shrink-0">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-xs sm:text-sm font-black tracking-wider text-emerald-700 dark:text-emerald-400 uppercase drop-shadow-[0_0_10px_rgba(16,185,129,0.25)]">
              OS LIBERADAS
            </h2>
          </div>

          {/* SEÇÃO ÚNICA: HOJE / ANTERIORES (em guias, coluna dedicada) */}
          <div className="flex flex-col flex-1 min-h-0">
            <div className="py-1 px-3 bg-emerald-100/80 dark:bg-emerald-950/40 border-b border-emerald-500/20 flex items-center justify-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setLiberadasTab("hoje")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                  liberadasTab === "hoje"
                    ? "bg-emerald-600 text-white shadow-xs"
                    : "text-emerald-900/70 dark:text-emerald-300/70 hover:text-emerald-900 dark:hover:text-emerald-200"
                }`}
              >
                <span>Hoje</span>
                <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${liberadasTab === "hoje" ? "bg-white/20 text-white" : "bg-emerald-600/20 text-emerald-500"}`}>
                  {liberadasGrouped.hoje.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setLiberadasTab("anteriores")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                  liberadasTab === "anteriores"
                    ? "bg-emerald-600 text-white shadow-xs"
                    : "text-emerald-900/70 dark:text-emerald-300/70 hover:text-emerald-900 dark:hover:text-emerald-200"
                }`}
              >
                <span>Anteriores</span>
                <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${liberadasTab === "anteriores" ? "bg-white/20 text-white" : "bg-emerald-600/20 text-emerald-500"}`}>
                  {liberadasGrouped.anteriores.length}
                </span>
              </button>
            </div>

            <div ref={listRefRight} className="max-lg:min-h-[260px] max-lg:max-h-[420px] flex-1 overflow-y-auto overflow-x-hidden scroll-smooth">
              <table className="w-full text-left text-[11px] table-fixed select-none">
                <colgroup>
                  <col className="w-[14%]" />
                  <col className="w-[25%]" />
                  <col className="w-[25%]" />
                  <col className="w-[13%]" />
                  <col className="w-[12%]" />
                  <col className="w-[11%]" />
                </colgroup>
                <thead className="sticky top-0 bg-muted/95 dark:bg-[#0c1822]/98 backdrop-blur-xs text-[9px] font-extrabold uppercase tracking-wider text-muted-foreground border-b border-border/40 select-none z-10">
                  <tr>
                    <th className="py-1.5 pl-2 text-left truncate">OS</th>
                    <th className="py-1.5 px-1 text-left truncate">CLIENTE</th>
                    <th className="py-1.5 px-1 text-left truncate">DESCRIÇÃO</th>
                    <th className="py-1.5 px-1 text-left truncate text-white dark:text-white">VENDEDOR</th>
                    <th className="py-1.5 px-1 text-right truncate text-white dark:text-white">DATA</th>
                    <th className="py-1.5 pr-2 text-right truncate text-white dark:text-white">HORA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/20">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-xs text-muted-foreground">
                        <RefreshCw className="h-4 w-4 animate-spin inline mr-1.5 text-emerald-500" />
                        Carregando...
                      </td>
                    </tr>
                  ) : (liberadasTab === "hoje" ? liberadasGrouped.hoje : liberadasGrouped.anteriores).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-xs text-muted-foreground italic font-medium">
                        {liberadasTab === "hoje" ? "Nenhuma OS" : "Nenhuma OS anterior"}
                      </td>
                    </tr>
                  ) : (
                    (liberadasTab === "hoje" ? liberadasGrouped.hoje : liberadasGrouped.anteriores).map((e) => {
                      const isRecent = isToday(parseISO(e.chegou_em)) && (Date.now() - new Date(e.chegou_em).getTime()) < 1800000;
                      return (
                        <tr
                          key={`${e.order_id}-${e.chegou_em}`}
                          className={`hover:bg-emerald-500/10 transition-colors ${
                            e.urgente
                              ? "bg-rose-500/10 text-rose-600 dark:text-rose-300 font-semibold"
                              : isRecent
                              ? "bg-emerald-500/15"
                              : ""
                          }`}
                        >
                          <td className="py-1.5 pl-2 font-bold text-emerald-600 dark:text-emerald-400 truncate">
                            <div className="flex items-center gap-1 min-w-0 truncate">
                              <span className="truncate">{cleanOsTitle(e.titulo)}</span>
                              {e.os_anterior && (
                                <span
                                  className="shrink-0 px-1 py-0.2 rounded text-[8px] bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-500/40 font-mono font-bold tracking-tight inline-flex items-center"
                                  title={`Repetição da O.S. Anterior: #${e.os_anterior}`}
                                >
                                  REP
                                </span>
                              )}
                              {e.urgente && (
                                <span className="shrink-0 text-[8.5px] text-rose-500 font-extrabold" title="Urgente">
                                  🚨
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-1.5 px-1 font-semibold text-foreground truncate" title={e.cliente}>
                            {e.cliente}
                          </td>
                          <td className="py-1.5 px-1 text-muted-foreground dark:text-slate-300 truncate" title={e.descricao}>
                            {e.descricao || "—"}
                          </td>
                          <td className="py-1.5 px-1 text-white dark:text-white font-medium truncate" title={e.vendedor || ""}>
                            {e.vendedor || "—"}
                          </td>
                          <td className="py-1.5 px-1 text-right text-white dark:text-white font-mono text-[10px] whitespace-nowrap truncate">
                            {formatPcpDateOnly(e.chegou_em)}
                          </td>
                          <td className="py-1.5 pr-2 text-right text-white dark:text-white font-mono text-[10px] whitespace-nowrap truncate">
                            {formatPcpDate(e.chegou_em, true)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* ========================================================= */}
        {/* COLUNA 3: O.S EXPEDIÇÃO                                   */}
        {/* ========================================================= */}
        <div className={`flex flex-col rounded-2xl glass-bento border border-violet-500/30 overflow-hidden shadow-sm bg-card/60 dark:bg-[#11212D]/80 ${
          mobileTab !== "expedicao" && mobileTab !== "todas" ? "hidden lg:flex" : "flex"
        } ${mobileTab === "todas" ? "min-h-[440px] lg:min-h-0" : ""}`}>
          {/* TÍTULO PRINCIPAL: O.S EXPEDIÇÃO */}
          <div className="py-2 px-3 bg-gradient-to-r from-violet-600/20 via-violet-500/10 to-violet-600/20 border-b border-violet-500/30 text-center flex items-center justify-center gap-2 shrink-0">
            <Truck className="h-4 w-4 text-violet-600 dark:text-violet-400" />
            <h2 className="text-xs sm:text-sm font-black tracking-wider text-violet-700 dark:text-violet-400 uppercase drop-shadow-[0_0_10px_rgba(139,92,246,0.25)]">
              O.S EXPEDIÇÃO
            </h2>
          </div>

          {/* SEÇÃO ÚNICA: HOJE / ANTERIORES (em guias) */}
          <div className="flex flex-col flex-1 min-h-0">
            <div className="py-1 px-3 bg-violet-100/80 dark:bg-violet-950/40 border-b border-violet-500/20 flex items-center justify-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setExpedicaoTab("hoje")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                  expedicaoTab === "hoje"
                    ? "bg-violet-600 text-white shadow-xs"
                    : "text-violet-900/70 dark:text-violet-300/70 hover:text-violet-900 dark:hover:text-violet-200"
                }`}
              >
                <span>Hoje</span>
                <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${expedicaoTab === "hoje" ? "bg-white/20 text-white" : "bg-violet-600/20 text-violet-500"}`}>
                  {expedicaoGrouped.hoje.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setExpedicaoTab("anteriores")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                  expedicaoTab === "anteriores"
                    ? "bg-violet-600 text-white shadow-xs"
                    : "text-violet-900/70 dark:text-violet-300/70 hover:text-violet-900 dark:hover:text-violet-200"
                }`}
              >
                <span>Anteriores</span>
                <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${expedicaoTab === "anteriores" ? "bg-white/20 text-white" : "bg-violet-600/20 text-violet-500"}`}>
                  {expedicaoGrouped.anteriores.length}
                </span>
              </button>
            </div>

            <div ref={listRefThird} className="max-lg:min-h-[260px] max-lg:max-h-[420px] flex-1 overflow-y-auto overflow-x-hidden scroll-smooth">
              <table className="w-full text-left text-[11px] table-fixed select-none">
                <colgroup>
                  <col className="w-[14%]" />
                  <col className="w-[25%]" />
                  <col className="w-[25%]" />
                  <col className="w-[13%]" />
                  <col className="w-[12%]" />
                  <col className="w-[11%]" />
                </colgroup>
                <thead className="sticky top-0 bg-muted/95 dark:bg-[#0c1822]/98 backdrop-blur-xs text-[9px] font-extrabold uppercase tracking-wider text-muted-foreground border-b border-border/40 select-none z-10">
                  <tr>
                    <th className="py-1.5 pl-2 text-left truncate">OS</th>
                    <th className="py-1.5 px-1 text-left truncate">CLIENTE</th>
                    <th className="py-1.5 px-1 text-left truncate">DESCRIÇÃO</th>
                    <th className="py-1.5 px-1 text-left truncate text-white dark:text-white">VENDEDOR</th>
                    <th className="py-1.5 px-1 text-right truncate text-white dark:text-white">DATA</th>
                    <th className="py-1.5 pr-2 text-right truncate text-white dark:text-white">HORA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/20">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-xs text-muted-foreground">
                        <RefreshCw className="h-4 w-4 animate-spin inline mr-1.5 text-violet-500" />
                        Carregando...
                      </td>
                    </tr>
                  ) : (expedicaoTab === "hoje" ? expedicaoGrouped.hoje : expedicaoGrouped.anteriores).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-xs text-muted-foreground italic font-medium">
                        {expedicaoTab === "hoje" ? "Nenhuma OS para hoje" : "Nenhuma OS anterior pendente"}
                      </td>
                    </tr>
                  ) : (
                    (expedicaoTab === "hoje" ? expedicaoGrouped.hoje : expedicaoGrouped.anteriores).map((e) => {
                      const isRecent = isToday(parseISO(e.chegou_em)) && (Date.now() - new Date(e.chegou_em).getTime()) < 1800000;
                      return (
                        <tr
                          key={e.order_id}
                          className={`hover:bg-violet-500/10 transition-colors ${
                            e.urgente
                              ? "bg-rose-500/10 text-rose-600 dark:text-rose-300 font-semibold"
                              : isRecent
                              ? "bg-violet-500/15"
                              : ""
                          }`}
                        >
                          <td className="py-1.5 pl-2 font-bold text-violet-600 dark:text-violet-400 truncate">
                            <div className="flex items-center gap-1.5 min-w-0 truncate">
                              {e.status_entrega === "entregue" ? (
                                <span
                                  className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"
                                  title={e.entregue_para ? `Entregue para: ${e.entregue_para}` : "Entregue"}
                                />
                              ) : e.status_entrega === "em_rota" ? (
                                <span
                                  className="w-2 h-2 rounded-full bg-orange-500 shrink-0"
                                  title="Em rota"
                                />
                              ) : e.status_entrega === "insucesso" || e.status_entrega === "nao_entregue" ? (
                                <span
                                  className="w-2 h-2 rounded-full bg-rose-500 shrink-0"
                                  title="Insucesso"
                                />
                              ) : null}
                              <span className="truncate">{cleanOsTitle(e.titulo)}</span>
                              {e.os_anterior && (
                                <span
                                  className="shrink-0 px-1 py-0.2 rounded text-[8px] bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-500/40 font-mono font-bold tracking-tight inline-flex items-center"
                                  title={`Repetição da O.S. Anterior: #${e.os_anterior}`}
                                >
                                  REP
                                </span>
                              )}
                              {e.urgente && (
                                <span className="shrink-0 text-[8.5px] text-rose-500 font-extrabold" title="Urgente">
                                  🚨
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-1.5 px-1 font-semibold text-foreground truncate" title={e.cliente}>
                            {e.cliente}
                          </td>
                          <td className="py-1.5 px-1 text-muted-foreground dark:text-slate-300 truncate" title={e.descricao}>
                            {e.descricao || "—"}
                          </td>
                          <td className="py-1.5 px-1 text-white dark:text-white font-medium truncate" title={e.vendedor || ""}>
                            {e.vendedor || "—"}
                          </td>
                          <td className="py-1.5 px-1 text-right text-white dark:text-white font-mono text-[10px] whitespace-nowrap truncate">
                            {e.display_date || formatPcpDateOnly(e.chegou_em)}
                          </td>
                          <td className="py-1.5 pr-2 text-right text-white dark:text-white font-mono text-[10px] whitespace-nowrap truncate">
                            {e.display_time || "—"}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
      </>
      )}
    </div>
  );

  // Modo TV em tela cheia
  if (isTvMode) {
    return (
      <div className="fixed inset-0 z-50 bg-[#050811] text-white flex flex-col h-screen w-screen overflow-hidden">
        {mainContent}
      </div>
    );
  }

  // Modo padrão com Layout
  return (
    <Layout
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      onAddOrder={() => {}}
      activeCount={0}
      archivedCount={0}
      sectorName="Painel"
      countsLoading={loading}
      permissions={permissions}
    >
      {mainContent}
      <OrderDetailDialog
        order={inspectOrder}
        open={!!inspectOrder}
        onOpenChange={(open) => !open && setInspectOrder(null)}
        onUpdate={handleUpdateInspectOrder}
        permissions={permissions}
      />
    </Layout>
  );
}
