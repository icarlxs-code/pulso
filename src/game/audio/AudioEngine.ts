// Motor de áudio (Web Audio API). Fonte de tempo do jogo: o relógio do AudioContext mapeado para
// performance.now() via getOutputTimestamp(), que já desconta a latência de saída do aparelho.
// Nada de setInterval ou relógio de renderização para decidir o instante musical.

import { SFX_NAMES, synthSfx, type SfxName } from './sfx';

export type Bus = 'music' | 'sfx' | 'ui';

export class AudioLoadError extends Error {
  constructor(
    message: string,
    readonly kind: 'network' | 'decode' | 'unsupported',
  ) {
    super(message);
  }
}

export interface LoadedTrack {
  buffer: AudioBuffer;
  /** Correção do atraso do decodificador (s): somada ao offset ao tocar. */
  decoderShift: number;
}

type Sfx = SfxName;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private buses!: Record<Bus, GainNode>;
  private analyser!: AnalyserNode;
  private freq = new Uint8Array(0);
  private source: AudioBufferSourceNode | null = null;
  private track: LoadedTrack | null = null;
  /** Instante do contexto em que a posição `startSong` da música começou a soar. */
  private startCtx = 0;
  private startSong = 0;
  private playing = false;
  private pausedAt = 0;
  private sfx = new Map<Sfx, AudioBuffer>();
  private volumes: Record<Bus, number> = { music: 0.9, sfx: 0.7, ui: 0.6 };
  /** Calibração do jogador (ms). Positivo = jogador toca depois do som. */
  userOffsetMs = 0;
  private endedHandler: (() => void) | null = null;
  private interruptHandler: (() => void) | null = null;

  /** Latências que o próprio aparelho informa (ms), para registro e diagnóstico. */
  latencyReport(): { outputMs: number; baseMs: number; sampleRate: number } {
    const c = this.ctx;
    return {
      outputMs: c ? (c.outputLatency || 0) * 1000 : 0,
      baseMs: c ? (c.baseLatency || 0) * 1000 : 0,
      sampleRate: c ? c.sampleRate : 0,
    };
  }

  /** Chamado quando o sistema suspende o áudio sozinho (ligação, outro app, fone desconectado). */
  onInterrupt(fn: (() => void) | null): void {
    this.interruptHandler = fn;
  }

  get context(): AudioContext | null {
    return this.ctx;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  /** Cria/retoma o contexto. Deve ser chamado dentro de um gesto do usuário (toque/clique). */
  async ensure(): Promise<AudioContext> {
    if (!this.ctx) {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new AudioLoadError('Este navegador não tem Web Audio', 'unsupported');
      this.ctx = new Ctor({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.analyser = this.ctx.createAnalyser();
      // resolução de ~21 Hz (graves separados de verdade) e pouca suavização (o espectro anda com a música)
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.3;
      this.freq = new Uint8Array(this.analyser.frequencyBinCount);
      this.buses = {
        music: this.ctx.createGain(),
        sfx: this.ctx.createGain(),
        ui: this.ctx.createGain(),
      };
      this.buses.music.connect(this.analyser);
      this.analyser.connect(this.master);
      this.buses.sfx.connect(this.master);
      this.buses.ui.connect(this.master);
      this.master.connect(this.ctx.destination);
      this.applyVolumes();
      this.buildSfx();
      this.ctx.addEventListener('statechange', () => {
        if (this.ctx && this.ctx.state !== 'running' && this.playing) this.interruptHandler?.();
      });
    }
    if (this.ctx.state !== 'running') {
      try {
        await this.ctx.resume();
      } catch {
        /* alguns navegadores só retomam no próximo gesto */
      }
    }
    return this.ctx;
  }

  /** Fade da música (0..1) sem mexer no volume escolhido pelo jogador. */
  setMusicFade(level: number, seconds = 0): void {
    if (!this.ctx) return;
    this.musicFade = level;
    const g = this.buses.music.gain;
    const t = this.ctx.currentTime;
    const target = (this.volumes.music ** 1.6) * level;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    if (seconds > 0) g.linearRampToValueAtTime(target, t + seconds);
    else g.setValueAtTime(target, t);
  }

  private musicFade = 1;

  setVolumes(v: Partial<Record<Bus, number>>): void {
    this.volumes = { ...this.volumes, ...v };
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const b of ['music', 'sfx', 'ui'] as Bus[]) {
      this.buses[b].gain.setTargetAtTime(this.volumes[b] ** 1.6 * (b === 'music' ? this.musicFade : 1), t, 0.02);
    }
  }

  /** Baixa e decodifica a faixa inteira antes de começar (sem streaming durante a partida). */
  async load(url: string, expectedFirstSound: number, signal?: AbortSignal): Promise<LoadedTrack> {
    const ctx = await this.ensure();
    let data: ArrayBuffer;
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.arrayBuffer();
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new AudioLoadError(`Não foi possível baixar o áudio (${(e as Error).message})`, 'network');
    }
    let buffer: AudioBuffer;
    try {
      buffer = await ctx.decodeAudioData(data);
    } catch {
      throw new AudioLoadError('O áudio não pôde ser decodificado neste aparelho', 'decode');
    }
    const shift = expectedFirstSound < 0 ? 0 : detectDecoderShift(buffer, expectedFirstSound);
    this.track = { buffer, decoderShift: shift };
    return this.track;
  }

  /** Corrige o deslocamento do decodificador pela referência do chart (primeiro som no áudio analisado). */
  alignTo(refSound: number): number {
    if (!this.track) return 0;
    const shift = detectShiftMono(this.track.buffer, refSound);
    this.track.decoderShift = shift;
    return shift;
  }

  get loaded(): LoadedTrack | null {
    return this.track;
  }

  get duration(): number {
    return this.track ? this.track.buffer.duration - this.track.decoderShift : 0;
  }

  onEnded(fn: (() => void) | null): void {
    this.endedHandler = fn;
  }

  /** Toca a partir de `songTime` (s). Agenda um pouco à frente para iniciar sem estalo. */
  play(songTime: number): void {
    if (!this.ctx || !this.track) return;
    this.stopSource();
    const src = this.ctx.createBufferSource();
    src.buffer = this.track.buffer;
    src.connect(this.buses.music);
    const when = this.ctx.currentTime + 0.06;
    const offset = Math.max(0, songTime + this.track.decoderShift);
    src.start(when, offset);
    src.onended = () => {
      if (this.source === src && this.playing) {
        this.playing = false;
        this.endedHandler?.();
      }
    };
    this.source = src;
    this.startCtx = when;
    this.startSong = songTime;
    this.playing = true;
  }

  /** Posição real do áudio (s) que está soando, sem a calibração do jogador. */
  audioPosition(perfNow?: number): number {
    if (!this.playing) return this.pausedAt;
    // antes do som começar a sair (início agendado), a música ainda está parada na posição de partida
    return Math.max(this.startSong, this.outputCtxTime(perfNow) - this.startCtx + this.startSong);
  }

  /** Pausa e devolve a posição do áudio (sem calibração), para retomar exatamente do mesmo ponto. */
  pause(): number {
    const t = this.audioPosition();
    this.pausedAt = t;
    this.playing = false;
    this.stopSource();
    return t;
  }

  stop(): void {
    this.playing = false;
    this.pausedAt = 0;
    this.stopSource();
  }

  private stopSource(): void {
    if (this.source) {
      try {
        this.source.onended = null;
        this.source.stop();
      } catch {
        /* já parado */
      }
      this.source.disconnect();
      this.source = null;
    }
  }

  /**
   * Instante do contexto que está saindo no alto-falante agora (ou no instante `perfNow`, em ms do
   * performance.now(), para eventos de toque).
   */
  private outputCtxTime(perfNow = performance.now()): number {
    const ctx = this.ctx;
    if (!ctx) return 0;
    const ts = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
    if (ts && ts.contextTime && ts.performanceTime) {
      return ts.contextTime + (perfNow - ts.performanceTime) / 1000;
    }
    const lat = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    return ctx.currentTime - lat + (perfNow - performance.now()) / 1000;
  }

  /** Tempo musical (s) que o jogador está ouvindo, já com a calibração aplicada. */
  songTime(perfNow?: number): number {
    return this.audioPosition(perfNow) - this.userOffsetMs / 1000;
  }

  /** Converte o carimbo de tempo de um evento de entrada (event.timeStamp) em tempo musical. */
  eventSongTime(eventTimeStamp: number): number {
    // O carimbo do evento (event.timeStamp) diz há quanto tempo o dedo encostou; normalmente são poucos ms
    // (o tempo de o sistema entregar o toque). No Safari do iPhone esse carimbo pode vir numa base deslocada
    // (medido no aparelho do jogador: todo toque chegava ~400 ms "no passado" — o toque na hora certa virava
    // "cedo demais"/"fora da tecla"). Por isso: a idade do toque é medida contra o relógio do jogo, o
    // deslocamento fixo é descoberto pelo menor valor recente e descontado, e nenhum toque vale mais de
    // 100 ms no passado.
    const now = performance.now();
    let age = now - eventTimeStamp;
    if (!Number.isFinite(age) || eventTimeStamp <= 0) age = 0;
    this.ageHist.push(age);
    if (this.ageHist.length > 24) this.ageHist.shift();
    let minAge = Infinity;
    for (const a of this.ageHist) minAge = Math.min(minAge, a);
    // deslocamento da base: o menor "atraso" recente acima de alguns ms não é atraso de verdade
    const base = minAge > 6 ? minAge - 4 : minAge < 0 ? minAge : 0;
    const real = Math.max(0, Math.min(100, age - base));
    return this.songTime(now - real);
  }

  /** Idades recentes dos toques (ms), para descobrir se o carimbo do navegador vem deslocado. */
  private ageHist: number[] = [];

  /** Deslocamento estimado do carimbo de tempo dos toques (ms), para diagnóstico. */
  get touchClockSkewMs(): number {
    if (!this.ageHist.length) return 0;
    return Math.round(Math.min(...this.ageHist));
  }

  private specHist: { t: number; v: Float32Array }[] = [];
  private specBins: Float32Array = new Float32Array(0);

  /**
   * Espectro de verdade (0..1) em `out.length` faixas de 40 Hz a 12 kHz em escala logarítmica, ATRASADO pela
   * latência de saída do aparelho: o analisador "ouve" o som antes de ele sair no alto-falante; aqui a barra
   * sobe no instante em que o jogador ouve.
   */
  spectrum(out: Float32Array): Float32Array {
    const ctx = this.ctx;
    if (!ctx || !this.playing) {
      for (let i = 0; i < out.length; i++) out[i] *= 0.85;
      return out;
    }
    this.analyser.getByteFrequencyData(this.freq);
    const n = this.freq.length;
    const nb = out.length;
    if (this.specBins.length !== nb + 1) {
      this.specBins = new Float32Array(nb + 1);
      const hzPerBin = ctx.sampleRate / 2 / n;
      for (let i = 0; i <= nb; i++) this.specBins[i] = Math.min(n - 1, Math.max(1, (40 * Math.pow(12000 / 40, i / nb)) / hzPerBin));
    }
    const v = new Float32Array(nb);
    for (let b = 0; b < nb; b++) {
      const a = Math.floor(this.specBins[b]), z = Math.max(a + 1, Math.ceil(this.specBins[b + 1]));
      let m = 0;
      for (let i = a; i < z; i++) m = Math.max(m, this.freq[i]);
      // agudos têm menos energia: compensa um pouco para as barras de fora também dançarem
      v[b] = Math.min(1, (m / 255) * (1 + 0.6 * (b / nb)));
    }
    const now = ctx.currentTime;
    this.specHist.push({ t: now, v });
    const lat = Math.max(0, now - this.outputCtxTime());
    // o quadro que está saindo no alto-falante agora foi analisado `lat` segundos atrás
    let pick = this.specHist[0];
    for (const h of this.specHist) if (h.t <= now - lat) pick = h;
    while (this.specHist.length > 2 && this.specHist[1].t <= now - lat) this.specHist.shift();
    if (this.specHist.length > 120) this.specHist.splice(0, this.specHist.length - 120);
    for (let i = 0; i < nb; i++) {
      const x = pick.v[i];
      // sobe na hora, desce macio
      out[i] = x > out[i] ? x : out[i] + (x - out[i]) * 0.35;
    }
    return out;
  }

  /** Energia (0..1) em 4 faixas de frequência, para o equalizador visual. */
  bands(out: Float32Array): Float32Array {
    if (!this.ctx || !this.playing) {
      out.fill(0);
      return out;
    }
    this.analyser.getByteFrequencyData(this.freq);
    const n = this.freq.length;
    const sc = n / 128;
    const edges = [1, 4, 12, 32, 72].map((e) => Math.min(n, Math.max(1, Math.round(e * sc))));
    for (let b = 0; b < out.length && b < 4; b++) {
      let s = 0;
      for (let i = edges[b]; i < edges[b + 1]; i++) s += this.freq[i];
      out[b] = s / ((edges[b + 1] - edges[b]) * 255);
    }
    return out;
  }

  /** Toca um efeito. `rate` muda a altura (estrelas e multiplicadores sobem de tom). */
  playSfx(name: Sfx, bus: Bus = 'sfx', when = 0, rate = 1): void {
    if (!this.ctx) return;
    let buf = this.sfx.get(name);
    if (!buf) {
      // ainda não ficou pronto na fila: gera agora (poucos milissegundos)
      buf = this.makeSfx(name);
      this.sfx.set(name, buf);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    if (rate !== 1) src.playbackRate.value = rate;
    src.connect(this.buses[bus]);
    src.start(when || this.ctx.currentTime);
  }

  /**
   * Efeitos sintetizados na hora (sem arquivos externos): ver sfx.ts. Gerados um por vez, fora do quadro
   * atual, para o primeiro toque não travar a tela; os da partida primeiro. Durante a música só os da partida.
   */
  private buildSfx(): void {
    const order: Sfx[] = ['tap', 'tick', 'go', 'ui', 'miss', 'stage', 'mult', 'fire', 'complete', 'swoosh', 'count', 'star', 'medal'];
    const queue = [...order, ...SFX_NAMES.filter((n) => !order.includes(n))];
    const inGame = new Set<Sfx>(['tap', 'tick', 'go', 'miss', 'stage', 'mult', 'fire', 'complete']);
    const step = () => {
      if (!this.ctx || !queue.length) return;
      if (this.playing && !inGame.has(queue[0])) {
        window.setTimeout(step, 500);
        return;
      }
      const name = queue.shift()!;
      if (!this.sfx.has(name)) this.sfx.set(name, this.makeSfx(name));
      window.setTimeout(step, 0);
    };
    window.setTimeout(step, 0);
  }

  private makeSfx(name: Sfx): AudioBuffer {
    const ctx = this.ctx!;
    const data = synthSfx(name, ctx.sampleRate);
    const b = ctx.createBuffer(1, data.length, ctx.sampleRate);
    b.getChannelData(0).set(data);
    return b;
  }

  /** Metrônomo para a calibração: agenda cliques a partir de agora. Retorna o instante musical do 1º. */
  scheduleClicks(bpm: number, count: number, lead = 0.6): { startCtx: number; spb: number } {
    const ctx = this.ctx!;
    const spb = 60 / bpm;
    const start = ctx.currentTime + lead;
    for (let i = 0; i < count; i++) this.playSfx(i % 4 === 0 ? 'go' : 'tick', 'ui', start + i * spb);
    return { startCtx: start, spb };
  }

  /** Instante do contexto equivalente a um carimbo de evento (para a calibração). */
  ctxTimeAt(eventTimeStamp: number): number {
    return this.outputCtxTime(eventTimeStamp);
  }

  dispose(): void {
    this.stop();
    this.track = null;
  }
}

/**
 * Mede quanto o primeiro som do arquivo decodificado está deslocado em relação ao esperado. Navegadores
 * diferentes podem inserir (ou não) o atraso do codificador de MP3; isto corrige sem depender de qual.
 */
/**
 * Diferença (s) entre o primeiro som deste áudio decodificado e a referência medida no áudio analisado, pela
 * mesma regra da análise (mistura em mono, primeira amostra acima de -30 dBFS). Fora de ±120 ms: 0.
 */
export function detectShiftMono(buffer: AudioBuffer, refSound: number): number {
  const sr = buffer.sampleRate;
  const limit = Math.min(buffer.length, Math.floor(sr * (refSound + 0.3)));
  const ch = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const thr = 0.0316;
  for (let i = 0; i < limit; i++) {
    let v = 0;
    for (const d of ch) v += d[i];
    if (Math.abs(v / ch.length) > thr) {
      const shift = i / sr - refSound;
      return Math.abs(shift) <= 0.12 ? shift : 0;
    }
  }
  return 0;
}

export function detectDecoderShift(buffer: AudioBuffer, expectedFirstSound: number): number {
  const data = buffer.getChannelData(0);
  const limit = Math.min(data.length, Math.floor(buffer.sampleRate * (expectedFirstSound + 0.3)));
  const thr = 0.0316; // -30 dBFS
  for (let i = 0; i < limit; i++) {
    if (Math.abs(data[i]) > thr) {
      const shift = i / buffer.sampleRate - expectedFirstSound;
      return Math.abs(shift) <= 0.12 ? shift : 0;
    }
  }
  return 0;
}
