// Catálogo de músicas: metadados, capas, áudio e charts (arquivos estáticos em public/songs).
// Camada de abstração: trocar a origem (CDN, servidor, pacote offline) não muda o resto do app.
import { ChartError, parseChart, validateChart, type RawChart } from '../game/engine/chart';
import type { Chart, Difficulty } from '../game/engine/types';
import type { ThemeColors } from '../game/render/sprites';

export interface Processamento {
  etapa: 'preparando' | 'fila' | 'baixando' | 'separando' | 'analisando' | 'gerando' | 'gravando' | 'pronta' | 'erro';
  /** 0..1 */
  p: number;
  texto: string;
  posicao?: number;
  total?: number;
  /** Quando o servidor gravou isto (ms). */
  atualizado: number;
  motor?: string;
  versao?: string;
  motivo?: string;
}

export interface SongMeta {
  id: string;
  title: string;
  artist: string;
  genre: string;
  bpm: number;
  duration: number;
  offset: number;
  firstSound: number;
  description: string;
  theme: ThemeColors & { name: string };
  unlockStars: number;
  tutorial: boolean;
  cover: string;
  audio: { file: string; codec: string; bitrateKbps: number; sampleRate: number; channels: number; bytes: number };
  charts: Record<Difficulty, { file: string; notes: number; version: string }>;
  license: { status: string; type: string; notes: string };
  credits: string;
  /** Estilo e instrumentos identificados pelo motor no servidor (modelo treinado + faixas separadas). */
  estilo?: { id: string; nome: string; confianca: number; segundo?: string };
  instrumentos?: string[];
  /** Andamento do processamento no servidor (gravado pelo motor enquanto refaz a música). */
  processamento?: Processamento;
  /** Música enviada pelo jogador: tudo fica no aparelho. */
  local?: { audioUrl: string; coverUrl: string; charts: Record<Difficulty, RawChart> };
}

const BASE = `${import.meta.env.BASE_URL}songs/`;

let catalogPromise: Promise<SongMeta[]> | null = null;
const charts = new Map<string, Promise<Chart>>();

export class CatalogError extends Error {}

export function loadCatalog(force = false): Promise<SongMeta[]> {
  if (!catalogPromise || force) {
    catalogPromise = fetch(`${BASE}catalog.json`, { cache: 'no-cache' })
      .then((r) => {
        if (!r.ok) throw new CatalogError(`Catálogo indisponível (HTTP ${r.status})`);
        return r.json();
      })
      .then((j: { songs: SongMeta[] }) => j.songs)
      .catch((e) => {
        catalogPromise = null;
        throw e instanceof CatalogError ? e : new CatalogError('Sem conexão para carregar o catálogo');
      });
  }
  return catalogPromise;
}

export function songFile(song: SongMeta, file: string): string {
  return `${BASE}${song.id}/${file}`;
}

export function coverUrl(song: SongMeta): string {
  return song.local ? song.local.coverUrl : songFile(song, song.cover);
}

export function audioUrl(song: SongMeta): string {
  return song.local ? song.local.audioUrl : songFile(song, song.audio.file);
}

/** Esquece os charts já lidos de uma música (foram refeitos). */
export function forgetCharts(songId: string): void {
  for (const k of [...charts.keys()]) if (k.startsWith(`${songId}/`)) charts.delete(k);
}

export function loadChart(song: SongMeta, difficulty: Difficulty): Promise<Chart> {
  const key = `${song.id}/${difficulty}`;
  let p = charts.get(key);
  if (!p && song.local) {
    const raw = song.local.charts[difficulty];
    p = Promise.resolve().then(() => parseChart(raw));
    charts.set(key, p);
  }
  if (!p) {
    p = fetch(songFile(song, song.charts[difficulty].file))
      .then((r) => {
        if (!r.ok) throw new CatalogError(`Chart indisponível (HTTP ${r.status})`);
        return r.json() as Promise<RawChart>;
      })
      .then((raw) => {
        const chart = parseChart(raw);
        const errors = validateChart(chart).filter((i) => i.level === 'error');
        if (errors.length) throw new ChartError(`Chart inválido: ${errors[0].message}`);
        return chart;
      })
      .catch((e) => {
        charts.delete(key);
        throw e;
      });
    charts.set(key, p);
  }
  return p;
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Imagem indisponível'));
    img.src = url;
  });
}
