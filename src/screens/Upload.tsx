import { useEffect, useRef, useState } from 'react';
import { back, navigate } from '../app/nav';
import { addUserSong, audio, getState, queueVoice, useApp } from '../app/store';
import { STORAGE_LIMIT_BYTES, storageCapacity, type Capacity } from '../data/cloud';
import { fileHash, findExisting } from '../data/dedupe';
import type { UserSongRecord } from '../data/storage/storage';
import { readTags } from '../data/media-tags';
import { themeFromImageUrl } from '../data/palette';
import type { RawChart } from '../game/engine/chart';
import type { Difficulty } from '../game/engine/types';
import { Button, ScreenHeader } from '../ui/components';
import { Icon } from '../ui/icons';

type LiveOnset = { t: number; band: 'low' | 'mid' | 'high'; kind?: string; s: number; sus: number };
type Phase = 'idle' | 'decoding' | 'analyzing' | 'saving' | 'done' | 'error';
type SongResult = { id: string; bpm: number; counts: Record<Difficulty, number>; steady: boolean };

// famílias de instrumento: voz e melodia, bateria e percussão, baixo
type Family = 'melodia' | 'bateria' | 'baixo';
const FAMILY_COLOR: Record<Family, string> = { melodia: '#7dff9b', bateria: '#ff5b7f', baixo: '#c86bff' };
const FAMILY_ROW: Record<Family, number> = { melodia: 0.22, bateria: 0.5, baixo: 0.78 };
const familyOf = (o: { band: 'low' | 'mid' | 'high'; kind?: string }): Family => {
  const k = o.kind;
  if (k === 'kick' || k === 'snare' || k === 'hihat' || k === 'cymbal') return 'bateria';
  if (k === 'bass') return 'baixo';
  if (k) return 'melodia';
  return o.band === 'low' ? 'baixo' : o.band === 'high' ? 'bateria' : 'melodia';
};

function hashHue(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}

function hsl(h: number, s: number, l: number): string {
  // converte para #rrggbb (os temas usam hex)
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/** Capa gerada para a música enviada: gradiente do tema, anéis de disco e a onda real da música. */
function makeCover(peaks: Float32Array, hue: number): string {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(S / 2, S * 0.6, 0, S / 2, S * 0.6, S * 0.75);
  grd.addColorStop(0, hsl(hue, 75, 45));
  grd.addColorStop(1, hsl(hue, 60, 10));
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(255,255,255,0.12)';
  for (let r = 30; r < S; r += 34) {
    g.beginPath();
    g.arc(S / 2, S * 0.6, r, 0, Math.PI * 2);
    g.stroke();
  }
  g.fillStyle = hsl((hue + 30) % 360, 90, 75);
  const n = 64;
  for (let i = 0; i < n; i++) {
    const v = peaks[Math.floor((i / n) * peaks.length)] ?? 0;
    const h = 20 + v * S * 0.45;
    g.fillRect(S * 0.08 + (i * S * 0.84) / n, S * 0.5 - h / 2, (S * 0.84) / n - 3, h);
  }
  return c.toDataURL('image/webp', 0.85);
}

const isVideo = (f: File) => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|3gp)$/i.test(f.name);

/** Áudio decodificado → WAV 16 bits (usado quando a fonte é um vídeo: guarda só o som, não o vídeo). */
function encodeWav(buf: AudioBuffer): Blob {
  const ch = Math.min(2, buf.numberOfChannels), sr = buf.sampleRate, n = buf.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, sr, true); out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
  str(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    const v = Math.max(-1, Math.min(1, data[c][i]));
    out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    o += 2;
  }
  return new Blob([out.buffer], { type: 'audio/wav' });
}

/** Imagem quadrada 512 px (recorte central) em WebP. */
function squareCover(src: CanvasImageSource, w: number, h: number): string {
  const S = 512, c = document.createElement('canvas');
  c.width = c.height = S;
  const k = Math.min(w, h);
  c.getContext('2d')!.drawImage(src, (w - k) / 2, (h - k) / 2, k, k, 0, 0, S, S);
  return c.toDataURL('image/webp', 0.88);
}

