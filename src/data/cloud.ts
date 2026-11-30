// Nuvem (Supabase): músicas enviadas por qualquer pessoa ficam disponíveis para todos.
// A chave publicável é pública por design; as regras de acesso estão em supabase/schema.sql.
import { createClient } from '@supabase/supabase-js';
import type { SongMeta } from './catalog';
import type { UserSongRecord } from './storage/storage';
import type { RawChart } from '../game/engine/chart';

const SUPABASE_URL = 'https://iplntqahpsrauwfnkjdm.supabase.co';
const SUPABASE_KEY = 'sb_publishable_HVDDDofJfb-nhhFaRL_GFw_IeVaXwhm';
const BUCKET = 'songs';

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });

interface SongRow {
  id: string;
  meta: Record<string, unknown>;
  charts: Record<string, RawChart>;
  audio_path: string;
  cover_path: string;
  created_at: number;
}

function publicUrl(path: string): string {
  return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

/** Lista as músicas publicadas na nuvem, já no formato usado pelo catálogo. */
export async function listRemoteSongs(): Promise<SongMeta[]> {
  const { data, error } = await sb
    .from('songs')
    .select('id, meta, charts, audio_path, cover_path, created_at')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) throw error;
  // música excluída no app (marcada no banco quando a regra de exclusão ainda não foi criada): some para todos
  return (data as SongRow[]).filter((r) => !(r.meta as { removida?: number } | null)?.removida).map((r) => ({
    ...(r.meta as unknown as SongMeta),
    id: r.id,
    local: {
      audioUrl: publicUrl(r.audio_path),
      coverUrl: publicUrl(r.cover_path),
      charts: r.charts as never,
    },
  }));
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  return (await fetch(dataUrl)).blob();
}

/** Envia uma música local para a nuvem (áudio, capa e charts). Idempotente pelo id. */
export async function publishSong(rec: UserSongRecord): Promise<void> {
  const audioPath = `${rec.id}/audio`;
  const coverPath = `${rec.id}/cover.webp`;
  const cover = await dataUrlToBlob(rec.cover);

  const up1 = await sb.storage.from(BUCKET).upload(audioPath, rec.audio, {
    contentType: rec.audio.type || 'application/octet-stream',
    upsert: true,
  });
  if (up1.error) throw up1.error;
  const up2 = await sb.storage.from(BUCKET).upload(coverPath, cover, { contentType: 'image/webp', upsert: true });
  if (up2.error) throw up2.error;

  const { local: _local, ...meta } = rec.meta as Record<string, unknown>;
  void _local;
  const { error } = await sb.from('songs').upsert({
    id: rec.id,
    meta,
    charts: rec.charts,
    audio_path: audioPath,
    cover_path: coverPath,
    created_at: rec.createdAt,
  });
  if (error) throw error;
}

/** Troca os charts de uma música já publicada (charts refeitos por uma versão nova do gerador). */
export async function updateRemoteCharts(id: string, charts: Record<string, RawChart>): Promise<void> {
  const { error } = await sb.from('songs').update({ charts }).eq('id', id);
  if (error) throw error;
}

/** Endereço público da análise do motor de faixas de uma música (gerada no servidor; pode não existir). */
export function motorAnalysisUrl(id: string): string {
  return publicUrl(`${id}/analise.json`);
}

/**
 * Exclui a música do banco de dados (para todo mundo). Primeiro tenta apagar de verdade a linha e os arquivos
 * (precisa das regras de exclusão de supabase/schema.sql); se o banco ainda não deixa apagar, marca a música
 * como excluída no próprio banco, e ela some da lista de todos do mesmo jeito. Lança erro se não conseguiu
 * (sem conexão): o app guarda o pedido e tenta de novo.
 */
export async function deleteRemoteSong(id: string): Promise<void> {
  const del = await sb.from('songs').delete().eq('id', id).select('id');
  if (!del.error && del.data && del.data.length) {
    await sb.storage.from(BUCKET).remove([`${id}/audio`, `${id}/cover.webp`, `${id}/analise.json`]).catch(() => undefined);
    return;
  }
  const { data: row, error } = await sb.from('songs').select('meta').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!row) return; // já não está no banco
  const meta = { ...((row as { meta: Record<string, unknown> }).meta ?? {}), removida: Date.now() };
  const upd = await sb.from('songs').update({ meta }).eq('id', id).select('id');
  if (upd.error) throw upd.error;
  if (!upd.data?.length) throw new Error('O banco recusou a exclusão');
}

/** Limite de arquivos do plano gratuito do Supabase (o banco de dados em si quase não pesa: só notas). */
export const STORAGE_LIMIT_BYTES = 1024 ** 3;

export interface Capacity {
  usedBytes: number;
  songs: number;
  avgSongBytes: number;
  /** Quantas músicas ainda cabem, com a média das que já estão lá. */
  remaining: number;
}

/** Espaço usado no armazenamento de arquivos (áudio, capa, análise) e quantas músicas ainda cabem. */
export async function storageCapacity(): Promise<Capacity> {
  const list = async (prefix: string) => {
    const { data, error } = await sb.storage.from(BUCKET).list(prefix, { limit: 1000 });
    if (error) throw error;
    return data ?? [];
  };
  const folders = (await list('')).map((f) => f.name);
  let used = 0;
  let audioBytes = 0;
  let audioCount = 0;
  for (let i = 0; i < folders.length; i += 6) {
    const parts = await Promise.all(folders.slice(i, i + 6).map((f) => list(f).catch(() => [])));
    for (const files of parts) {
      for (const x of files) {
        const size = Number((x.metadata as { size?: number } | null)?.size ?? 0);
        used += size;
        if (x.name.startsWith('audio')) {
          audioBytes += size;
          audioCount++;
        }
      }
    }
  }
  const songs = audioCount;
  // cada música: o áudio + capa e análise (~1 MB)
  const avg = songs ? used / songs : 12 * 1024 ** 2;
  void audioBytes;
  return { usedBytes: used, songs, avgSongBytes: avg, remaining: Math.max(0, Math.floor((STORAGE_LIMIT_BYTES - used) / avg)) };
}
