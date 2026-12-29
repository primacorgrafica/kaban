import { useEffect, useRef } from "react";

interface FireworksOverlayProps {
  enabled: boolean;
}

interface Rocket {
  x: number;
  y: number;
  vy: number;
  targetY: number;
  color: string;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  alpha: number;
  decay: number;
  size: number;
  color: string;
}

// Paleta discreta e elegante de Ano Novo (dourado champanhe, branco quente, prata e rosé sutil)
const NEW_YEAR_PALETTE = [
  "#FDE68A", // champanhe dourado
  "#FBBF24", // dourado quente
  "#FFFBEB", // branco quente
  "#BAE6FD", // azul-gelo discreto
  "#FBCFE8", // rosé sutil
];

/**
 * Sobreposição leve e discreta de fogos de artifício de Ano Novo para o Painel PCP.
 * Usa Canvas 2D com `pointer-events-none`, baixa densidade e opacidade controlada
 * para comemorar sem prejudicar a leitura operacional.
 */
export function FireworksOverlay({ enabled }: FireworksOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    if (typeof window === "undefined") return;

    const prefersReduced =
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let nextLaunchAt = performance.now() + 450;

    const rockets: Rocket[] = [];
    const sparks: Spark[] = [];

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const launchRocket = () => {
      if (rockets.length >= 3) return;
      // Distribui mais nas laterais e topo para não poluir o centro da tabela
      const sideBias = Math.random();
      let x = width * (0.1 + Math.random() * 0.8);
      if (sideBias < 0.35) {
        x = width * (0.06 + Math.random() * 0.24);
      } else if (sideBias > 0.65) {
        x = width * (0.7 + Math.random() * 0.24);
      }

      const color = NEW_YEAR_PALETTE[Math.floor(Math.random() * NEW_YEAR_PALETTE.length)];
      const targetY = height * (0.12 + Math.random() * 0.32);

      rockets.push({
        x,
        y: height * 0.72 + Math.random() * height * 0.18,
        vy: -(4.2 + Math.random() * 1.8),
        targetY,
        color,
      });
    };

    const explode = (rocket: Rocket) => {
      const count = 24 + Math.floor(Math.random() * 14);
      const secondaryColor =
        NEW_YEAR_PALETTE[Math.floor(Math.random() * NEW_YEAR_PALETTE.length)];

      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.18;
        const speed = 0.9 + Math.random() * 2.1;
        sparks.push({
          x: rocket.x,
          y: rocket.y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          alpha: 0.58 + Math.random() * 0.2,
          decay: 0.008 + Math.random() * 0.007,
          size: 1.2 + Math.random() * 1.5,
          color: i % 3 === 0 ? secondaryColor : rocket.color,
        });
      }
    };

    resize();
    window.addEventListener("resize", resize);

    let lastTime = performance.now();

    const frame = (now: number) => {
      const dt = Math.min((now - lastTime) / 16.67, 2.5);
      lastTime = now;

      ctx.clearRect(0, 0, width, height);

      if (now >= nextLaunchAt) {
        launchRocket();
        // Intervalo discreto entre fogos (1.9s a 3.6s)
        nextLaunchAt = now + 1900 + Math.random() * 1700;
      }

      // Atualiza foguetes em subida
      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        r.y += r.vy * dt;

        ctx.save();
        ctx.globalAlpha = 0.42;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(r.x, r.y + 12);
        ctx.lineTo(r.x, r.y);
        ctx.stroke();

        ctx.fillStyle = "#FFFBEB";
        ctx.beginPath();
        ctx.arc(r.x, r.y, 1.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        if (r.y <= r.targetY) {
          explode(r);
          rockets.splice(i, 1);
        }
      }

      // Atualiza partículas do estouro
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vx *= Math.pow(0.985, dt);
        s.vy = s.vy * Math.pow(0.985, dt) + 0.025 * dt;
        s.alpha -= s.decay * dt;

        if (s.alpha <= 0.02) {
          sparks.splice(i, 1);
          continue;
        }

        ctx.save();
        ctx.globalAlpha = s.alpha;
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
        ctx.fill();

        // Halo bem suave apenas nas partículas maiores
        if (s.size > 2.0) {
          ctx.globalAlpha = s.alpha * 0.25;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.size * 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none select-none z-[25]"
    />
  );
}