async function coverFromImage(file: Blob): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return squareCover(img, img.naturalWidth, img.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Quadro do vídeo (a 30% da duração) como capa. */
async function coverFromVideo(file: File): Promise<string | null> {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = url;
    await new Promise<void>((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error('vídeo')); });
    if (!v.videoWidth) return null;
    v.currentTime = Math.min(v.duration * 0.3, 30);
    await new Promise<void>((res) => { v.onseeked = () => res(); setTimeout(res, 3000); });
    return squareCover(v, v.videoWidth, v.videoHeight);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Envio de música: decodifica, analisa no Web Worker mostrando as notas ao vivo e salva no aparelho. */
export function Upload() {
  const [coverPick, setCoverPick] = useState<string | null>(null);
  const coverRef = useRef<string | null>(null);
  const savedRef = useRef<UserSongRecord | null>(null);
  const chooseCover = async (f: File) => {
    try {
      const url = await coverFromImage(f);
      coverRef.current = url;
      setCoverPick(url);
      // música já salva: troca a capa dela e o cenário passa a seguir as cores da nova capa
      if (savedRef.current) {
        const theme = await themeFromImageUrl(url).catch(() => null);
        const meta = theme ? { ...savedRef.current.meta, theme } : savedRef.current.meta;
        savedRef.current = { ...savedRef.current, cover: url, meta };
        await addUserSong(savedRef.current);
      }
    } catch {
      setError('Não foi possível abrir essa imagem.');
    }
  };
  const [phase, setPhase] = useState<Phase>('idle');
  const [stage, setStage] = useState('');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [results, setResults] = useState<SongResult[]>([]);
  const [queue, setQueue] = useState({ done: 0, total: 0 });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const peaksRef = useRef<Float32Array | null>(null);
  const onsetsRef = useRef<LiveOnset[]>([]);
  const durRef = useRef(1);
  const progRef = useRef(0);
  const workerRef = useRef<Worker | null>(null);

  useEffect(() => () => workerRef.current?.terminate(), []);

  // desenho ao vivo: forma de onda + ataques encontrados em 3 faixas
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = canvasRef.current;
      if (!c) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = c.clientWidth, H = c.clientHeight;
      if (c.width !== Math.round(W * dpr)) {
        c.width = Math.round(W * dpr);
        c.height = Math.round(H * dpr);
      }
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      const peaks = peaksRef.current;
      if (peaks) {
        g.fillStyle = 'rgba(255,255,255,0.14)';
        for (let i = 0; i < peaks.length; i++) {
          const x = (i / peaks.length) * W;
          const h = Math.max(1, peaks[i] * H * 0.9);
          g.fillRect(x, H / 2 - h / 2, Math.max(1, W / peaks.length - 0.5), h);
        }
      }
      const scan = progRef.current * W;
      for (const o of onsetsRef.current) {
        const x = (o.t / durRef.current) * W;
        if (x > scan + 1) continue;
        const fam = familyOf(o);
        const y = FAMILY_ROW[fam] * H;
        g.fillStyle = FAMILY_COLOR[fam];
        g.globalAlpha = 0.35 + 0.65 * o.s;
        const w = o.sus >= 0.45 ? Math.max(3, (o.sus / durRef.current) * W) : 3;
        g.fillRect(x, y - 3, w, 6);
      }
      g.globalAlpha = 1;
      if (progRef.current > 0 && progRef.current < 1) {
        g.fillStyle = '#ffffff';
        g.fillRect(scan, 0, 2, H);
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, []);

  /** Analisa e salva uma música. Lança erro se não der; quem chama decide o que mostrar. */
  const processOne = async (file: File): Promise<SongResult> => {
    setName(file.name.replace(/\.[^.]+$/, ''));
    onsetsRef.current = [];
    progRef.current = 0;
    setPhase('decoding');
    setStage(isVideo(file) ? 'Tirando o áudio do vídeo…' : 'Abrindo a música…');
    savedRef.current = null;
    setProgress(0.02);
    {
      const ctx = await audio.ensure();
      const bytes = await file.arrayBuffer();
      // metadados do arquivo (MP3 ID3 / M4A): título, artista e capa do álbum
      const tags = readTags(bytes);
      const embedded = tags.cover ? await coverFromImage(tags.cover).catch(() => null) : null;
      if (embedded && !coverRef.current) setCoverPick(embedded);
      if (tags.title) setName(tags.title);
      let buf: AudioBuffer;
      try {
        buf = await ctx.decodeAudioData(bytes.slice(0));
      } catch {
        throw new Error(
          isVideo(file)
            ? 'Não foi possível tirar o áudio deste vídeo neste aparelho. Tente um MP4 (H.264/AAC).'
            : 'Este formato de áudio não abriu neste aparelho. Tente MP3, M4A ou WAV.',
        );
      }
      if (buf.duration < 20) throw new Error('A música precisa ter pelo menos 20 segundos.');
      // a mesma música não entra duas vezes na plataforma (mesmo arquivo, ou mesmo título e duração)
      const hash = await fileHash(bytes).catch(() => undefined);
      const early = tags.title || file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
      const dup = findExisting(getState().catalog, { title: early, artist: tags.artist, duration: buf.duration, fileHash: hash });
      if (dup) throw new Error(`Essa música já está na plataforma ("${dup.title}"). Ela não foi enviada de novo.`);
      const n = buf.length;
      const mono = new Float32Array(n);
      for (let ch = 0; ch < buf.numberOfChannels; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < n; i++) mono[i] += d[i] / buf.numberOfChannels;
      }
      const cols = 360;
      const peaks = new Float32Array(cols);
      const step = Math.floor(n / cols);
      let pmax = 1e-9;
      for (let c2 = 0; c2 < cols; c2++) {
        let m = 0;
        for (let i = c2 * step; i < (c2 + 1) * step; i += 32) m = Math.max(m, Math.abs(mono[i]));
        peaks[c2] = m;
        pmax = Math.max(pmax, m);
      }
      for (let c2 = 0; c2 < cols; c2++) peaks[c2] /= pmax;
      peaksRef.current = peaks;
      durRef.current = buf.duration;
      setPhase('analyzing');
      const id = `minha-${Date.now().toString(36)}`;
      const worker = new Worker(new URL('../analysis/worker.ts', import.meta.url), { type: 'module' });
      workerRef.current = worker;
      const done = await new Promise<{ analysis: { bpm: number; offset: number; duration: number; firstSound: number; steady: boolean }; charts: Record<Difficulty, RawChart> }>((resolve, reject) => {
        worker.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'progress') {
            setStage(m.stage);
            setProgress(m.p);
            progRef.current = Math.min(1, m.p / 0.6);
            if (m.onsets) onsetsRef.current = m.onsets;
          } else if (m.type === 'done') resolve(m);
          else reject(new Error(m.message));
        };
        worker.onerror = () => reject(new Error('A análise falhou neste aparelho.'));
        worker.postMessage({ pcm: mono, sampleRate: buf.sampleRate, id }, [mono.buffer]);
      });
      worker.terminate();
      progRef.current = 1;
      setPhase('saving');
      setStage('Salvando no aparelho…');
      const hue = hashHue(file.name);
      const a = done.analysis;
      const counts = { normal: done.charts.normal.notes.length, hard: done.charts.hard.notes.length, extreme: done.charts.extreme.notes.length };
      const title = tags.title || file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Minha música';
      // capa: a escolhida pelo jogador; senão a do álbum (metadados); senão um quadro do vídeo; senão a gerada
      const cover = coverRef.current ?? embedded ?? (isVideo(file) ? await coverFromVideo(file) : null) ?? makeCover(peaks, hue);
      const albumTheme = cover !== null && (coverRef.current || embedded || isVideo(file)) ? await themeFromImageUrl(cover).catch(() => null) : null;
      const meta = {
        id,
        fileHash: hash,
        title,
        artist: tags.artist || 'Minha música',
        genre: 'Importada',
        bpm: Math.round(a.bpm * 100) / 100,
        duration: a.duration,
        offset: a.offset,
        firstSound: a.firstSound,
        description: `Notas criadas automaticamente a partir do áudio (${a.steady ? 'andamento constante' : 'andamento livre'}).`,
        // o cenário inteiro segue as cores do álbum (capa verde → cenário verde)
        theme: albumTheme ?? { name: 'import', bg: hsl(hue, 60, 9), bg2: hsl(hue, 70, 38), accent: hsl(hue, 85, 65), hit: hsl((hue + 25) % 360, 90, 75), bar: hsl(hue, 80, 92), glow: hsl(hue, 90, 62) },
        unlockStars: 0,
        tutorial: false,
        cover: 'cover',
        audio: { file: file.name, codec: file.type || 'audio', bitrateKbps: 0, sampleRate: buf.sampleRate, channels: buf.numberOfChannels, bytes: file.size },
        charts: {
          normal: { file: '', notes: counts.normal, version: done.charts.normal.version },
          hard: { file: '', notes: counts.hard, version: done.charts.hard.version },
          extreme: { file: '', notes: counts.extreme, version: done.charts.extreme.version },
        },
        license: { status: 'uso pessoal', type: 'Arquivo do próprio jogador', notes: 'Enviada pelo jogador.' },
        credits: 'Arquivo do jogador',
      };
      // capa: a escolhida pelo jogador; senão um quadro do vídeo; senão a gerada a partir da onda
      // de vídeo, guarda só o som (WAV), não o vídeo inteiro
      const audioBlob = isVideo(file) ? encodeWav(buf) : file;
      const rec: UserSongRecord = { id, meta, audio: audioBlob, charts: done.charts, cover, createdAt: Date.now() };
      await addUserSong(rec);
      // agora, no próprio aparelho: separa a voz do cantor e refaz as notas com as sílabas e as vogais
      // esticadas (a música já pode ser jogada; as notas da voz entram quando terminar)
      queueVoice(id, buf);
      savedRef.current = rec;
      if (!coverRef.current) setCoverPick(cover);
      setProgress(1);
      return { id, bpm: a.bpm, counts, steady: a.steady };
    }
  };

  /** Envio em lote: as músicas são analisadas uma por vez; uma com erro não para as outras. */
  const pickMany = async (files: File[]) => {
    setError('');
    setResults([]);
    const ok: SongResult[] = [];
    const bad: string[] = [];
    for (const [i, f] of files.entries()) {
      setQueue({ done: i, total: files.length });
      try {
        ok.push(await processOne(f));
      } catch (e) {
        bad.push(`${f.name}: ${(e as Error).message || 'não foi possível analisar.'}`);
      }
    }
    setQueue({ done: files.length, total: files.length });
    setResults(ok);
    setError(bad.join('\n'));
    setPhase(ok.length ? 'done' : 'error');
  };

  const busy = phase === 'decoding' || phase === 'analyzing' || phase === 'saving';
  return (
    <main className="screen upload">
      <ScreenHeader title="Enviar música" onBack={() => back()} />
      <p className="prose">
        Escolha uma música do seu aparelho. O HIQUESTAR escuta a bateria, o baixo e a melodia, encontra cada batida e
        cria as notas nas três dificuldades. Em seguida, aqui mesmo no aparelho, separa a voz do cantor: as sílabas
        viram o ritmo das teclas e cada vogal esticada vira uma nota longa do começo ao fim.
      </p>
      <CapacityCard />
      <label className={`pick${busy ? ' is-busy' : ''}`}>
        <input
          id="upload-file"
          type="file"
          multiple
          accept="audio/*,video/*,.mp3,.m4a,.wav,.ogg,.aac,.flac,.mp4,.mov,.webm"
          disabled={busy}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (files.length) void pickMany(files);
          }}
        />
        <Icon name="music" size={28} />
        <span>{busy ? 'Analisando…' : phase === 'done' ? 'Enviar mais músicas' : 'Escolher uma ou várias músicas'}</span>
      </label>
      <label className="pick pick--cover">
        <input
          id="upload-cover"
          type="file"
          accept="image/*"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void chooseCover(f);
          }}
        />
        {coverPick ? <img className="pick__cover" src={coverPick} alt="" /> : <Icon name="sparkle" size={24} />}
        <span>{coverPick ? 'Trocar a capa' : 'Capa da música (opcional)'}</span>
      </label>
      <p className="prose upload__hint">
        Aceita áudio (MP3, M4A, WAV…) ou vídeo (MP4, MOV, WEBM): do vídeo o HIQUESTAR tira só o som. As batidas e as notas
        são encontradas sozinhas, sem você marcar nada. A capa gira no disco do placar durante a partida.
      </p>

      {(phase !== 'idle' || name) && (
        <section className="analysis card" aria-live="polite">
          <div className="analysis__head">
            <strong>{name}</strong>
            <span>{Math.round(progress * 100)}%</span>
          </div>
          {queue.total > 1 && (
            <p className="prose" style={{ margin: 0 }}>
              Música {Math.min(queue.done + 1, queue.total)} de {queue.total}
            </p>
          )}
          <canvas ref={canvasRef} className="analysis__canvas" aria-label="Notas encontradas na música" role="img" />
          <div className="analysis__legend">
            <span><i style={{ background: FAMILY_COLOR.melodia }} /> Voz e melodia</span>
            <span><i style={{ background: FAMILY_COLOR.bateria }} /> Bateria e percussão</span>
            <span><i style={{ background: FAMILY_COLOR.baixo }} /> Baixo</span>
          </div>
          <p className="prose upload__hint" style={{ margin: 0 }}>
            Primeiro as batidas, a bateria, o baixo e a melodia. Depois, aqui mesmo no aparelho, a voz do cantor é separada
            dos instrumentos: as notas passam a seguir cada sílaba cantada e as vogais esticadas viram notas longas.
          </p>
          <div className="pbar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <div className="pbar__fill" style={{ width: `${progress * 100}%` }} />
          </div>
          <p className="prose" style={{ margin: 0 }}>{phase === 'error' ? '' : stage}</p>
        </section>
      )}
      {phase === 'error' && (
        <p className="banner" role="alert">
          <Icon name="info" size={18} /> {error}
        </p>
      )}
      {phase === 'done' && error && (
        <p className="banner" role="alert" style={{ whiteSpace: 'pre-line' }}>
          <Icon name="info" size={18} /> {error}
        </p>
      )}
      {phase === 'done' && results.length > 0 && (
        <section className="card upload__done">
          <strong>{results.length === 1 ? 'Pronto para jogar' : `${results.length} músicas prontas`}</strong>
          {results.length === 1 && (
            <span className="prose">
              {results[0].bpm.toFixed(1)} BPM · Normal {results[0].counts.normal} · Difícil {results[0].counts.hard} · Extremo {results[0].counts.extreme} notas
            </span>
          )}
          <VoiceProgress ids={results.map((r) => r.id)} />
          <div className="actions-row">
            <Button variant="secondary" onClick={() => navigate({ name: 'collection' }, { replace: true })}>
              Coleção
            </Button>
            {results.length === 1 && (
              <Button icon="play" onClick={() => navigate({ name: 'song', songId: results[0].id }, { replace: true })}>
                Jogar
              </Button>
            )}
          </div>
        </section>
      )}
    </main>
  );
}

