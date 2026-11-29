// Ícones próprios do Pulso: grade 24×24, traço 2 px, pontas arredondadas (linguagem única).
import type { SVGProps } from 'react';

const PATHS: Record<string, string> = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M18 6L6 18',
  pause: 'M9 5v14M15 5v14',
  play: 'M8 5l11 7-11 7z',
  restart: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5',
  settings:
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  music: 'M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  lock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
  check: 'M5 12l5 5L20 7',
  trophy: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01',
  sound: 'M11 5L6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14',
  timer: 'M12 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 10v4l2 2M9 2h6',
  download: 'M12 3v12M7 10l5 5 5-5M5 21h14',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  sort: 'M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  vibrate: 'M9 4h6v16H9zM5 8v8M19 8v8M2 10v4M22 10v4',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  flame: 'M12 22c4 0 7-3 7-7 0-4-3-6-4-9-1 3-3 4-4 4 0-2 0-4-2-6-1 4-4 6-4 11 0 4 3 7 7 7z',
  hand: 'M8 13V5a2 2 0 0 1 4 0v6M12 11V4a2 2 0 0 1 4 0v7M16 11V6a2 2 0 0 1 4 0v8a8 8 0 0 1-8 8h-1a7 7 0 0 1-6-3.4L3 15a2 2 0 0 1 3.4-2.1L8 15',
  wifiOff: 'M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.7M19 13a10 10 0 0 0-2-1.4M12 20h.01',
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 24, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/**
 * Símbolo da HIQUESTAR (original): uma tecla do jogo vista de frente, com duas hastes formando um "H" e a
 * barra de luz da tecla atravessando no meio. `light` = cor da barra (segue o tema da música).
 */
export function Logo({ size = 64, light = '#ff3ea5', tile = '#0d0f14', glyph = '#ffffff' }: { size?: number; light?: string; tile?: string; glyph?: string }) {
  const id = `hq-${light.replace('#', '')}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-label="HIQUESTAR" role="img">
      <defs>
        <linearGradient id={`${id}-t`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3a3f4b" />
          <stop offset="0.18" stopColor={tile} />
          <stop offset="1" stopColor={tile} />
        </linearGradient>
        <filter id={`${id}-g`} x="-40%" y="-200%" width="180%" height="500%">
          <feGaussianBlur stdDeviation="2.2" />
        </filter>
      </defs>
      <rect x="4" y="6" width="56" height="54" rx="13" fill="#000" opacity="0.35" />
      <rect x="4" y="3" width="56" height="54" rx="13" fill={`url(#${id}-t)`} />
      <rect x="15" y="13" width="9" height="35" rx="4.5" fill={glyph} />
      <rect x="40" y="13" width="9" height="35" rx="4.5" fill={glyph} />
      <rect x="11" y="27.5" width="42" height="6" rx="3" fill={light} filter={`url(#${id}-g)`} />
      <rect x="13" y="28.5" width="38" height="4" rx="2" fill="#fff" />
    </svg>
  );
}

/** Logotipo completo: símbolo + nome. */
export function Wordmark({ size = 96, light, dark }: { size?: number; light?: string; dark?: boolean }) {
  return (
    <span className={`wordmark${dark ? ' wordmark--dark' : ''}`} style={{ ['--wm' as string]: `${size}px` }}>
      <Logo size={size} light={light} />
      <span className="wordmark__name">HIQUESTAR</span>
      <span className="wordmark__tag">Toque a sua música</span>
    </span>
  );
}
