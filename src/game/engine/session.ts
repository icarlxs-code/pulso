// Sessão de jogo: estado das notas, julgamento das ações do jogador, sequência, pontuação e fases.
// Determinística: a mesma sequência de chamadas produz sempre o mesmo resultado. O tempo é sempre o
// tempo musical (segundos do áudio) já corrigido pela calibração, calculado fora daqui.
import { holdTicks, holdXAt, noteEnd } from './chart';
import { matchesDir } from './gesture';
import {
  DEFAULT_MISS_PENALTY,
  DIFFICULTY_RULES,
  HOLD_TICK_POINTS,
  JUDGMENT_ACCURACY,
  JUDGMENT_POINTS,
  classify,
  computeWindows,
  EARLY_GOOD_SCALE,
  HOLD_COMBO_EVERY,
  HOLD_FULL_BONUS,
  EARLY_MISS_MS,
} from './rules';
import type { DifficultyRules, MissPenalty, StreakMilestone, Windows } from './rules';
import { StreakTracker, computeScoreScale, displayScore, totalUnits } from './scoring';
import type { AttemptStats, Chart, HoldNote, Judgment, Lane, Note, SwipeDir } from './types';
import { JUDGMENTS } from './types';

export type NoteStatus = 'pending' | 'hit' | 'missed' | 'holding' | 'done' | 'broken';

export interface NoteState {
  status: NoteStatus;
  judgment: Judgment | null;
  tailJudgment: Judgment | null;
  /** Instante (s) do julgamento da cabeça. */
  hitAt: number;
  /** Instante (s) em que o hold terminou ou foi quebrado. */
  endedAt: number;
  pointerId: number;
  ticks: number[];
  ticksDone: number;
  offPathSince: number;
  graceUntil: number;
}

export type JudgePart = 'note' | 'head' | 'tail';

export type GameEvent =
  | {
      type: 'judge';
      note: Note;
      part: JudgePart;
      judgment: Judgment;
      deltaMs: number;
      t: number;
      points: number;
      streak: number;
      multiplier: number;
    }
  | { type: 'tick'; note: HoldNote; t: number; points: number }
  | {
      type: 'streak';
      streak: number;
      announce: boolean;
      milestone?: StreakMilestone;
      multiplier: number;
      multiplierChanged: boolean;
      broken: boolean;
    }
  | { type: 'stage'; index: number; final: boolean; t: number; bonus: number }
  | { type: 'holdStart'; note: HoldNote; t: number }
  | { type: 'holdEnd'; note: HoldNote; ok: boolean; t: number; full: boolean; held: number; points: number }
  /** Várias notas longas completas seguidas (a cada HOLD_COMBO_EVERY). */
  | { type: 'holdCombo'; count: number; t: number }
  | { type: 'emptyTap'; lane: Lane; t: number }
  | { type: 'complete'; t: number }
  /** Erro que encerra a partida. `note` = nota errada (null: toque fora de qualquer tecla). */
  | { type: 'fail'; note: Note | null; lane: Lane; t: number; reason: 'miss' | 'early' | 'stray'; detail?: string }
  /** Toque numa pista sem tecla perto: é erro (quebra a sequência). */
  | { type: 'strayTap'; lane: Lane; t: number };

interface PointerState {
  laneX: number;
  downX: number;
  downAt: number;
  hold: number;
  armed: number;
  /** O toque deste dedo já acertou uma nota (o arrasto que vem depois não pune direção errada). */
  used: boolean;
  /** Pista em que o dedo está agora (inteira). */
  lane: number;
  /** Último arrasto deste dedo (s). */
  lastFlickT: number;
}

/**
 * Folga para toque entregue atrasado pelo aparelho (s). O julgamento é sempre pelo carimbo do evento; só a
 * decisão automática de "passou sem toque" espera este tanto a mais.
 */
const LATE_DELIVERY_S = 0.12;

/** Distância máxima (em pistas) entre o dedo e o caminho do hold. */
const HOLD_TOLERANCE = 1.0;
/**
 * Nota longa em curva: o dedo precisa acompanhar o caminho. Folga de 0,85 pista (um polegar fora do centro que
 * escorrega um pouco continua valendo), e o dedo pode vir até 0,3 s atrás da curva (ninguém acompanha um
 * caminho que se move sem atraso). Quem não leva o dedo para a outra pista continua errando.
 */
const CURVE_TOLERANCE = 0.75;
const CURVE_LAG_S = 0.3;
/** Tempo fora do caminho antes de soltar o hold (s). */
const HOLD_OFF_PATH_GRACE = 0.25;
/** Na curva a folga fora do caminho é curta: levar o dedo antes da hora (ou não levar) erra. */
const CURVE_OFF_PATH_GRACE = 0.12;
/** Quanto o dedo pode ir na frente da curva (s): quase nada — o arrasto tem de seguir o caminho. */
const CURVE_LEAD_S = 0.04;
/**
 * O toque só vale para a tecla da pista onde o dedo está (até 0,6 pista do centro dela: um polegar um pouco
 * fora do centro, ou logo depois da divisa, ainda é daquela pista). Nunca acerta a tecla da pista vizinha.
 */
const OWN_LANE = 0.6;
/** Pode soltar a nota longa até 40% da duração antes do fim (ou 0,5 s, o que for maior) sem errar. */
const HOLD_EARLY_FRACTION = 0.4;
const HOLD_EARLY_MIN_S = 0.5;

