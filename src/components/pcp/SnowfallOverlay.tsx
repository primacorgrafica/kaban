import { useMemo } from "react";

interface SnowfallOverlayProps {
  enabled: boolean;
}

interface SnowflakeSpec {
  id: number;
  leftPct: number;
  sizePx: number;
  opacity: number;
  durationSec: number;
  delaySec: number;
  swayPx: number;
  rotateDeg: number;
  variant: 0 | 1 | 2;
}

/**
 * Gera uma distribuição determinística de flocos de neve em SVG
 * para manter 60fps via GPU (`transform`) sem recalcular a cada render.
 */
function generateSnowflakes(count: number): SnowflakeSpec[] {
  const flakes: SnowflakeSpec[] = [];
  for (let i = 0; i < count; i++) {
    // Distribuição pseudo-aleatória determinística (golden ratio / LCG simples)
    const s1 = ((i * 73 + 19) % 100) / 100;
    const s2 = ((i * 37 + 53) % 100) / 100;
    const s3 = ((i * 97 + 11) % 100) / 100;
    const s4 = ((i * 61 + 43) % 100) / 100;

    // Profundidade visual: flocos menores caem mais devagar e ficam mais sutis
    const sizePx = Math.round(9 + s1 * 12); // 9px a 21px
    const opacity = Number((0.38 + s2 * 0.22).toFixed(2)); // ~0.38 a 0.60 (~50% média)
    const durationSec = Number((12 + (1 - s1) * 11 + s3 * 3).toFixed(1)); // 12s a 26s
    const delaySec = Number((-s4 * durationSec).toFixed(1)); // Já inicia distribuído na tela
    const swayPx = Math.round((s2 - 0.5) * 44); // -22px a +22px lateral
    const rotateDeg = i % 2 === 0 ? Math.round(120 + s3 * 180) : Math.round(-120 - s3 * 180);

    flakes.push({
      id: i,
      leftPct: Number((s4 * 98 + 1).toFixed(2)),
      sizePx,
      opacity,
      durationSec,
      delaySec,
      swayPx,
      rotateDeg,
      variant: (i % 3) as 0 | 1 | 2,
    });
  }
  return flakes;
}

function SnowflakeSvg({ variant, size }: { variant: 0 | 1 | 2; size: number }) {
  if (variant === 0) {
    // Cristal clássico de 6 pontas ramificado
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <g stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07" />
          <path d="M10 4.5L12 6.5L14 4.5M10 19.5L12 17.5L14 19.5M4.5 10L6.5 12L4.5 14M19.5 10L17.5 12L19.5 14" />
        </g>
      </svg>
    );
  }

  if (variant === 1) {
    // Estrela cristalina minimalista de 6 pontas
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <g stroke="#FFFFFF" strokeWidth="1.7" strokeLinecap="round">
          <line x1="12" y1="2.5" x2="12" y2="21.5" />
          <line x1="3.77" y1="7.25" x2="20.23" y2="16.75" />
          <line x1="20.23" y1="7.25" x2="3.77" y2="16.75" />
          <circle cx="12" cy="12" r="2.1" fill="#FFFFFF" stroke="none" />
        </g>
      </svg>
    );
  }

  // Floco geométrico delicado (estrela de 8 pontas fina)
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M12 3L13.6 9.4L20 11L13.6 12.6L12 19L10.4 12.6L4 11L10.4 9.4L12 3Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

export function SnowfallOverlay({ enabled }: SnowfallOverlayProps) {
  const flakes = useMemo(() => generateSnowflakes(34), []);

  if (!enabled) return null;

  return (
    <>
      <style>{`
        @keyframes pcp-snow-fall {
          0% {
            transform: translate3d(0, -8vh, 0) rotate(0deg);
          }
          50% {
            transform: translate3d(var(--snow-sway, 12px), 50vh, 0) rotate(calc(var(--snow-rot, 180deg) * 0.5));
          }
          100% {
            transform: translate3d(calc(var(--snow-sway, 12px) * -0.4), 108vh, 0) rotate(var(--snow-rot, 180deg));
          }
        }
        .pcp-snow-flake {
          position: absolute;
          top: -24px;
          will-change: transform;
          animation-name: pcp-snow-fall;
          animation-timing-function: linear;
          animation-iteration-count: infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .pcp-snow-overlay {
            display: none !important;
          }
        }
      `}</style>
      <div
        aria-hidden="true"
        className="pcp-snow-overlay fixed inset-0 pointer-events-none select-none overflow-hidden z-[25]"
      >
        {flakes.map((flake) => (
          <div
            key={flake.id}
            className="pcp-snow-flake"
            style={
              {
                left: `${flake.leftPct}%`,
                opacity: flake.opacity,
                animationDuration: `${flake.durationSec}s`,
                animationDelay: `${flake.delaySec}s`,
                "--snow-sway": `${flake.swayPx}px`,
                "--snow-rot": `${flake.rotateDeg}deg`,
              } as React.CSSProperties
            }
          >
            <SnowflakeSvg variant={flake.variant} size={flake.sizePx} />
          </div>
        ))}
      </div>
    </>
  );
}
