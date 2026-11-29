// Músicas repetidas: a mesma música enviada mais de uma vez (mesmo arquivo, ou o mesmo título com a mesma
// duração, mesmo que o nome do arquivo mude: "Música (1).mp3", "copy of…", "official video"…).
import type { SongMeta } from './catalog';

/** Título normalizado: sem acento, caixa, extensão, numeração de cópia e enfeites de nome de arquivo. */
export function normTitle(t: string): string {
  return t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\.(mp3|m4a|wav|ogg|aac|flac|mp4|mov|webm)$/g, '')
    .replace(/\((official|lyric|lyrics|audio|video|clipe|oficial)[^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(official|lyric|lyrics|video|audio|clipe|oficial|copy|copia|copy of|hd|hq)\b/g, ' ')
    .replace(/\(\d+\)|\s-\s?\d+$|_\d+$/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function artistOf(s: { artist?: string }): string {
  const a = normTitle(s.artist ?? '');
  return a === 'minha musica' ? '' : a;
}

/** A mesma música? Mesmo arquivo (impressão) ou mesmo título (e artista, quando há) com duração a até 1,5 s. */
export function sameSong(a: SongMeta, b: SongMeta): boolean {
  const ha = (a as { fileHash?: string }).fileHash, hb = (b as { fileHash?: string }).fileHash;
  if (ha && hb && ha === hb) return true;
  const ta = normTitle(a.title), tb = normTitle(b.title);
  if (!ta || ta !== tb) return false;
  const aa = artistOf(a), ab = artistOf(b);
  if (aa && ab && aa !== ab) return false;
  return Math.abs((a.duration ?? 0) - (b.duration ?? 0)) <= 1.5;
}

/** Qual cópia fica: a corrigida à mão, senão a processada pelo motor de faixas, senão a mais antiga (a primeira da lista). */
function rank(s: SongMeta): number {
  const v = Object.values(s.local?.charts ?? {}).map((c) => (c as { version?: string })?.version ?? '').join(' ');
  return v.includes('+editado') ? 2 : v.includes('+motor') ? 1 : 0;
}

/** Tira as repetidas da lista (mantém a ordem da primeira aparição de cada música). */
export function dedupeSongs(list: SongMeta[]): SongMeta[] {
  const out: SongMeta[] = [];
  for (const s of list) {
    const i = out.findIndex((o) => sameSong(o, s));
    if (i < 0) out.push(s);
    else if (rank(s) > rank(out[i])) out[i] = s;
  }
  return out;
}

/** Já existe na plataforma? Devolve a música existente. */
export function findExisting(list: SongMeta[], cand: { title: string; artist?: string; duration: number; fileHash?: string }): SongMeta | null {
  return list.find((s) => sameSong(s, cand as SongMeta)) ?? null;
}

/** Impressão do arquivo (SHA-256 dos bytes). */
export async function fileHash(bytes: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(d).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
}