export interface SessionOptions {
  missPenalty?: MissPenalty;
  /** Como no original: um ERROU encerra a partida (o tutorial não usa). */
  failOnMiss?: boolean;
}

export class GameSession {
  readonly chart: Chart;
  readonly rules: DifficultyRules;
  readonly windows: { tap: Windows; flick: Windows };
  readonly tracker: StreakTracker;
  readonly rawMax: number;
  readonly stageBonus: number;
  readonly totalUnits: number;
  readonly states: NoteState[];
  readonly endTime: number;
  readonly stageCount: number;

  /** Fase atual: 0 = introdução; aumenta a cada nota de fase resolvida. */
  stage = 0;
  raw = 0;
  readonly counts: Record<Judgment, number>;
  judgedUnits = 0;
  completed = false;
  /** Partida encerrada por erro (falha). */
  failed = false;
  /** Nota que causou o erro (para continuar a partida dela). */
  private failNote: Note | null = null;
  private failOnMiss: boolean;
  /** Motivo do próximo ERROU (para a tela dizer "cedo demais" ou "fora da tecla"). */
  private missReason: 'miss' | 'early' | 'stray' = 'miss';
  /** Toques fora de qualquer tecla nesta partida. */
  strayTaps = 0;

  private events: GameEvent[] = [];
  private pointers = new Map<number, PointerState>();
  private activeHolds: number[] = [];
  private scanFrom = 0;
  private accSum = 0;
  private deltaSum = 0;
  private deltaCount = 0;
  private early = 0;
  private late = 0;
  private allPerfect = true;
  private maxGoodS: number;

  constructor(chart: Chart, opts: SessionOptions = {}) {
    this.chart = chart;
    this.rules = DIFFICULTY_RULES[chart.difficulty];
    this.windows = computeWindows(chart.tempo.bpm, chart.difficulty);
    this.failOnMiss = !!opts.failOnMiss;
    const penalty = opts.missPenalty ?? DEFAULT_MISS_PENALTY;
    this.tracker = new StreakTracker(this.rules.milestones, penalty);
    const scale = computeScoreScale(chart, penalty);
    this.rawMax = scale.rawMax;
    this.stageBonus = scale.stageBonus;
    this.totalUnits = totalUnits(chart);
    this.counts = Object.fromEntries(JUDGMENTS.map((j) => [j, 0])) as Record<Judgment, number>;
    this.states = chart.notes.map((n) => ({
      status: 'pending',
      judgment: null,
      tailJudgment: null,
      hitAt: -1,
      endedAt: -1,
      pointerId: -1,
      ticks: n.kind === 'hold' ? holdTicks(n, chart.tempo) : [],
      ticksDone: 0,
      offPathSince: -1,
      graceUntil: -1,
    }));
    this.endTime = chart.notes.reduce((m, n) => Math.max(m, noteEnd(n)), 0);
    this.stageCount = chart.notes.filter((n) => n.kind === 'stage').length;
    this.maxGoodS = (Math.max(this.windows.tap.good, this.windows.flick.good) / 1000) * EARLY_GOOD_SCALE;
  }

  // ------------------------------------------------------------------ leitura

  /** Pontuação exibida (inteira). Partida perfeita = máximo da dificuldade. */
  get score(): number {
    if (this.completed && this.allPerfect && this.judgedUnits === this.totalUnits) return this.rules.displayMax;
    return displayScore(this.raw, this.rawMax, this.chart.difficulty);
  }

  get streak(): number {
    return this.tracker.streak;
  }

  get multiplier(): number {
    return this.tracker.multiplier;
  }

  /** Esvazia e devolve a fila de eventos desde a última chamada. */
  drainEvents(): GameEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  stats(): AttemptStats {
    return {
      score: this.score,
      counts: { ...this.counts },
      maxStreak: this.tracker.maxStreak,
      judgedUnits: this.judgedUnits,
      totalUnits: this.totalUnits,
      accuracy: this.totalUnits > 0 ? this.accSum / this.totalUnits : 0,
      meanOffsetMs: this.deltaCount > 0 ? this.deltaSum / this.deltaCount : 0,
      early: this.early,
      late: this.late,
      stagesReached: this.stage,
      completed: this.completed,
    };
  }

  /** Janela "good" (s) de uma nota. */
  /** O toque no instante t está dentro da janela da nota? Adiantado vale um pouco mais (tecla acima do bloco). */
  private inWindow(n: Note, t: number): boolean {
    const g = this.goodWindowS(n);
    return t < n.t ? n.t - t <= g * EARLY_GOOD_SCALE : t - n.t <= g;
  }

  private goodWindowS(n: Note): number {
    return (n.kind === 'swipe' ? this.windows.flick.good : this.windows.tap.good) / 1000;
  }

  // ------------------------------------------------------------------ julgamento