/** Separação da voz rodando no aparelho para as músicas recém-enviadas. */
function VoiceProgress({ ids }: { ids: string[] }) {
  const voice = useApp((s) => s.voice);
  const running = ids.map((id) => voice[id]).filter(Boolean);
  if (!running.length) {
    return <span className="prose">Voz do cantor separada: notas longas nas vogais esticadas e sílabas no ritmo do canto.</span>;
  }
  const v = running[0]!;
  return (
    <div className="voice-progress" role="status">
      <div className="pbar" aria-hidden="true">
        <div className="pbar__fill" style={{ width: `${Math.round(v.p * 100)}%` }} />
      </div>
      <span className="prose">
        {v.stage} {Math.round(v.p * 100)}% — aqui no aparelho. Já dá para jogar; as notas da voz entram sozinhas quando terminar.
      </span>
    </div>
  );
}

/** Quantas músicas ainda cabem no banco (pelo espaço usado e pela média das músicas que já estão lá). */
function CapacityCard() {
  const [cap, setCap] = useState<Capacity | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let alive = true;
    storageCapacity()
      .then((c) => alive && setCap(c))
      .catch(() => alive && setErr(true));
    return () => {
      alive = false;
    };
  }, []);
  if (err) return null;
  const mb = (b: number) => (b / 1024 ** 2).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  const pct = cap ? Math.min(1, cap.usedBytes / STORAGE_LIMIT_BYTES) : 0;
  return (
    <section className="card capacity" aria-live="polite">
      {!cap ? (
        <span className="prose">Calculando o espaço do banco…</span>
      ) : (
        <>
          <strong>
            {cap.remaining > 0 ? `Você ainda consegue subir cerca de ${cap.remaining} ${cap.remaining === 1 ? 'música' : 'músicas'}` : 'O banco está cheio'}
          </strong>
          <div className="pbar" aria-hidden="true">
            <div className="pbar__fill" style={{ width: `${pct * 100}%` }} />
          </div>
          <span className="prose">
            {mb(cap.usedBytes)} MB de {mb(STORAGE_LIMIT_BYTES)} MB usados por {cap.songs} músicas (média de {mb(cap.avgSongBytes)} MB cada; plano gratuito do
            Supabase). Excluir músicas repetidas libera espaço.
          </span>
        </>
      )}
    </section>
  );
}
