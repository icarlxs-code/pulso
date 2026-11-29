// Paleta a partir da capa: cor dominante (histograma de matiz ponderado por saturação e brilho) e uma
// cor de destaque. Gera o tema completo do cenário (fundo, brilhos, acerto, barras).

export interface Theme {
  name: string;
  bg: string;
  bg2: string;
  accent: string;
  hit: string;
  bar: string;
  glow: string;
}

export function hslHex(h: number, s: number, l: number): string {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return [h, s, l];
}

/** Analisa os pixels (RGBA) e devolve matiz dominante, saturação média dela e um segundo matiz. */
export function dominantHues(px: Uint8ClampedArray): { hue: number; sat: number; hue2: number; colorful: boolean } {
  const bins = new Float64Array(36), satSum = new Float64Array(36);
  let colorW = 0, total = 0;
  for (let i = 0; i < px.length; i += 4) {
    const [h, s, l] = rgbToHsl(px[i], px[i + 1], px[i + 2]);
    const w = s * (1 - Math.abs(l - 0.5) * 1.6);
    total += 1;
    if (w <= 0.05) continue;
    const b = Math.floor(h / 10) % 36;
    bins[b] += w;
    satSum[b] += s * w;
    colorW += w;
  }
  // suaviza vizinhos (matiz é circular)
  const sm = bins.map((_, i) => bins[(i + 35) % 36] * 0.5 + bins[i] + bins[(i + 1) % 36] * 0.5);
  let best = 0;
  for (let i = 1; i < 36; i++) if (sm[i] > sm[best]) best = i;
  let second = (best + 12) % 36;
  for (let i = 0; i < 36; i++) {
    const dist = Math.min(Math.abs(i - best), 36 - Math.abs(i - best));
    if (dist >= 6 && sm[i] > sm[second]) second = i;
  }
  const hue = best * 10 + 5;
  return {
    hue,
    sat: bins[best] > 0 ? satSum[best] / bins[best] : 0,
    hue2: sm[second] > sm[best] * 0.25 ? second * 10 + 5 : (hue + 30) % 360,
    colorful: colorW / Math.max(1, total) > 0.04,
  };
}

/** Tema do cenário seguindo a cor do álbum. Capa sem cor (preto e branco) vira um tema neutro prateado. */
export function themeFromHues(d: { hue: number; sat: number; hue2: number; colorful: boolean }): Theme {
  if (!d.colorful) {
    return { name: 'album', bg: '#0c0d10', bg2: '#3a3d46', accent: '#c9ccd6', hit: '#ffffff', bar: '#f1f2f6', glow: '#d9dce6' };
  }
  const s = Math.round(55 + Math.min(1, d.sat) * 40);
  return {
    name: 'album',
    bg: hslHex(d.hue, Math.min(70, s), 9),
    bg2: hslHex(d.hue, s, 36),
    accent: hslHex(d.hue, Math.min(95, s + 10), 62),
    hit: hslHex(d.hue2, 90, 74),
    bar: hslHex(d.hue, 80, 92),
    glow: hslHex(d.hue, 95, 60),
  };
}

export async function themeFromImageUrl(url: string): Promise<Theme> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, 64, 64);
  return themeFromHues(dominantHues(g.getImageData(0, 0, 64, 64).data));
}