  private judge(note: Note, part: JudgePart, j: Judgment, deltaMs: number, t: number): void {
    const change = this.tracker.apply(j);
    let points = JUDGMENT_POINTS[j] * change.multiplierBefore;
    if (note.kind === 'stage' && j !== 'miss') points += this.stageBonus;
    this.raw += points;
    this.counts[j] += 1;
    this.judgedUnits += 1;
    this.accSum += JUDGMENT_ACCURACY[j];
    if (j !== 'perfectPlus') this.allPerfect = false;
    if (j !== 'miss') {
      this.deltaSum += deltaMs;
      this.deltaCount += 1;
      const w = note.kind === 'swipe' ? this.windows.flick : this.windows.tap;
      if (deltaMs < -w.perfectPlus) this.early += 1;
      else if (deltaMs > w.perfectPlus) this.late += 1;
    }
    this.events.push({
      type: 'judge',
      note,
      part,
      judgment: j,
      deltaMs,
      t,
      points,
      streak: change.after,
      multiplier: change.multiplierAfter,
    });
    if (change.after !== change.before || j === 'miss') {
      this.events.push({
        type: 'streak',
        streak: change.after,
        announce: change.announce,
        milestone: change.milestone,
        multiplier: change.multiplierAfter,
        multiplierChanged: change.multiplierAfter !== change.multiplierBefore,
        broken: j === 'miss' && change.before > 0,
      });
    }
    if (j === 'miss' && this.failOnMiss && !this.failed) {
      this.failed = true;
      this.failNote = note;
      this.events.push({ type: 'fail', note, lane: note.lane, t, reason: this.missReason });
    }
    this.missReason = 'miss';
    if (note.kind === 'stage') {
      this.stage = note.stage;
      this.events.push({
        type: 'stage',
        index: note.stage,
        final: note.stage >= this.stageCount,
        t,
        bonus: j === 'miss' ? 0 : this.stageBonus,
      });
    }
  }

  // ------------------------------------------------------------------ busca de notas

  private laneOf(x: number): Lane {
    return Math.min(2, Math.max(0, Math.round(x))) as Lane;
  }

  /**
   * Nota que um toque (ou arrasto) na posição `laneX` deve acertar no instante t: só a pista do dedo (até
   * OWN_LANE do centro dela) e só dentro da janela do BOM. Na mesma pista vale a mais cedo; passa para a
   * seguinte só se a mais cedo já estiver fora do ÓTIMO e a seguinte mais perto no tempo.
   * `mode`: 'press' aceita toque/longa/fase/arrastar (arrastar só arma); 'flick' só arrastar.
   */
  private findCandidate(laneX: number, t: number, mode: 'press' | 'flick'): number {
    // dedo além da pista da ponta (borda da tela) é da pista da ponta
    laneX = Math.max(0, Math.min(2, laneX));
    const near = this.laneOf(laneX);
    // primeiro a pista mais perto do dedo; a outra (dedo logo depois da divisa) só se a mais perto não tiver tecla
    const lanes = [near, ...[0, 1, 2].filter((L) => L !== near && Math.abs(laneX - L) <= OWN_LANE)];
    for (const L of lanes) {
      const i = this.candidateInLane(L, t, mode);
      if (i >= 0) return i;
    }
    return -1;
  }

  /** Tecla da pista L para um toque no instante t (mais cedo primeiro; ver findCandidate). */
  private candidateInLane(L: number, t: number, mode: 'press' | 'flick'): number {
    const notes = this.chart.notes;
    let own = -1;
    let ownDt = Infinity;
    for (let i = this.scanFrom; i < notes.length; i++) {
      const n = notes[i];
      if (n.t - t > this.maxGoodS) break;
      if (n.lane !== L || this.states[i].status !== 'pending') continue;
      if (mode === 'flick' && n.kind !== 'swipe') continue;
      // tecla de arrastar que outro dedo já encostou (está armada nele) não é deste dedo
      if (n.kind === 'swipe' && mode === 'press' && this.armedByOther(i)) continue;
      const dt = Math.abs(t - n.t);
      if (!this.inWindow(n, t)) continue;
      if (own < 0) {
        own = i;
        ownDt = dt;
      } else if (dt < ownDt && ownDt * 1000 > this.greatMs(notes[own])) {
        own = i;
        ownDt = dt;
      }
    }
    return own;
  }

  private armedByOther(i: number): boolean {
    for (const p of this.pointers.values()) if (p.armed === i) return true;
    return false;
  }

  /** Próxima tecla pendente na pista do dedo que ainda não chegou à janela (para o "cedo demais"). */
  private findEarly(laneX: number, t: number): number {
    laneX = Math.max(0, Math.min(2, laneX));
    const L = this.laneOf(laneX);
    const notes = this.chart.notes;
    for (let i = this.scanFrom; i < notes.length; i++) {
      const n = notes[i];
      const ahead = (n.t - t) * 1000;
      if (ahead > Math.max(EARLY_MISS_MS, 300)) break;
      if (this.states[i].status !== 'pending' || n.lane !== L) continue;
      if (ahead > 0) return i;
    }
    return -1;
  }

  private greatMs(n: Note): number {
    return n.kind === 'swipe' ? this.windows.flick.great : this.windows.tap.great;
  }

  // ------------------------------------------------------------------ entrada

  /** Dedo (ou tecla) pressionado na posição `laneX` (0..2, contínuo). */
  /** Partida acabou (completa ou falhou). */
  get ended(): boolean {
    return this.completed || this.failed;
  }

