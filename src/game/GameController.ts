// Orquestra uma partida: carrega chart e áudio, liga entrada e renderização ao motor, controla o ciclo
// de vida (tocar para começar, pausa, retomada com contagem, perda de foco, fim) e entrega o resultado.
import { audioUrl, coverUrl, loadChart, loadImage, type SongMeta } from '../data/catalog';
import { AudioEngine, AudioLoadError } from './audio/AudioEngine';
import { multRate } from './audio/sfx';
import { buildAutoplay, feedAutoplay, type ScheduledInput } from './engine/autoplay';
import { parseChart, type RawChart } from './engine/chart';
import { GameSession, type GameEvent } from './engine/session';
import type { AttemptStats, Chart, Difficulty, NoteKind } from './engine/types';
import { InputController } from './input/InputController';
import { RenderClock } from './clock';
import { PostFX } from './render/glfx';
import { SCENES, sceneFor } from './render/scenes';
import { Playfield, stageName } from './render/Playfield';

/** Níveis de qualidade, do mais bonito ao mais leve (o controle de desempenho desce só se precisar). */
const QUALITY = [
  { dpr: 2, fx: true },
  { dpr: 2, fx: false },
  { dpr: 1.5, fx: false },
  { dpr: 1.25, fx: false },
];
const QUALITY_KEY = 'hq.quality';

/** Quanto a música volta ao continuar depois de um erro (s) e quanto dura a animação da volta (s). */
const REWIND_S = 2;
const REWIND_ANIM_S = 0.9;

export type GamePhase = 'loading' | 'ready' | 'countdown' | 'rewinding' | 'playing' | 'paused' | 'failed' | 'finishing' | 'finished' | 'error';

export interface GameSettings {
  musicVolume: number;
  sfxVolume: number;
  uiVolume: number;
  offsetMs: number;
  /** Compensação da tela (ms): positivo desenha as notas adiantadas para cobrir o atraso do display. */
  visualOffsetMs?: number;
  speed: number;
  haptics: boolean;
  reduceMotion: boolean;
  reduceFlash: boolean;
  showDeltas: boolean;
}

export interface GameSetup {
  song: SongMeta;
  difficulty: Difficulty;
  settings: GameSettings;
  autoplay?: boolean;
  tutorial?: boolean;
  /**
   * Música enviada com charts de um gerador antigo: refaz as notas a partir do áudio decodificado.
   * Devolve os charts novos (ou null se não precisou / não deu).
   */
  upgradeCharts?(song: SongMeta, buffer: AudioBuffer): Promise<Record<Difficulty, RawChart> | null>;
}

export interface FinishInfo {
  stats: AttemptStats;
  chartVersion: string;
  playedSeconds: number;
  autoplay: boolean;
  /** Desvios (ms) dos toques e cabeças de nota longa acertados, para o ajuste fino da latência. */
  tapDeltasMs: number[];
}

export interface GameCallbacks {
  onPhase(phase: GamePhase): void;
  /** Quais blocos de início estão com um polegar (para mostrar o que falta). */
  onReadyFingers?(left: boolean, right: boolean): void;
  /** Texto de andamento do carregamento (ex.: refazendo as notas). */
  onLoadStatus?(text: string | null): void;
  onCountdown?(n: number): void;
  onError?(message: string, retryable: boolean): void;
  onFinish(info: FinishInfo): void;
  onHint?(kind: NoteKind | 'curve' | 'holdFlick'): void;
}

