import { useEffect, useMemo, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  createDriverLeafletIcon,
  createCustomerLeafletIcon,
  getRouteMarkerStyle,
  ROUTE_MARKER_COLORS,
} from "./DeliveryMapMarkers";
import { getEffectiveDriverStatus, type Entregador, type OsrmRouteResult } from "@/types/delivery";
import type { Order } from "@/types/order";
import { cleanOsNumber } from "@/components/ProductionCard";

interface DeliveryMapLeafletProps {
  drivers: Entregador[];
  activeOrders: Order[];
  selectedDriverId: string | null;
  activeRoute: OsrmRouteResult | null;
  nowMs?: number;
  onSelectDriver: (driverId: string) => void;
}

export function DeliveryMapLeaflet({
  drivers,
  activeOrders,
  selectedDriverId,
  activeRoute,
  nowMs,
  onSelectDriver,
}: DeliveryMapLeafletProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const driverMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const customerMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const routeLinesRef = useRef<L.Polyline[]>([]);
  const routePolylineRef = useRef<L.Polyline | null>(null);
  const hasFittedDriversRef = useRef(false);

  const driverNameMap = useMemo(() => {
    const map = new Map<string, string>();
    drivers.forEach((d) => {
      const fullName = `${d.nome_completo}${d.sobrenome ? ` ${d.sobrenome}` : ""}`.trim();
      if (d.user_id) map.set(d.user_id, fullName);
      map.set(d.id, fullName);
    });
    return map;
  }, [drivers]);

  // Rotas com pontos de entrega plotados no mapa (para a legenda)
  const plottedRoutesLegend = useMemo(() => {
    const routeCounts = new Map<string, number>();
    activeOrders.forEach((o) => {
      const lat = Number(o.destino_latitude);
      const lng = Number(o.destino_longitude);
      if (
        o.destino_latitude !== null &&
        o.destino_latitude !== undefined &&
        o.destino_longitude !== null &&
        o.destino_longitude !== undefined &&
        Number.isFinite(lat) &&
        Number.isFinite(lng)
      ) {
        const key = o.rota_numero && ROUTE_MARKER_COLORS[o.rota_numero] ? o.rota_numero : "DEFAULT";
        routeCounts.set(key, (routeCounts.get(key) || 0) + 1);
      }
    });
    return Array.from(routeCounts.entries()).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  }, [activeOrders]);

  // 1. Inicialização do Mapa Leaflet
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    // Centro inicial: Região Metropolitana de Belo Horizonte / Primacor
    const map = L.map(mapContainerRef.current, {
      center: [-19.9167, -43.9345],
      zoom: 12,
      zoomControl: true,
    });

    // Tiles oficiais gratuitos do OpenStreetMap
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    mapInstanceRef.current = map;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // 2. Atualização reativa de marcadores dos entregadores (sem recriar o mapa)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const currentMarkers = driverMarkersRef.current;
    const activeDriverIds = new Set<string>();
    const driverCoordsList: L.LatLngExpression[] = [];

    drivers.forEach((driver) => {
      const lat = Number(driver.latitude);
      const lng = Number(driver.longitude);
      if (
        driver.latitude !== null &&
        driver.latitude !== undefined &&
        driver.longitude !== null &&
        driver.longitude !== undefined &&
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat !== 0 &&
        lng !== 0
      ) {
        activeDriverIds.add(driver.id);
        const latLng: L.LatLngExpression = [lat, lng];
        driverCoordsList.push(latLng);
        const effectiveStatus = getEffectiveDriverStatus(driver, nowMs);
        const icon = createDriverLeafletIcon(driver.nome_completo, effectiveStatus);
        const statusLabel =
          effectiveStatus === "em_entrega"
            ? "Em Entrega"
            : effectiveStatus === "disponivel"
            ? "Disponível"
            : "Offline";
        const statusClass =
          effectiveStatus === "em_entrega"
            ? "text-emerald-700"
            : effectiveStatus === "disponivel"
            ? "text-blue-700"
            : "text-slate-500";
        const fullName = `${driver.nome_completo}${driver.sobrenome ? ` ${driver.sobrenome}` : ""}`.trim();
        const popupHtml = `
          <div class="text-xs p-1">
            <strong class="font-bold text-slate-900">${fullName}</strong><br/>
            <span class="text-slate-600">Veículo: ${driver.modelo_veiculo || "Moto"} (${driver.placa_veiculo || "S/ Placa"})</span><br/>
            <span class="${statusClass} font-semibold">Status: ${statusLabel}</span>
          </div>
        `;
        const zIndexOffset = selectedDriverId === driver.id ? 1200 : effectiveStatus === "offline" ? 800 : 1000;

        if (currentMarkers.has(driver.id)) {
          // Atualiza suavemente a posição existente
          const marker = currentMarkers.get(driver.id)!;
          marker.setLatLng(latLng);
          marker.setIcon(icon);
          marker.setPopupContent(popupHtml);
          marker.setZIndexOffset(zIndexOffset);
        } else {
          // Cria novo marcador com popup
          const marker = L.marker(latLng, { icon, zIndexOffset }).addTo(map);
          marker.on("click", () => onSelectDriver(driver.id));
          marker.bindPopup(popupHtml);
          currentMarkers.set(driver.id, marker);
        }
      }
    });

    // Remove marcadores de entregadores desconectados
    currentMarkers.forEach((marker, id) => {
      if (!activeDriverIds.has(id)) {
        marker.remove();
        currentMarkers.delete(id);
      }
    });

    // Enquadra todos os entregadores com posição na primeira carga (sem motorista selecionado)
    if (!selectedDriverId && !hasFittedDriversRef.current && driverCoordsList.length > 0) {
      hasFittedDriversRef.current = true;
      if (driverCoordsList.length > 1) {
        try {
          map.fitBounds(L.latLngBounds(driverCoordsList), {
            padding: [70, 70],
            maxZoom: 14,
            animate: true,
          });
        } catch {
          // ignore
        }
      } else {
        map.setView(driverCoordsList[0], 13);
      }
    }
  }, [drivers, onSelectDriver, nowMs, selectedDriverId]);

  // 3. Atualização de marcadores dos pontos de entrega das rotas e linhas de sequência
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const currentCustMarkers = customerMarkersRef.current;
    const activeOrderIds = new Set<string>();
    const pointsByRoute = new Map<string, Array<{ lat: number; lng: number; seq: number }>>();

    // Limpa linhas anteriores de sequência das rotas
    routeLinesRef.current.forEach((line) => line.remove());
    routeLinesRef.current = [];

    activeOrders.forEach((order) => {
      const lat = Number(order.destino_latitude);
      const lng = Number(order.destino_longitude);
      if (
        order.destino_latitude !== null &&
        order.destino_latitude !== undefined &&
        order.destino_longitude !== null &&
        order.destino_longitude !== undefined &&
        Number.isFinite(lat) &&
        Number.isFinite(lng)
      ) {
        activeOrderIds.add(order.id);
        const latLng: L.LatLngExpression = [lat, lng];
        const rawTitle = order.titulo || (order as any).numero_os || "";
        const osLabel = cleanOsNumber(rawTitle) || rawTitle || "—";
        const clientLabel = order.cliente || (order as any).cliente_nome || "Cliente";
        const addressLabel = order.entrega_endereco || order.endereco_entrega || "Endereço cadastrado";
        const rota = order.rota_numero || null;
        const seq = order.rota_sequencia ?? order.ordem_parada ?? null;
        const style = getRouteMarkerStyle(rota);
        const driverLabel = order.entregador_id ? driverNameMap.get(order.entregador_id) || "Atribuído" : null;

        if (rota) {
          const list = pointsByRoute.get(rota) || [];
          list.push({ lat, lng, seq: seq ?? 999 });
          pointsByRoute.set(rota, list);
        }

        const icon = createCustomerLeafletIcon(osLabel, { rotaNumero: rota, sequencia: seq });
        const popupHtml = `
          <div class="text-xs p-1 space-y-0.5">
            <div class="flex items-center gap-1.5">
              <span class="inline-block w-2 h-2 rounded-full" style="background:${style.bgHex}"></span>
              <strong class="font-bold text-slate-900">
                ${rota ? (rota === "RETIRA" ? "RETIRA" : `Rota ${rota}`) : "Sem rota"}${seq ? ` • Parada #${seq}` : ""}
              </strong>
            </div>
            <strong class="font-bold text-rose-700 block">O.S. ${osLabel}</strong>
            <span class="font-semibold text-slate-800 block">${clientLabel}</span>
            ${driverLabel ? `<span class="text-slate-700 text-[11px] block">Entregador: <strong>${driverLabel}</strong></span>` : ""}
            <span class="text-slate-600 text-[11px] block">${addressLabel}</span>
          </div>
        `;

        if (currentCustMarkers.has(order.id)) {
          const marker = currentCustMarkers.get(order.id)!;
          marker.setLatLng(latLng);
          marker.setIcon(icon);
          marker.setPopupContent(popupHtml);
        } else {
          const marker = L.marker(latLng, { icon }).addTo(map);
          marker.bindPopup(popupHtml);
          currentCustMarkers.set(order.id, marker);
        }
      }
    });

    // Desenha linhas tracejadas sutis conectando os pontos de entrega de cada rota na ordem da sequência
    pointsByRoute.forEach((pts, rotaKey) => {
      if (pts.length < 2) return;
      const ordered = [...pts].sort((a, b) => a.seq - b.seq);
      const style = getRouteMarkerStyle(rotaKey);
      const line = L.polyline(
        ordered.map((p) => [p.lat, p.lng] as L.LatLngExpression),
        {
          color: style.lineColor,
          weight: 2.5,
          opacity: 0.65,
          dashArray: "6, 6",
        }
      ).addTo(map);
      routeLinesRef.current.push(line);
    });

    currentCustMarkers.forEach((marker, id) => {
      if (!activeOrderIds.has(id)) {
        marker.remove();
        currentCustMarkers.delete(id);
      }
    });
  }, [activeOrders, driverNameMap]);

  // 4. Renderização do traçado de rota OSRM
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (routePolylineRef.current) {
      routePolylineRef.current.remove();
      routePolylineRef.current = null;
    }

    if (activeRoute && activeRoute.geometry.length > 0) {
      const polyline = L.polyline(activeRoute.geometry, {
        color: "#0284c7",
        weight: 5,
        opacity: 0.85,
        lineCap: "round",
        lineJoin: "round",
        dashArray: undefined,
      }).addTo(map);

      routePolylineRef.current = polyline;

      // Enquadra a rota inteira na visão com padding
      try {
        map.fitBounds(polyline.getBounds(), {
          padding: [60, 60],
          maxZoom: 16,
          animate: true,
        });
      } catch {
        // Silencioso caso bounds sejam nulos
      }
    }
  }, [activeRoute]);

  // 5. Efeito de centralização ao selecionar um entregador
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !selectedDriverId) return;

    const driver = drivers.find((d) => d.id === selectedDriverId);
    if (driver?.latitude && driver?.longitude) {
      map.flyTo([driver.latitude, driver.longitude], 15, {
        duration: 1.2,
      });
    }
  }, [selectedDriverId, drivers]);

  return (
    <div className="relative w-full h-full rounded-2xl overflow-hidden border border-border shadow-inner bg-slate-950">
      <div ref={mapContainerRef} className="w-full h-full z-0" />

      {plottedRoutesLegend.length > 0 && (
        <div className="absolute bottom-3 left-3 z-[400] bg-slate-950/90 backdrop-blur-md border border-slate-700/80 rounded-xl px-2.5 py-2 shadow-xl flex flex-wrap gap-1.5 max-w-[280px]">
          {plottedRoutesLegend.map(([routeKey, count]) => {
            const style = ROUTE_MARKER_COLORS[routeKey] || ROUTE_MARKER_COLORS.DEFAULT;
            return (
              <span
                key={routeKey}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-slate-900 border border-slate-700 text-[10px] font-semibold text-slate-200"
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: style.bgHex }}
                />
                {style.label} ({count})
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