  /**
   * Dedo encostou. `injected`: dedo que já estava na tela quando a partida começou ou voltou (não é um toque
   * novo: não acerta nem erra nada sozinho, a não ser retomar uma nota longa suspensa).
   */
  pointerDown(id: number, t: number, laneX: number, injected = false): void {
    if (this.failed) return;
    const p: PointerState = {
      laneX, downX: laneX, downAt: t, hold: -1, armed: -1, used: false,
      lane: this.laneOf(laneX), lastFlickT: -1e9,
    };
    this.pointers.set(id, p);
    // Retomada após pausa: dedo de volta sobre um hold suspenso.
    for (const hi of this.activeHolds) {
      const st = this.states[hi];
      const note = this.chart.notes[hi] as HoldNote;
      if (st.pointerId < 0 && st.graceUntil >= t && Math.abs(holdXAt(note, t) - laneX) <= HOLD_TOLERANCE) {
        st.pointerId = id;
        st.graceUntil = -1;
        p.hold = hi;
        return;
      }
    }
    if (injected) return;
    // processa o tempo até o instante do toque (uma tecla que já passou erra antes de o toque ser julgado)
    // os toques chegam em ordem: o que veio antes deste já chegou (sem folga de entrega aqui)
    this.update(t, 0);
    if (this.failed) return;
    const i = this.findCandidate(laneX, t, 'press');
    if (i < 0) {
      // tecla dupla com os dois polegares perto da divisa: o primeiro pegou a tecla da pista deste dedo, mas
      // também estava em cima da outra tecla da dupla (mesmo instante). Os dois dedos juntos cobrem as duas.
      const r = this.chordRescue(laneX, t);
      if (r >= 0) {
        if (this.chart.notes[r].kind === 'swipe') p.armed = r;
        else this.pressNote(id, p, r, t);
        return;
      }
    }
    if (i < 0) {
      const lane = this.laneOf(laneX);
      const e = this.findEarly(laneX, t);
      if (e >= 0) {
        const n = this.chart.notes[e];
        // arrastar: o dedo pode encostar antes e deslizar na hora; o gesto é julgado no arrasto
        if (n.kind === 'swipe') {
          p.armed = e;
          return;
        }
        if ((n.t - t) * 1000 <= EARLY_MISS_MS) {
          // tocou cedo demais na tecla que vem chegando: ela é gasta como erro
          this.missReason = 'early';
          this.missNote(e, t);
          return;
        }
      }
      // um dedo segurando uma nota longa e o outro tocando: o celular balança e o polegar livre vem de lado;
      // se houver uma tecla na hora a até uma pista do dedo (fora da pista segurada), o toque é dela
      const r2 = this.holdRescue(id, laneX, t);
      if (r2 >= 0) {
        if (this.chart.notes[r2].kind === 'swipe') p.armed = r2;
        else this.pressNote(id, p, r2, t);
        return;
      }
      // toque fora de qualquer tecla: é erro (quem toca sem parar nas pistas perde)
      this.strayTaps++;
      this.events.push({ type: 'strayTap', lane, t });
      this.strayDetail = this.describeStray(laneX, t);
      this.strayMiss(lane, t);
      return;
    }
    if (this.chart.notes[i].kind === 'swipe') {
      p.armed = i;
      return;
    }
    this.pressNote(id, p, i, t);
  }

  /**
   * Dupla resolvida pelos dois dedos: a tecla da pista deste dedo acabou de ser tocada (até 120 ms) por outro
   * dedo que está a até OWN_LANE da outra tecla da dupla (mesmo instante, ainda pendente). Devolve essa outra.
   */
  private chordRescue(laneX: number, t: number): number {
    const L = this.laneOf(Math.max(0, Math.min(2, laneX)));
    const notes = this.chart.notes;
    for (let i = Math.max(0, this.scanFrom - 8); i < notes.length; i++) {
      const n = notes[i];
      if (n.t - t > this.maxGoodS) break;
      const st = this.states[i];
      if (n.lane !== L || st.status === 'pending' || st.hitAt < 0 || t - st.hitAt > 0.12) continue;
      for (let k = Math.max(0, i - 3); k < Math.min(notes.length, i + 4); k++) {
        const m = notes[k];
        if (k === i || m.lane === L || Math.abs(m.t - n.t) > 0.04 || this.states[k].status !== 'pending') continue;
        if (!this.inWindow(m, t)) continue;
        for (const q of this.pointers.values()) {
          if (Math.abs(Math.max(0, Math.min(2, q.downX)) - m.lane) <= OWN_LANE && (q.hold === i || q.used)) return k;
        }
      }
    }
    return -1;
  }

  private strayDetail = '';
  /** Notas longas completas seguidas. */
  holdStreak = 0;
  /** Pontos já somados por nota longa (batidas), para a tela mostrar o acumulado. */
  readonly holdPoints = new Map<number, number>();

