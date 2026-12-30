import L from "leaflet";

/**
 * Cria o ícone customizado do Entregador com pulso visual de GPS ativo
 */
export function createDriverLeafletIcon(
  driverName: string,
  status: "disponivel" | "em_entrega" | "offline" = "disponivel"
): L.DivIcon {
  const isMoving = status === "em_entrega";
  const isOffline = status === "offline";
  const ringColor = isMoving
    ? "border-emerald-400 bg-emerald-500/20"
    : isOffline
    ? "border-slate-500 bg-slate-500/10"
    : "border-blue-400 bg-blue-500/20";
  const badgeColor = isMoving
    ? "bg-emerald-500"
    : isOffline
    ? "bg-slate-500"
    : "bg-blue-500";
  const bikeColor = isMoving
    ? "text-emerald-400"
    : isOffline
    ? "text-slate-400"
    : "text-blue-400";

  const html = `
    <div class="relative flex items-center justify-center cursor-pointer select-none group">
      <!-- Pulso animado de sinal ao vivo -->
      ${!isOffline ? `<div class="absolute -inset-2 rounded-full border-2 ${ringColor} ${isMoving ? "animate-ping" : ""} opacity-75"></div>` : ""}
      
      <!-- Círculo principal com ícone de veículo -->
      <div class="relative w-9 h-9 rounded-full bg-slate-900 border-2 ${isOffline ? "border-slate-600 opacity-80" : "border-slate-700"} shadow-xl flex items-center justify-center text-white z-10 transition-transform group-hover:scale-110">
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="${bikeColor}">
          <circle cx="18.5" cy="17.5" r="3.5"/>
          <circle cx="5.5" cy="17.5" r="3.5"/>
          <circle cx="15" cy="5" r="1"/>
          <path d="M12 17.5V14l-3-3 4-3 2 3h2"/>
        </svg>
        <span class="absolute -top-1 -right-1 w-3 h-3 ${badgeColor} border-2 border-slate-900 rounded-full"></span>
      </div>

      <!-- Etiqueta com o nome do entregador -->
      <div class="absolute top-10 whitespace-nowrap px-2 py-0.5 rounded bg-slate-900/95 border border-slate-700/80 text-[11px] font-semibold text-slate-100 shadow-lg pointer-events-none z-20">
        ${driverName.split(" ")[0]}
      </div>
    </div>
  `;

  return L.divIcon({
    html,
    className: "custom-driver-marker",
    iconSize: [36, 36],
    iconAnchor: [18, 18],
    popupAnchor: [0, -20],
  });
}

export interface RouteMarkerStyle {
  label: string;
  bgHex: string;
  tagBg: string;
  tagBorder: string;
  tagText: string;
  lineColor: string;
}

export const ROUTE_MARKER_COLORS: Record<string, RouteMarkerStyle> = {
  "1": { label: "Rota 1", bgHex: "#2563eb", tagBg: "bg-blue-950/95", tagBorder: "border-blue-400/70", tagText: "text-blue-100", lineColor: "#3b82f6" },
  "2": { label: "Rota 2", bgHex: "#16a34a", tagBg: "bg-emerald-950/95", tagBorder: "border-emerald-400/70", tagText: "text-emerald-100", lineColor: "#22c55e" },
  "3": { label: "Rota 3", bgHex: "#d97706", tagBg: "bg-amber-950/95", tagBorder: "border-amber-400/70", tagText: "text-amber-100", lineColor: "#f59e0b" },
  "4": { label: "Rota 4", bgHex: "#9333ea", tagBg: "bg-purple-950/95", tagBorder: "border-purple-400/70", tagText: "text-purple-100", lineColor: "#a855f7" },
  "5": { label: "Rota 5", bgHex: "#0891b2", tagBg: "bg-cyan-950/95", tagBorder: "border-cyan-400/70", tagText: "text-cyan-100", lineColor: "#06b6d4" },
  "6": { label: "Rota 6", bgHex: "#db2777", tagBg: "bg-pink-950/95", tagBorder: "border-pink-400/70", tagText: "text-pink-100", lineColor: "#ec4899" },
  RETIRA: { label: "RETIRA", bgHex: "#7c3aed", tagBg: "bg-violet-950/95", tagBorder: "border-violet-400/70", tagText: "text-violet-100", lineColor: "#8b5cf6" },
  DEFAULT: { label: "Sem rota", bgHex: "#e11d48", tagBg: "bg-rose-950/95", tagBorder: "border-rose-500/60", tagText: "text-rose-100", lineColor: "#f43f5e" },
};

export function getRouteMarkerStyle(rotaNumero?: string | null): RouteMarkerStyle {
  if (rotaNumero && ROUTE_MARKER_COLORS[rotaNumero]) {
    return ROUTE_MARKER_COLORS[rotaNumero];
  }
  return ROUTE_MARKER_COLORS.DEFAULT;
}

/**
 * Cria o ícone customizado do Cliente Final / Ponto de Entrega da Rota
 */
export function createCustomerLeafletIcon(
  osNumber: string,
  options?: { rotaNumero?: string | null; sequencia?: number | null }
): L.DivIcon {
  const cleanLabel = (osNumber || "").replace(/^O\.S\.?\s*#?/i, "").trim() || "—";
  const shortDigits = cleanLabel.replace(/\D/g, "").slice(-4) || cleanLabel.slice(0, 4);
  const rota = options?.rotaNumero || null;
  const seq = options?.sequencia ?? null;
  const style = getRouteMarkerStyle(rota);

  const pinText = seq !== null && seq > 0 ? `${seq}` : rota && rota !== "RETIRA" ? `R${rota}` : shortDigits;
  const badgePrefix = rota
    ? rota === "RETIRA"
      ? "RETIRA • "
      : `R${rota}${seq !== null && seq > 0 ? ` #${seq}` : ""} • `
    : "";

  const html = `
    <div class="relative flex flex-col items-center justify-center cursor-pointer select-none group">
      <!-- Pino marcador em gota colorido por rota -->
      <div
        class="w-8 h-8 rounded-full rounded-br-none -rotate-45 border-2 border-white shadow-xl flex items-center justify-center text-white transition-transform group-hover:scale-110"
        style="background-color: ${style.bgHex};"
      >
        <span class="rotate-45 text-[11px] font-black tracking-tighter">
          ${pinText}
        </span>
      </div>

      <!-- Etiqueta de identificação -->
      <div class="mt-1 whitespace-nowrap px-2 py-0.5 rounded ${style.tagBg} border ${style.tagBorder} text-[10px] font-bold ${style.tagText} shadow-lg pointer-events-none">
        ${badgePrefix}O.S. ${cleanLabel}
      </div>
    </div>
  `;

  return L.divIcon({
    html,
    className: "custom-customer-marker",
    iconSize: [32, 44],
    iconAnchor: [16, 32],
    popupAnchor: [0, -32],
  });
}
