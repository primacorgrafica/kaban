import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { createDriverLeafletIcon, createCustomerLeafletIcon } from "./DeliveryMapMarkers";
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
  const routePolylineRef = useRef<L.Polyline | null>(null);
  const hasFittedDriversRef = useRef(false);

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

  // 3. Atualização de marcadores dos clientes das O.S. ativas
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const currentCustMarkers = customerMarkersRef.current;
    const activeOrderIds = new Set<string>();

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
        const icon = createCustomerLeafletIcon(osLabel);
        const popupHtml = `
          <div class="text-xs p-1">
            <strong class="font-bold text-rose-700">O.S. ${osLabel}</strong><br/>
            <span class="font-semibold text-slate-800">${clientLabel}</span><br/>
            <span class="text-slate-600 text-[11px]">${addressLabel}</span>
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

    currentCustMarkers.forEach((marker, id) => {
      if (!activeOrderIds.has(id)) {
        marker.remove();
        currentCustMarkers.delete(id);
      }
    });
  }, [activeOrders]);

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
    </div>
  );
}