  /** Durante uma nota longa segurada por outro dedo: tecla na hora a até 1 pista do toque (não a segurada). */
  private holdRescue(id: number, laneX: number, t: number): number {
    const holding = [...this.pointers.entries()].filter(([pid, q]) => pid !== id && q.hold >= 0);
    if (!holding.length) return -1;
    const heldLanes = holding.map(([, q]) => Math.round(Math.max(0, Math.min(2, q.laneX))));
    const x = Math.max(0, Math.min(2, laneX));
    let best = -1, bestD = Infinity;
    for (let i = this.scanFrom; i < this.chart.notes.length; i++) {
      const n = this.chart.notes[i];
      if (n.t - t > this.maxGoodS) break;
      if (this.states[i].status !== 'pending') continue;
      if (heldLanes.includes(n.lane) && Math.abs(x - n.lane) > OWN_LANE) continue;
      // só toque/cabeça de nota longa/fase: seta continua exigindo o dedo na própria pista
      if (n.kind === 'swipe' || Math.abs(x - n.lane) > 1.0 || !this.inWindow(n, t)) continue;
      const d = Math.abs(t - n.t) + Math.abs(x - n.lane) * 0.05;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** Texto de diagnóstico do toque fora da tecla: onde o dedo foi visto e qual tecla estava mais perto. */
  private describeStray(laneX: number, t: number): string {
    let near = -1, nd = Infinity;
    for (let i = Math.max(0, this.scanFrom - 4); i < this.chart.notes.length; i++) {
      const n = this.chart.notes[i];
      if (n.t - t > 1) break;
      const d = Math.abs(n.t - t);
      if (d < nd && this.states[i].status === 'pending') {
        nd = d;
        near = i;
      }
    }
    const nomes = ['esquerda', 'meio', 'direita'];
    const dedo = `dedo visto em ${laneX.toFixed(2)} (0=esquerda, 1=meio, 2=direita)`;
    const holds = [...this.pointers.values()].filter((q) => q.hold >= 0).length;
    if (near < 0) return `${dedo}; nenhuma tecla perto${holds ? '; segurando nota longa' : ''}`;
    const n = this.chart.notes[near];
    const ms = Math.round((t - n.t) * 1000);
    return `${dedo}; tecla mais perto: ${nomes[n.lane]}, ${Math.abs(ms)} ms ${ms < 0 ? 'antes' : 'depois'}${holds ? '; segurando nota longa' : ''}`;
  }

  /** Gasta a tecla `i` como ERROU no instante t (toque cedo demais). */
  private missNote(i: number, t: number): void {
    const n = this.chart.notes[i];
    const st = this.states[i];
    st.status = 'missed';
    st.judgment = 'miss';
    st.hitAt = t;
    const deltaMs = (t - n.t) * 1000;
    if (n.kind === 'hold') {
      this.judge(n, 'head', 'miss', deltaMs, t);
      st.tailJudgment = 'miss';
      st.endedAt = t;
      this.judge(n, 'tail', 'miss', 0, t);
    } else {
      this.judge(n, 'note', 'miss', deltaMs, t);
    }
  }

  /** Toque fora da tecla: quebra a sequência como um ERROU e, na partida normal, encerra. */
  private strayMiss(lane: Lane, t: number): void {
    const change = this.tracker.apply('miss');
    if (change.after !== change.before) {
      this.events.push({
        type: 'streak', streak: change.after, announce: false, milestone: change.milestone,
        multiplier: change.multiplierAfter, multiplierChanged: change.multiplierAfter !== change.multiplierBefore,
        broken: change.before > 0,
      });
    }
    this.allPerfect = false;
    if (this.failOnMiss && !this.failed) {
      this.failed = true;
      this.failNote = null;
      this.events.push({ type: 'fail', note: null, lane, t, reason: 'stray', detail: this.strayDetail });
    }
  }

  /** Julga o toque/cabeça de barra `i` pelo dedo `id` no instante t. */
  private pressNote(id: number, p: PointerState, i: number, t: number): void {
    const note = this.chart.notes[i];
    const deltaMs = (t - note.t) * 1000;
    const j = classify(deltaMs, this.windows.tap) ?? 'good';
    const st = this.states[i];
    st.judgment = j;
    st.hitAt = t;
    p.used = true;
    if (note.kind === 'hold') {
      st.status = 'holding';
      st.pointerId = id;
      p.hold = i;
      this.activeHolds.push(i);
      this.judge(note, 'head', j, deltaMs, t);
      this.events.push({ type: 'holdStart', note, t });
    } else {
      st.status = 'hit';
      this.judge(note, 'note', j, deltaMs, t);
    }
  }

  pointerMove(id: number, _t: number, laneX: number): void {
    const p = this.pointers.get(id);
    if (!p) return;
    p.laneX = laneX;
    // deslizar o dedo para outra pista não acerta nada: cada tecla precisa de um toque (ou do arrasto, nas
    // teclas de arrastar)
    p.lane = this.laneOf(laneX);
  }

  pointerUp(id: number, t: number, laneX: number): void {
    const p = this.pointers.get(id);
    if (!p) return;
    // processa o tempo até o instante exato do toque antes de julgar a soltura: o resultado não depende
    // de quando o próximo quadro chega (soltar depois do fim do hold = segurou até o fim)
    // os toques chegam em ordem: o que veio antes deste já chegou (sem folga de entrega aqui)
    this.update(t, 0);
    p.laneX = laneX;
    this.pointers.delete(id);
    if (p.hold >= 0) {
      const st = this.states[p.hold];
      if (st.status === 'holding' && st.pointerId === id) this.releaseHold(p.hold, t);
    }
  }

  /**
   * Swipe reconhecido. `id` = ponteiro que fez o gesto (null para teclado). `laneX` opcional quando não
   * há ponteiro: sem pista, vale a nota de swipe pendente mais próxima no tempo.
   *
   * Direção errada só é erro quando o dedo encostou na própria nota de arrastar (ou começou na pista dela,
   * sem ter tocado outra nota antes). Um arrasto que sobra de outro gesto (o polegar rolando ao soltar uma
   * tecla, o fim de uma nota longa, o outro dedo) nunca erra uma nota: ou acerta na direção certa, ou é
   * ignorado.
   */
  flick(id: number | null, t: number, angle: number, laneX?: number): void {
    if (this.failed) return;
    const p = id !== null ? this.pointers.get(id) : undefined;
    // Fim de hold com seta.
    if (p && p.hold >= 0) {
      const hi = p.hold;
      const st = this.states[hi];
      const note = this.chart.notes[hi] as HoldNote;
      if (st.status === 'holding' && note.endDir) {
        const deltaMs = (t - note.end) * 1000;
        // a seta do fim só vale perto do fim (adiantado até o ÓTIMO) e na direção certa; fora disso o arrasto
        // não termina a nota (o dedo continua segurando; soltar sem a seta certa é erro)
        if (deltaMs >= -this.windows.flick.great && deltaMs <= this.windows.flick.good && matchesDir(angle, note.endDir)) {
          const j: Judgment = classify(deltaMs, this.windows.flick) ?? 'good';
          this.finishHold(hi, t, j, deltaMs);
          p.hold = -1;
          p.used = true;
          return;
        }
      }
      // perto do fim da barra, um arrasto para uma tecla de arrastar que chega agora: a barra termina ali
      // (vale como soltar naquele instante) e o arrasto acerta a tecla. Ex.: segurar e já deslizar para baixo.
      let forced = st.status === 'holding' && note.end - t <= Math.max(0.3, (note.end - note.t) * 0.25)
        ? this.findNearestFlick(t, angle, true)
        : -1;
      // só a tecla de arrastar da pista onde o dedo está agora
      if (forced >= 0 && !this.fingerOnLane({ ...p, downX: p.laneX }, this.chart.notes[forced].lane)) forced = -1;
      // mexer o dedo durante a barra não conta como arrasto solto
      if (forced < 0 || Math.abs(t - this.chart.notes[forced].t) * 1000 > this.windows.flick.great) return;
      this.releaseHold(hi, t);
      p.hold = -1;
      this.hitSwipe(forced, t, p);
      return;
    }
    const notes = this.chart.notes;
    if (p) p.lastFlickT = t;
    let i = -1;
    let strict = false;
    // dedo que já acertou uma tecla: o arrasto dele só vale para uma tecla de arrastar bem no instante
    // (o polegar rolando ao soltar não adianta a tecla de arrastar seguinte)
    const usedLimit = p && p.used ? this.windows.flick.perfect / 1000 : Infinity;
    if (p && p.armed >= 0 && this.states[p.armed].status === 'pending') {
      const n = notes[p.armed];
      if (this.inWindow(n, t)) {
        i = p.armed;
        // direção errada só é erro se o dedo encostou na própria pista da tecla (não na vizinha)
        strict = Math.abs(Math.max(0, Math.min(2, p.downX)) - n.lane) <= OWN_LANE;
      }
    }
    if (i < 0) {
      const ref = p ? p.downX : laneX;
      i = ref === undefined ? this.findNearestFlick(t, angle, false) : this.findCandidate(ref, t, 'flick');
      if (i >= 0) {
        const n = notes[i];
        // dedo novo que começou na pista da nota, bem no instante dela: o gesto é para ela (direção errada conta)
        strict =
          id === null ||
          (!!p && !p.used && Math.abs(p.downX - n.lane) <= OWN_LANE && Math.abs(t - n.t) * 1000 <= this.windows.flick.perfect);
        if (!matchesDir(angle, (n as { dir: SwipeDir }).dir)) {
          // outra nota de arrastar na janela com a direção certa (swipe duplo, pista vizinha)
          const alt = this.findNearestFlick(t, angle, true);
          if (alt >= 0 && (!p || this.fingerOnLane(p, notes[alt].lane))) {
            i = alt;
            strict = false;
          }
        }
      }
    }
    // a tecla de arrastar mais próxima na direção certa, desde que o dedo esteja (ou tenha encostado) na pista
    // dela: um dedo de outra pista não acerta
    if (i < 0) {
      i = this.findNearestFlick(t, angle, true);
      if (i >= 0 && p && !this.fingerOnLane(p, notes[i].lane)) i = -1;
    }
    if (i < 0) return;
    const note = notes[i];
    if (note.kind !== 'swipe') return;
    if (!strict && Math.abs(t - note.t) > usedLimit) return;
    const deltaMs = (t - note.t) * 1000;
    const st = this.states[i];
    if (matchesDir(angle, note.dir)) {
      this.hitSwipe(i, t, p);
    } else if (strict && Math.abs(deltaMs) <= this.windows.flick.great) {
      st.status = 'missed';
      st.judgment = 'miss';
      st.hitAt = t;
      this.judge(note, 'note', 'miss', deltaMs, t);
      if (p) p.armed = -1;
    }
  }

  /** O dedo encostou na pista `lane` ou está nela agora? */
  private fingerOnLane(p: PointerState, lane: number): boolean {
    const c = (x: number) => Math.max(0, Math.min(2, x));
    return Math.abs(c(p.downX) - lane) <= OWN_LANE || Math.abs(c(p.laneX) - lane) <= OWN_LANE;
  }

  /** Acerta a tecla de arrastar `i` (direção já conferida). */
  private hitSwipe(i: number, t: number, p: PointerState | undefined): void {
    const note = this.chart.notes[i];
    const deltaMs = (t - note.t) * 1000;
    const j = classify(deltaMs, this.windows.flick) ?? 'good';
    const st = this.states[i];
    st.status = 'hit';
    st.judgment = j;
    st.hitAt = t;
    this.judge(note, 'note', j, deltaMs, t);
    if (p) {
      p.armed = -1;
      p.used = true;
      p.lastFlickT = t;
    }
  }

  /** Swipe pendente mais próximo no tempo; `matchOnly`: só os que pedem esta direção. */
  private findNearestFlick(t: number, angle: number, matchOnly: boolean): number {
    const notes = this.chart.notes;
    let best = -1;
    let bestScore = Infinity;
    for (let i = this.scanFrom; i < notes.length; i++) {
      const n = notes[i];
      if (n.t - t > this.maxGoodS) break;
      if (n.kind !== 'swipe' || this.states[i].status !== 'pending') continue;
      const dt = Math.abs(t - n.t);
      if (!this.inWindow(n, t)) continue;
      const ok = matchesDir(angle, n.dir);
      if (matchOnly && !ok) continue;
      const s = dt + (ok ? 0 : 1);
      if (s < bestScore) {
        bestScore = s;
        best = i;
      }
    }
    return best;
  }

  private releaseHold(hi: number, t: number): void {
    const note = this.chart.notes[hi] as HoldNote;
    const deltaMs = (t - note.end) * 1000;
    const w = this.windows.tap;
    let j: Judgment;
    // Margem para soltar antes do fim: quem segurou a maior parte não perde a nota, só não ganha a nota
    // completa (as batidas de hold que faltavam não pontuam e o julgamento do fim cai).
    const dur = note.end - note.t;
    const remaining = -deltaMs / 1000;
    // como nos vídeos de referência: depois de acertar a cabeça, soltar antes nunca é erro; quanto mais
    // cedo, menor o julgamento do fim e menos batidas de hold pontuam
    const lenient = remaining <= Math.max(HOLD_EARLY_MIN_S, dur * HOLD_EARLY_FRACTION) || remaining > 0;
    if (note.endDir) {
      // Soltou sem deslizar: o gesto da nota é segurar E deslizar no fim; sem o arrasto, a nota não foi feita.
      // (Um arrasto ao soltar é reconhecido antes da soltura e termina a nota pelo caminho do arrasto.)
      j = 'miss';
    } else if (deltaMs >= -w.perfectPlus) {
      j = 'perfectPlus';
    } else {
      // soltou antes: a nota do fim é proporcional ao quanto segurou (95% = PERFEITO, 75% = ÓTIMO, menos = BOM)
      const held = dur > 0 ? Math.max(0, Math.min(1, (t - note.t) / dur)) : 1;
      const c = classify(deltaMs, w);
      const byFrac: Judgment = held >= 0.95 ? 'perfect' : held >= 0.75 ? 'great' : 'good';
      j = c && c !== 'good' ? c : lenient ? byFrac : 'miss';
    }
    this.finishHold(hi, t, j, deltaMs);
  }

  private finishHold(hi: number, t: number, j: Judgment, deltaMs: number): void {
    const st = this.states[hi];
    const note = this.chart.notes[hi] as HoldNote;
    st.status = j === 'miss' ? 'broken' : 'done';
    st.tailJudgment = j;
    st.endedAt = t;
    st.pointerId = -1;
    this.activeHolds = this.activeHolds.filter((x) => x !== hi);
    for (const p of this.pointers.values()) {
      if (p.hold !== hi) continue;
      // o dedo continua na tela: a próxima nota longa precisa de um toque novo (nada começa sozinho)
      p.hold = -1;
      p.lane = this.laneOf(p.laneX);
    }
    this.judge(note, 'tail', j, j === 'miss' ? 0 : deltaMs, t);
    const dur = note.end - note.t;
    const held = j === 'miss' ? 0 : dur > 0 ? Math.max(0, Math.min(1, (t - note.t) / dur)) : 1;
    // segurou até o fim (ou terminou com a seta certa): bônus de longa completa
    const full = j === 'perfectPlus' && (held >= 0.97 || !!note.endDir);
    let pts = this.holdPoints.get(hi) ?? 0;
    if (full) {
      const bonus = HOLD_FULL_BONUS * this.tracker.multiplier;
      this.raw += bonus;
      pts += bonus;
      this.holdStreak++;
    } else this.holdStreak = 0;
    this.events.push({ type: 'holdEnd', note, ok: j !== 'miss', t, full, held, points: pts });
    if (full && this.holdStreak % HOLD_COMBO_EVERY === 0) this.events.push({ type: 'holdCombo', count: this.holdStreak, t });
  }

  // ------------------------------------------------------------------ pausa

  /**
   * Continua depois do erro, na mesma partida: pontos, streak e estatísticas continuam somando e a nota
   * que errou volta a ser uma nota para acertar. As notas já julgadas não são julgadas de novo.
   */
  revive(): void {
    if (!this.failed) return;
    this.failed = false;
    // continuar depois do erro: a sequência recomeça do zero (o fogo e o multiplicador precisam ser
    // reconquistados; a tela volta "morna")
    this.tracker.streak = 0;
    const note = this.failNote;
    this.failNote = null;
    const idx = note ? this.chart.notes.indexOf(note) : -1;
    if (idx >= 0) {
      const st = this.states[idx];
      const judgedParts = note!.kind === 'hold' ? 2 : 1;
      this.counts.miss = Math.max(0, this.counts.miss - judgedParts);
      this.judgedUnits = Math.max(0, this.judgedUnits - judgedParts);
      st.status = 'pending';
      st.judgment = null;
      st.tailJudgment = null;
      st.hitAt = -1;
      st.endedAt = -1;
      this.scanFrom = Math.min(this.scanFrom, idx);
    }
  }

  /** Pausa: solta todos os dedos; holds em andamento ficam suspensos (não quebram). */
  suspend(): void {
    for (const hi of this.activeHolds) {
      this.states[hi].pointerId = -1;
      this.states[hi].graceUntil = -1;
      this.states[hi].offPathSince = -1;
    }
    this.pointers.clear();
  }

  /** Retomada: o jogador tem um curto intervalo para pôr o dedo de volta nos holds suspensos. */
  resume(t: number): void {
    for (const hi of this.activeHolds) {
      const st = this.states[hi];
      if (st.pointerId < 0) st.graceUntil = t + 0.45;
    }
  }

  // ------------------------------------------------------------------ tempo

  /** Avança o tempo: erros automáticos, batidas de hold, fim de holds e fim da música. */
  update(t: number, grace = LATE_DELIVERY_S): void {
    if (this.failed) return;
    const notes = this.chart.notes;
    // 1. Notas que passaram da janela sem ação.
    for (let i = this.scanFrom; i < notes.length; i++) {
      const n = notes[i];
      if (n.t > t) break;
      const st = this.states[i];
      if (st.status !== 'pending') continue;
      // a tecla só é dada como perdida um pouco depois da janela: um toque que o aparelho entregou atrasado
      // (o carimbo do evento é o instante real em que o dedo encostou) ainda pode chegar e valer
      if (t - n.t > this.goodWindowS(n) + grace) {
        st.status = 'missed';
        st.judgment = 'miss';
        st.hitAt = t;
        if (n.kind === 'hold') {
          this.judge(n, 'head', 'miss', 0, t);
          st.tailJudgment = 'miss';
          st.endedAt = t;
          this.judge(n, 'tail', 'miss', 0, t);
        } else {
          this.judge(n, 'note', 'miss', 0, t);
        }
      }
    }
    while (this.scanFrom < notes.length && this.states[this.scanFrom].status !== 'pending') this.scanFrom++;

    // 2. Holds em andamento.
    for (const hi of [...this.activeHolds]) {
      const note = notes[hi] as HoldNote;
      const st = this.states[hi];
      if (st.status !== 'holding') continue;
      const bound = st.pointerId >= 0;
      while (st.ticksDone < st.ticks.length && st.ticks[st.ticksDone] <= t) {
        if (bound) {
          const pts = HOLD_TICK_POINTS * this.tracker.multiplier;
          this.raw += pts;
          this.holdPoints.set(hi, (this.holdPoints.get(hi) ?? 0) + pts);
          this.events.push({ type: 'tick', note, t: st.ticks[st.ticksDone], points: pts });
        }
        st.ticksDone++;
      }
      if (bound) {
        const p = this.pointers.get(st.pointerId);
        if (p) {
          const curve = note.path.some((q) => Math.abs(q.x - note.lane) > 0.01);
          const fx = Math.max(-0.4, Math.min(2.4, p.laneX));
          let off = Math.abs(fx - holdXAt(note, Math.min(t, note.end)));
          if (curve) {
            // dedo um pouco atrás da curva (ou já adiantado para onde ela vai) ainda está no caminho
            for (let dt = -CURVE_LEAD_S; dt <= CURVE_LAG_S + 1e-9; dt += 0.02) off = Math.min(off, Math.abs(fx - holdXAt(note, Math.max(note.t, Math.min(note.end, t - dt)))));
          }
          if (off > (curve ? CURVE_TOLERANCE : HOLD_TOLERANCE)) {
            if (st.offPathSince < 0) st.offPathSince = t;
            else if (t - st.offPathSince > (curve ? CURVE_OFF_PATH_GRACE : HOLD_OFF_PATH_GRACE)) {
              // nota longa em curva: quem não leva o dedo para a outra pista não fez a nota (erro);
              // reta: saiu do caminho vale como soltar antes do fim
              if (curve) this.finishHold(hi, t, 'miss', 0);
              else this.releaseHold(hi, st.offPathSince);
              continue;
            }
          } else st.offPathSince = -1;
        }
      } else if (st.graceUntil >= 0 && t > st.graceUntil) {
        // depois da pausa o dedo não voltou: conta como soltar ali
        this.releaseHold(hi, Math.min(t, note.end));
        continue;
      }
      if (!note.endDir && t >= note.end && bound) {
        this.finishHold(hi, Math.min(t, note.end), 'perfectPlus', 0);
      } else if (note.endDir && (t - note.end) * 1000 > this.windows.flick.good) {
        // nota longa com seta: segurar até o fim sem deslizar não faz a nota (o gesto é segurar E deslizar)
        this.finishHold(hi, t, 'miss', 0);
      }
    }

    // 4. Fim da música.
    if (!this.completed && this.scanFrom >= notes.length && this.activeHolds.length === 0 && t >= this.endTime) {
      this.completed = true;
      this.events.push({ type: 'complete', t });
    }
  }
}