export class GameController {
  readonly audio: AudioEngine;
  private renderer: Playfield;
  private input: InputController;
  private chart: Chart | null = null;
  private session: GameSession | null = null;
  private phase: GamePhase = 'loading';
  private raf = 0;
  private autoInputs: ScheduledInput[] = [];
  private autoIdx = 0;
  private bands = new Float32Array(4);
  private countdownTimer = 0;
  private finishTimer = 0;
  /** O som de MÚSICA COMPLETA já tocou nesta partida. */
  private completeSfx = false;
  private ro: ResizeObserver | null = null;
  private destroyed = false;
  private hinted = new Set<string>();
  private abort = new AbortController();
  private lastSongT = 0;
  // relógio suavizado só para o desenho (o julgamento usa o carimbo do toque no tempo do áudio)
  private clock = new RenderClock();
  private fx: PostFX | null = null;
  private failT: number | null = null;
  /** Por que a partida parou (texto para a tela de ERROU). */
  failReason = '';
  /** Detalhe técnico do erro (onde o dedo foi visto, tecla mais perto), para o jogador mandar num print. */
  failDetail = '';
  /** Volta da fita depois do erro (tempo da pista de `from` até `to`). */
  private rewind: { from: number; to: number; t0: number } | null = null;
  /** Registro por nota da última partida (para a auditoria): instante esperado, real e diferença. */
  readonly hitLog: { id: string; expected: number; actual: number; deltaMs: number; judgment: string; part: string; kind?: string }[] = [];
  // resolução adaptativa: mede o intervalo entre quadros e baixa a densidade se não sustentar 60 fps
  private quality = 0;
  private qualityAt = 0;
  private winFrames = 0;
  private winJank = 0;
  private matchFrames = 0;
  private matchJank = 0;
  private fxOn = false;
  private fxCanvas: HTMLCanvasElement | null = null;
  private lastFrame = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    audio: AudioEngine,
    private setup: GameSetup,
    private cb: GameCallbacks,
    fxCanvas?: HTMLCanvasElement | null,
  ) {
    this.audio = audio;
    // luz de verdade (bloom e afins) em WebGL por cima do desenho; sem WebGL, segue o desenho puro
    this.fx = fxCanvas ? PostFX.create(fxCanvas) : null;
    this.fxCanvas = fxCanvas ?? null;
    if (this.fx) {
      canvas.classList.add('is-source');
      fxCanvas!.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.fx = null;
        this.fxOn = false;
        canvas.classList.remove('is-source');
        fxCanvas!.style.display = 'none';
      });
    }
    this.renderer = new Playfield(canvas, setup.song.theme, !!fxCanvas);
    // cenário da partida escolhido pela música (estilo ouvido e a própria música)
    {
      // desenvolvimento: localStorage 'pulso.cena' força um cenário (para conferir cada um)
      let forced: string | null = null;
      try {
        forced = import.meta.env.DEV ? localStorage.getItem('pulso.cena') : null;
      } catch {
        forced = null;
      }
      this.renderer.setScene(forced && forced in SCENES ? SCENES[forced as keyof typeof SCENES] : sceneFor(setup.song as never));
    }
    this.renderer.setSettings({
      reduceMotion: setup.settings.reduceMotion,
      reduceFlash: setup.settings.reduceFlash,
      speed: setup.settings.speed,
    });
    this.renderer.showDeltas = setup.settings.showDeltas;
    this.input = new InputController(canvas, {
      toSongTime: (ts) => this.audio.eventSongTime(ts),
      laneXAt: (x, y) => this.renderer.laneXAt(x, y),
      inPlay: (x, y) => this.renderer.inPlayArea(x, y),
      // limiar do arrasto: ~1/4 da largura da pista, percorrido depressa (um toque com o polegar rolando não
      // vira arrasto; um arrasto de verdade passa disso com folga)
      flickDistance: () => Math.max(26, this.renderer.laneWidth * 0.26),
      onAnyDown: (id, laneX, kind) => this.handleAnyDown(id, laneX, kind),
      onPress: (id, laneX) => this.renderer.press(id, laneX, performance.now() / 1000),
      onMoveLane: (id, laneX) => this.renderer.movePress(id, laneX),
      onRelease: (id) => {
        if (this.readyFingers.delete(id) && this.phase === 'ready') {
          const sides = new Set(this.readyFingers.values());
          this.cb.onReadyFingers?.(sides.has(0), sides.has(2));
        }
        this.renderer.release(id, performance.now() / 1000);
      },
      haptics: () => this.setup.settings.haptics,
    });
  }

  get currentPhase(): GamePhase {
    return this.phase;
  }

  private setPhase(p: GamePhase): void {
    this.phase = p;
    this.cb.onPhase(p);
  }

  async load(): Promise<void> {
    this.setPhase('loading');
    this.input.attach();
    this.observeSize();
    this.loop();
    try {
      const { song, difficulty } = this.setup;
      const [chart] = await Promise.all([
        loadChart(song, difficulty),
        document.fonts?.load(`300 20px 'Outfit Variable'`).catch(() => undefined),
      ]);
      this.chart = chart;
      loadImage(coverUrl(song))
        .then((img) => this.renderer.setCover(img))
        .catch(() => undefined);
      // O áudio só pode ser decodificado com o contexto criado; criar o contexto aqui funciona porque o
      // jogador chegou nesta tela por um toque. Se o navegador exigir, o toque em "começar" retoma.
      const track = await this.audio.load(audioUrl(song), song.local ? -1 : song.firstSound, this.abort.signal);
      // charts de um gerador antigo: refaz as notas pelo áudio (uma vez por música; depois fica salvo)
      if (this.setup.upgradeCharts && song.local && !this.destroyed) {
        this.cb.onLoadStatus?.('Ajustando as notas ao ritmo da música…');
        const fresh = await this.setup.upgradeCharts(song, track.buffer).catch(() => null);
        this.cb.onLoadStatus?.(null);
        if (fresh?.[difficulty]) {
          try {
            this.chart = parseChart(fresh[difficulty]);
          } catch {
            /* mantém o chart anterior */
          }
        }
      }
      if (this.destroyed) return;
      this.audio.userOffsetMs = this.setup.settings.offsetMs;
      this.audio.setVolumes({
        music: this.setup.settings.musicVolume,
        sfx: this.setup.settings.sfxVolume,
        ui: this.setup.settings.uiVolume,
      });
      if (this.destroyed) return;
      // mesmo instante zero do áudio analisado: corrige a diferença do decodificador deste aparelho
      if (this.chart.refSound !== undefined && song.local) this.audio.alignTo(this.chart.refSound);
      // tudo pronto antes de tocar: chart já salvo, áudio decodificado, imagens e cenário desenhados
      let saved = 0;
      try {
        saved = Number(localStorage.getItem(QUALITY_KEY) ?? 0) || 0;
      } catch {
        saved = 0;
      }
      this.applyQuality(Math.max(0, Math.min(QUALITY.length - 1, saved)));
      this.renderer.prewarm(new GameSession(chart));
      this.setPhase('ready');
    } catch (e) {
      if ((e as Error).name === 'AbortError' || this.destroyed) return;
      const retry = e instanceof AudioLoadError ? e.kind !== 'unsupported' : true;
      this.setPhase('error');
      this.cb.onError?.((e as Error).message || 'Falha ao carregar a música', retry);
    }
  }

  private observeSize(): void {
    const el = this.canvas.parentElement ?? this.canvas;
    const apply = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) this.renderer.resize(r.width, r.height, window.devicePixelRatio || 1);
      this.input.invalidate();
    };
    apply();
    this.ro = new ResizeObserver(apply);
    this.ro.observe(el);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('pagehide', this.onBlur);
  }

  private onVisibility = (): void => {
    if (document.hidden) this.pause();
  };

  private onBlur = (): void => {
    // Em desktop, clicar fora da janela também pausa; nos testes automatizados não há foco real.
    if (!this.setup.autoplay) this.pause();
  };

  /** Toque na tela durante "tocar para começar": inicia a música. */
  /** Dedos em cima dos dois blocos de início (pista da esquerda = 0, da direita = 2). */
  private readyFingers = new Map<number, number>();

  /**
   * Toque com o jogo parado. Em "toque para começar", como no jogo de referência, a partida só começa com os
   * dois polegares nos dois blocos ao mesmo tempo (um de cada lado). Mouse e teclado começam com um toque
   * (computador).
   */
  private handleAnyDown(id: number, laneX: number, kind: 'touch' | 'mouse' | 'pen' | 'key'): boolean {
    if (this.phase === 'ready') {
      if (kind === 'mouse' || kind === 'key') {
        void this.start();
        return true;
      }
      const side = laneX < 0.75 ? 0 : laneX > 1.25 ? 2 : -1;
      if (side >= 0) this.readyFingers.set(id, side);
      const sides = new Set(this.readyFingers.values());
      this.cb.onReadyFingers?.(sides.has(0), sides.has(2));
      if (sides.has(0) && sides.has(2)) {
        this.readyFingers.clear();
        void this.start();
      }
      return true;
    }
    return this.phase !== 'playing';
  }

  async start(): Promise<void> {
    if (!this.chart || this.phase !== 'ready') return;
    await this.audio.ensure();
    // como no original: um erro encerra a partida (o tutorial e a demonstração não falham)
    this.session = new GameSession(this.chart, { failOnMiss: !this.setup.tutorial && !this.setup.autoplay });
    this.renderer.resetEffects();
    this.completeSfx = false;
    this.audio.setMusicFade(1);
    this.autoInputs = this.setup.autoplay ? buildAutoplay(this.chart) : [];
    this.autoIdx = 0;
    this.hinted.clear();
    this.input.setTarget(this.session);
    this.input.setEnabled(!this.setup.autoplay);
    this.audio.onEnded(() => this.onAudioEnded());
    this.clock.reset();
    this.failT = null;
    this.winFrames = this.winJank = this.matchFrames = this.matchJank = 0;
    this.hitLog.length = 0;
    this.audio.onInterrupt(() => this.pause());
    this.audio.play(0);
    this.setPhase('playing');
  }

  pause(): void {
    if (this.phase === 'countdown') {
      window.clearInterval(this.countdownTimer);
      this.setPhase('paused');
      return;
    }
    if (this.phase !== 'playing') return;
    this.audio.pause();
    this.session?.suspend();
    this.input.setEnabled(false);
    this.setPhase('paused');
  }

  /** Retoma com contagem 3-2-1 (o jogador recoloca os dedos sem susto). */
  resume(): void {
    if (this.phase !== 'paused') return;
    this.setPhase('countdown');
    let n = 3;
    this.cb.onCountdown?.(n);
    this.audio.playSfx('tick', 'ui');
    this.countdownTimer = window.setInterval(() => {
      n -= 1;
      if (n > 0) {
        this.cb.onCountdown?.(n);
        this.audio.playSfx('tick', 'ui');
        return;
      }
      window.clearInterval(this.countdownTimer);
      this.cb.onCountdown?.(0);
      this.audio.playSfx('go', 'ui');
      void this.audio.ensure().then(() => {
        // retoma do ponto exato do áudio (sem somar a calibração de novo)
        const pos = this.audio.pause();
        this.clock.reset();
        this.audio.play(pos);
        this.session?.resume(this.audio.songTime());
        this.input.setEnabled(!this.setup.autoplay);
        this.setPhase('playing');
      });
    }, 650);
  }

  /** Recomeça do zero (volta para "tocar para começar"). */
  restart(): void {
    window.clearInterval(this.countdownTimer);
    window.clearTimeout(this.finishTimer);
    this.audio.stop();
    this.session = null;
    this.renderer.resetEffects();
    this.completeSfx = false;
    this.input.setEnabled(false);
    this.setPhase('ready');
  }

  /** Continuar depois de um erro vale nas partidas normais (não no tutorial nem na demonstração). */
  private canContinueAfterFail(): boolean {
    return !this.setup.tutorial && !this.setup.autoplay;
  }

  /** Errou: a música para no erro e o jogador escolhe entre continuar dali ou ver o resultado. */
  private enterFailed(): void {
    this.input.setEnabled(false);
    this.audio.pause();
    this.audio.playSfx('miss', 'sfx');
    if (this.setup.settings.haptics) navigator.vibrate?.([40, 60, 40]);
    this.setPhase('failed');
  }

  /**
   * Continua depois do erro: a pista volta ~2 s de trás para frente (as teclas descem de volta para cima, como
   * uma fita voltando), e a música solta dali, sem contagem. As teclas que já tinham sido tocadas não voltam;
   * a que errou e as seguintes continuam vindo normalmente. Pontos e sequência continuam os mesmos.
   */
  continueFromFail(): void {
    if (this.phase !== 'failed' || !this.session || !this.chart) return;
    const from = this.failT ?? this.lastSongT;
    const startAt = Math.max(0, from - REWIND_S);
    // dedos da tentativa anterior saem; os que estiverem na tela entram quando a música voltar
    this.session.suspend();
    this.session.revive();
    // tira o ERROU da tela: a partida continua morna (fogo e brilho apagados; a sequência recomeça)
    this.renderer.resetEffects(false);
    this.completeSfx = false;
    this.input.setEnabled(false);
    this.audio.setMusicFade(1);
    this.rewind = { from, to: startAt, t0: performance.now() / 1000 };
    this.audio.playSfx('swoosh', 'ui', 0, 0.55);
    this.setPhase('rewinding');
  }

  /** Tempo da pista durante a volta (desacelera no fim); null quando a volta acabou. */
  private rewindTime(now: number): number | null {
    const r = this.rewind;
    if (!r) return null;
    const k = Math.min(1, (now - r.t0) / REWIND_ANIM_S);
    const e = 1 - Math.pow(1 - k, 3);
    if (k >= 1) return null;
    return r.from + (r.to - r.from) * e;
  }

  /** Fim da volta: a música toca do ponto, os toques valem de novo. */
  private endRewind(): void {
    const r = this.rewind;
    this.rewind = null;
    if (!r || this.phase !== 'rewinding') return;
    this.failT = null;
    void this.audio.ensure().then(() => {
      if (this.phase !== 'rewinding') return;
      this.clock.reset();
      this.audio.play(r.to);
      // barra que estava sendo segurada no erro: o dedo tem um instante para voltar a ela
      this.session?.resume(r.to);
      this.input.setEnabled(!this.setup.autoplay);
      this.setPhase('playing');
    });
  }

  /** Vê o resultado do erro (fim da partida, como antes). */
  giveUpAfterFail(): void {
    if (this.phase !== 'failed') return;
    this.finish();
  }

  /** Estatísticas parciais (para registrar tentativa abandonada). */
  partialStats(): { stats: AttemptStats; chartVersion: string; playedSeconds: number } | null {
    if (!this.session || !this.chart) return null;
    return { stats: this.session.stats(), chartVersion: this.chart.version, playedSeconds: Math.max(0, this.lastSongT) };
  }

  private onAudioEnded(): void {
    // Se o áudio acabar antes do fim do chart (não deveria), fecha a sessão com o que restou.
    if (this.session && !this.session.completed) this.session.update(this.session.endTime + 10);
  }

  /**
   * Controle de desempenho: mede os quadros reais da partida. Se mais de 8% dos quadros passam de 20 ms
   * (perdeu quadro a 60 Hz), desce um nível de qualidade. O nível fica salvo no aparelho; se a partida
   * inteira foi lisa, a próxima tenta um nível acima.
   */
  private adaptResolution(frameMs: number): void {
    if (this.phase !== 'playing') return;
    if (frameMs > 250) return; // pausa, troca de aba: não conta
    this.winFrames++;
    if (frameMs > 20) this.winJank++;
    if (this.winFrames < 90) return;
    this.matchFrames += this.winFrames;
    this.matchJank += this.winJank;
    const now = performance.now();
    if (this.winJank / this.winFrames > 0.08 && this.quality < QUALITY.length - 1 && now - this.qualityAt > 1500) {
      this.applyQuality(this.quality + 1);
      this.qualityAt = now;
    }
    this.winFrames = 0;
    this.winJank = 0;
  }

  private applyQuality(q: number): void {
    this.quality = q;
    const Q = QUALITY[q];
    this.renderer.maxDpr = Q.dpr;
    this.fxOn = !!this.fx && Q.fx;
    this.canvas.classList.toggle('is-source', this.fxOn);
    if (this.fxCanvas) this.fxCanvas.style.visibility = this.fxOn ? 'visible' : 'hidden';
    const el = this.canvas.parentElement ?? this.canvas;
    const rc = el.getBoundingClientRect();
    if (rc.width > 0) this.renderer.resize(rc.width, rc.height, window.devicePixelRatio || 1);
  }

  /** Guarda o nível de qualidade para a próxima partida (sobe um se esta foi lisa). */
  private saveQuality(): void {
    if (this.matchFrames < 300) return;
    const smooth = this.matchJank / this.matchFrames < 0.01;
    const next = smooth ? Math.max(0, this.quality - 1) : this.quality;
    try {
      localStorage.setItem(QUALITY_KEY, String(next));
    } catch {
      /* sem armazenamento */
    }
  }

  private loop = (frameTime?: number): void => {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now() / 1000;
    if (frameTime !== undefined) {
      if (this.lastFrame) this.adaptResolution(frameTime - this.lastFrame);
      this.lastFrame = frameTime;
    }
    const s = this.session;
    let t = 0;
    if (s && (this.phase === 'playing' || this.phase === 'finishing')) {
      // tempo do áudio (cru) para o julgamento; tempo suavizado só para o desenho
      const raw = this.audio.isPlaying ? this.audio.songTime() : s.endTime + 1;
      t = this.audio.isPlaying ? this.clock.tick(raw, performance.now()) : raw;
      // na falha o campo congela no instante do erro
      if (s.failed) t = this.failT ??= t;
      this.lastSongT = raw;
      if (this.setup.autoplay && this.phase === 'playing') this.autoIdx = feedAutoplay(s, this.autoInputs, this.autoIdx, raw);
      else s.update(raw);
      const ev = s.drainEvents();
      if (ev.length) this.handleEvents(ev, now);
      if (this.setup.tutorial) this.tutorialHints(t);
      if (s.failed && this.phase === 'playing' && this.canContinueAfterFail()) this.enterFailed();
      else if ((s.completed || s.failed) && this.phase === 'playing') this.finish();
    } else if (s && this.phase === 'failed') {
      t = this.failT ?? this.lastSongT;
    } else if (s && this.phase === 'rewinding') {
      const rt = this.rewindTime(now);
      if (rt === null) {
        t = this.rewind?.to ?? this.lastSongT;
        this.endRewind();
      } else t = rt;
    } else if (s && (this.phase === 'paused' || this.phase === 'countdown')) {
      t = this.audio.songTime();
    }
    const hud = s
      ? {
          stageLabel: stageName(s.stage, s.completed && s.stage >= s.stageCount),
          score: s.score,
          multiplier: s.multiplier,
          progress: s.tracker.progress(),
          tone: s.tracker.tone(),
          intensity: s.tracker.intensity(),
          streak: s.streak,
        }
      : { stageLabel: 'INTRO', score: 0, multiplier: 1, progress: 0, tone: 'white' as const, intensity: 0, streak: 0 };
    const mode = this.phase === 'ready' || this.phase === 'loading' || this.phase === 'error'
      ? 'ready'
      : this.phase === 'finishing' || this.phase === 'finished'
        ? 'complete'
        : this.phase === 'paused' || this.phase === 'countdown' || this.phase === 'failed' || this.phase === 'rewinding'
          ? 'paused'
          : 'playing';
    // a imagem segue o som; o julgamento leva em conta o jeito de tocar do jogador (calibração automática):
    // quem toca sempre um pouco adiantado tem o julgamento adiantado junto (até 60 ms)
    const drawT = t + (this.setup.settings.visualOffsetMs ?? 0) / 1000;
    this.renderer.glFire = !!this.fx && this.fxOn;
    this.audio.spectrum(this.renderer.spectrum);
    this.renderer.draw(drawT, now, s, mode, hud, this.audio.bands(this.bands));
    if (this.fx && this.fxOn) {
      try {
        this.fx.render(this.canvas, { ...this.renderer.fxState(now), reduceFlash: this.setup.settings.reduceFlash });
      } catch {
        // falha de GPU: volta para o desenho direto, sem efeitos
        this.fx = null;
        this.fxOn = false;
        this.canvas.classList.remove('is-source');
      }
    }
  };

  private handleEvents(events: GameEvent[], now: number): void {
    this.renderer.feedback(events, now);
    for (const e of events) {
      if (e.type === 'fail') {
        // motivo do erro, em palavras, para a tela de ERROU (e para diagnóstico)
        const k = e.note?.kind;
        const what = k === 'hold' ? 'a nota longa' : k === 'swipe' ? 'a seta' : 'a tecla';
        this.failReason =
          e.reason === 'stray' ? `Toque fora da tecla (pista ${['esquerda', 'do meio', 'direita'][e.lane]})`
          : e.reason === 'early' ? `Toque cedo demais n${what} da pista ${['esquerda', 'do meio', 'direita'][e.lane]}`
          : `${what[0].toUpperCase()}${what.slice(1)} da pista ${['esquerda', 'do meio', 'direita'][e.lane]} passou sem toque`;
        this.failDetail = [e.detail, `relógio do toque corrigido em ${this.audio.touchClockSkewMs} ms`].filter(Boolean).join('; ');
      }
      if (e.type === 'judge') {
        this.hitLog.push({
          id: e.note.id, part: e.part, kind: e.note.kind, judgment: e.judgment, deltaMs: e.deltaMs,
          expected: e.t - e.deltaMs / 1000, actual: e.t,
        });
      }
      if (e.type === 'stage' && !e.final) this.audio.playSfx('stage', 'sfx');
      if (e.type === 'stage' && e.final && !this.completeSfx) {
        // o acorde cai junto com a faixa MÚSICA COMPLETA (0,3 s depois do sopro)
        this.completeSfx = true;
        this.audio.playSfx('complete', 'sfx');
      }
      if (e.type === 'streak' && !e.broken) {
        // ×2, ×3, ×4, ×5: sopro com faíscas, mais agudo a cada nível; na sequência que acende a tela: fogo
        if (e.multiplierChanged && e.multiplier > 1) this.audio.playSfx('mult', 'sfx', 0, multRate(e.multiplier));
        if (e.milestone?.full) this.audio.playSfx('fire', 'sfx');
      }
      // longa segurada até o fim: um sino curto (sobe de tom com a sequência de longas); 5 seguidas: chamada grande
      if (e.type === 'holdEnd' && e.full) this.audio.playSfx('star', 'sfx', 0, Math.min(1.6, 0.9 + 0.08 * ((this.session?.holdStreak ?? 1) % 5)));
      if (e.type === 'holdCombo') {
        this.audio.playSfx('mult', 'sfx', 0, 1.25);
        if (this.setup.settings.haptics) navigator.vibrate?.([20, 40, 30]);
      }
      if (e.type === 'judge' && e.judgment !== 'miss' && e.note.kind === 'stage' && this.setup.settings.haptics) {
        navigator.vibrate?.(22);
      }
    }
  }

  private tutorialHints(t: number): void {
    const s = this.session!;
    const approach = s.chart.approach / this.setup.settings.speed;
    for (let i = 0; i < s.chart.notes.length; i++) {
      const n = s.chart.notes[i];
      if (n.t - t > approach * 0.9) break;
      if (s.states[i].status !== 'pending') continue;
      const key = n.kind === 'hold' && n.path.length > 2 ? 'curve' : n.kind === 'hold' && n.endDir ? 'holdFlick' : n.kind;
      if (!this.hinted.has(key)) {
        this.hinted.add(key);
        this.cb.onHint?.(key as NoteKind);
      }
    }
  }

  private finish(): void {
    this.saveQuality();
    this.setPhase('finishing');
    this.input.setEnabled(false);
    const s = this.session!;
    if (s.failed) {
      // a música some em meio segundo, o campo mostra ERROU e vai para o resultado
      this.audio.setMusicFade(0, 0.5);
      this.audio.playSfx('miss', 'sfx');
      if (this.setup.settings.haptics) navigator.vibrate?.([40, 60, 40]);
    } else {
      // música completa: a música vai sumindo em ~7 s enquanto aparece MÚSICA COMPLETA
      this.audio.setMusicFade(0, 7);
      if (!this.completeSfx) {
        this.completeSfx = true;
        this.audio.playSfx('complete', 'sfx');
      }
    }
    const info: FinishInfo = {
      stats: s.stats(),
      chartVersion: this.chart!.version,
      playedSeconds: this.lastSongT,
      autoplay: !!this.setup.autoplay,
      tapDeltasMs: this.hitLog.filter((h) => h.judgment !== 'miss' && h.part !== 'tail' && (h.kind === 'tap' || h.kind === 'hold' || h.kind === 'stage')).map((h) => h.deltaMs),
    };
    // tempo da transição "MÚSICA COMPLETA" (a música segue tocando até o fim)
    this.finishTimer = window.setTimeout(() => {
      this.setPhase('finished');
      this.cb.onFinish(info);
    }, s.failed ? 1600 : this.setup.settings.reduceMotion ? 2500 : 5200);
  }

  /** Ganchos para testes de interface (usados só em desenvolvimento, via window.__pulso). */
  testApi() {
    const rect = () => this.canvas.getBoundingClientRect();
    return {
      chart: this.chart,
      /** Troca o chart antes de começar (robô de toques com padrões sintéticos). Só em "tocar para começar". */
      useChart: (raw: RawChart) => {
        if (this.phase !== 'ready') return false;
        this.chart = parseChart(raw);
        this.renderer.prewarm(new GameSession(this.chart));
        return true;
      },
      songTime: () => this.audio.songTime(),
      /** Posição na tela (px do cliente) do centro de uma pista na zona de acerto. */
      laneClientX: (laneX: number) => {
        const r = rect();
        return r.left + r.width / 2 + (laneX - 1) * this.renderer.laneWidth;
      },
      padClientY: () => rect().top + this.renderer.padY,
      laneWidth: () => this.renderer.laneWidth,
      stats: () => this.session?.stats() ?? null,
      phase: () => this.phase,
      hitLog: () => this.hitLog,
      clockError: () => this.clock.lastError,
    };
  }

  /**
   * Medição de desempenho (desenvolvimento): desenha `frames` quadros síncronos num trecho denso da música
   * e retorna o tempo médio e o pior quadro em ms. Não depende de requestAnimationFrame.
   */
  benchmark(frames = 240, from = 20): { avgMs: number; worstMs: number; p95Ms: number } {
    if (!this.chart) return { avgMs: 0, worstMs: 0, p95Ms: 0 };
    const s = new GameSession(this.chart);
    const inputs = buildAutoplay(this.chart);
    let idx = 0;
    const times: number[] = [];
    for (let k = 0; k < frames; k++) {
      const t = from + k / 60;
      idx = feedAutoplay(s, inputs, idx, t);
      const ev = s.drainEvents();
      const t0 = performance.now();
      this.renderer.feedback(ev, t);
      this.renderer.draw(t, t, s, 'playing', {
        stageLabel: stageName(s.stage, false), score: s.score, multiplier: s.multiplier,
        progress: s.tracker.progress(), tone: s.tracker.tone(), intensity: s.tracker.intensity(),
      }, this.bands);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    return {
      avgMs: times.reduce((a, b) => a + b, 0) / times.length,
      worstMs: times[times.length - 1],
      p95Ms: times[Math.floor(times.length * 0.95)],
    };
  }

  destroy(): void {
    this.fx?.dispose();
    this.destroyed = true;
    this.abort.abort();
    cancelAnimationFrame(this.raf);
    window.clearInterval(this.countdownTimer);
    window.clearTimeout(this.finishTimer);
    this.input.detach();
    this.ro?.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('pagehide', this.onBlur);
    this.audio.onEnded(null);
    this.audio.onInterrupt(null);
    lastRun = this.chart ? { songId: this.setup.song.id, difficulty: this.setup.difficulty, chart: this.chart, hits: [...this.hitLog] } : lastRun;
    this.audio.stop();
  }
}

/** Última partida jogada nesta sessão do app (lida pela ferramenta de auditoria). */
export let lastRun: { songId: string; difficulty: Difficulty; chart: Chart; hits: GameController['hitLog'] } | null = null;
