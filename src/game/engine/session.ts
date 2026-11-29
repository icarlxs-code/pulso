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
  | { type: 'holdEnd'; note: HoldNote; ok: boolean; t: number }
  | { type: 'emptyTap'; lane: Lane; t: number }
  | { type: 'complete'; t: number }
  | { type: 'fail'; note: Note; t: number };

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
  /** O dedo terminou uma barra e continua na tela: a barra seguinte na mesma pista vale sem tirar o dedo. */
  carryUntil: number;
  /** Último arrasto deste dedo (s). */
  lastFlickT: number;
}

/** Depois de terminar uma barra com o dedo na tela, por quanto tempo a próxima barra vale sem levantar (s). */
const CARRY_S = 0.8;

/** Distância máxima (em pistas) entre o dedo e o caminho do hold. */
const HOLD_TOLERANCE = 1.0;
/** Nota longa em curva: o dedo precisa acompanhar o caminho (até 0,6 pista de distância). */
const CURVE_TOLERANCE = 0.6;
/** Tempo fora do caminho antes de soltar o hold (s). */
const HOLD_OFF_PATH_GRACE = 0.25;
/**
 * Distância máxima (em pistas) entre o dedo e uma nota para o toque valer nela. A pista do dedo vem
 * sempre primeiro; a vizinha só vale quando a pista do dedo não tem nota agora (dois polegares tocando
 * notas lado a lado, dedo um pouco fora do centro da pista).
 */
const CLAIM_MAX = 1.5;
/** Dentro desta distância a nota é "da pista do dedo". */
const OWN_LANE = 0.55;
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
    this.maxGoodS = Math.max(this.windows.tap.good, this.windows.flick.good) / 1000;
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
      this.events.push({ type: 'fail', note, t });
    }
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
   * Nota que um toque (ou arrasto) na posição `laneX` deve acertar no instante t.
   * Regras, nesta ordem:
   *  1. notas da pista do dedo vêm antes das notas das pistas vizinhas;
   *  2. na mesma pista vale a nota mais cedo; só passa para a seguinte se a mais cedo já estiver fora da
   *     janela de ÓTIMO e a seguinte estiver mais perto no tempo (não "rouba" a nota de quem tocou atrasado);
   *  3. entre pistas vizinhas, a mais perto do dedo.
   * `mode`: 'press' aceita toque/hold/fase/swipe (swipe só arma); 'flick' só swipes.
   */
  private findCandidate(laneX: number, t: number, mode: 'press' | 'flick'): number {
    // dedo além da pista da ponta (borda da tela) é da pista da ponta
    laneX = Math.max(0, Math.min(2, laneX));
    const notes = this.chart.notes;
    let own = -1;
    let ownDt = Infinity;
    let near = -1;
    let nearCost = Infinity;
    const myLane = this.laneOf(laneX);
    for (let i = this.scanFrom; i < notes.length; i++) {
      const n = notes[i];
      if (n.t - t > this.maxGoodS) break;
      if (this.states[i].status !== 'pending') continue;
      if (mode === 'flick' && n.kind !== 'swipe') continue;
      const w = this.goodWindowS(n);
      const dt = Math.abs(t - n.t);
      if (dt > w) continue;
      const dl = Math.abs(laneX - n.lane);
      if (dl > CLAIM_MAX) continue;
      if (dl <= OWN_LANE) {
        if (own < 0) {
          own = i;
          ownDt = dt;
        } else if (dt < ownDt && ownDt * 1000 > this.greatMs(notes[own])) {
          own = i;
          ownDt = dt;
        }
        continue;
      }
      // pista vizinha: só com tempo justo (até o PERFEITO), senão um toque solto "rouba" a tecla do outro
      // dedo e cada toque seguinte pega a tecla seguinte adiantada, em cascata
      if (dt * 1000 > (n.kind === 'swipe' ? this.windows.flick.perfect : this.windows.tap.perfect)) continue;
      // longe do centro da vizinha (> 1 pista) só no caso das teclas juntas: a parceira na pista do dedo
      // acabou de ser tocada pelo outro dedo
      if (dl > 1.0 && !this.chordPartnerTaken(n, myLane)) continue;
      const cost = dl + dt / w;
      if (cost < nearCost) {
        nearCost = cost;
        near = i;
      }
    }
    return own >= 0 ? own : near;
  }

  /** Existe uma tecla no mesmo instante de `n`, na pista `lane`, já tocada (teclas juntas)? */
  private chordPartnerTaken(n: Note, lane: number): boolean {
    const notes = this.chart.notes;
    for (let k = Math.max(0, n.index - 3); k < Math.min(notes.length, n.index + 4); k++) {
      const m = notes[k];
      if (m !== n && m.lane === lane && Math.abs(m.t - n.t) < 0.04 && this.states[k].status !== 'pending') return true;
    }
    return false;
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

  pointerDown(id: number, t: number, laneX: number): void {
    if (this.failed) return;
    const p: PointerState = {
      laneX, downX: laneX, downAt: t, hold: -1, armed: -1, used: false,
      lane: this.laneOf(laneX), carryUntil: -1, lastFlickT: -1e9,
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
    const i = this.findCandidate(laneX, t, 'press');
    if (i < 0) {
      // toque sem nota por perto: só acende a pista. Não é erro (um polegar encostando sem querer, ou o
      // outro dedo chegando um pouco antes, não pode encerrar a partida); a nota só erra se passar.
      this.events.push({ type: 'emptyTap', lane: this.laneOf(laneX), t });
      return;
    }
    if (this.chart.notes[i].kind === 'swipe') {
      p.armed = i;
      return;
    }
    this.pressNote(id, p, i, t);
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
    p.carryUntil = -1;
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

  pointerMove(id: number, t: number, laneX: number): void {
    const p = this.pointers.get(id);
    if (!p) return;
    p.laneX = laneX;
    if (this.failed) return;
    const lane = this.laneOf(laneX);
    if (lane === p.lane) return;
    p.lane = lane;
    // o dedo deslizou para outra pista sem levantar (de uma barra para a seguinte, ou de um lado para o
    // outro): a barra/tecla que chega agora na pista nova vale. Não durante um arrasto nem segurando barra.
    if (p.hold >= 0 || p.armed >= 0 || t - p.lastFlickT < 0.2 || Math.abs(laneX - lane) > 0.4) return;
    const i = this.findSlideTarget(lane, t);
    if (i >= 0) this.pressNote(id, p, i, t);
  }

  /**
   * Tecla que um dedo que desliza (ou continua encostado) pega na pista `lane` no instante t: barras com a
   * janela do ÓTIMO, toques e fase só no PERFEITO (deslizar por cima de uma tecla quase no instante dela).
   */
  private findSlideTarget(lane: number, t: number): number {
    const notes = this.chart.notes;
    for (let i = this.scanFrom; i < notes.length; i++) {
      const n = notes[i];
      if (n.t - t > this.maxGoodS) break;
      if (n.lane !== lane || n.kind === 'swipe' || this.states[i].status !== 'pending') continue;
      const lim = (n.kind === 'hold' ? this.windows.tap.great : this.windows.tap.perfect) / 1000;
      if (Math.abs(t - n.t) <= lim) return i;
    }
    return -1;
  }

  pointerUp(id: number, t: number, laneX: number): void {
    const p = this.pointers.get(id);
    if (!p) return;
    // processa o tempo até o instante exato do toque antes de julgar a soltura: o resultado não depende
    // de quando o próximo quadro chega (soltar depois do fim do hold = segurou até o fim)
    this.update(t);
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
        if (Math.abs(deltaMs) <= this.windows.flick.good) {
          const j: Judgment = matchesDir(angle, note.endDir)
            ? (classify(deltaMs, this.windows.flick) ?? 'good')
            : 'great';
          this.finishHold(hi, t, j, deltaMs);
          p.hold = -1;
          p.used = true;
          return;
        }
      }
      // perto do fim da barra, um arrasto para uma tecla de arrastar que chega agora: a barra termina ali
      // (vale como soltar naquele instante) e o arrasto acerta a tecla. Ex.: segurar e já deslizar para baixo.
      const forced = st.status === 'holding' && note.end - t <= Math.max(0.3, (note.end - note.t) * 0.25)
        ? this.findNearestFlick(t, angle, true)
        : -1;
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
      if (Math.abs(t - n.t) <= this.goodWindowS(n)) {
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
          if (alt >= 0 && (!p || Math.abs(Math.max(0, Math.min(2, p.downX)) - notes[alt].lane) <= 1.5)) {
            i = alt;
            strict = false;
          }
        }
      }
    }
    // o dedo pode ter começado numa pista vizinha: vale a nota de arrastar mais próxima, na direção certa,
    // a até 1,5 pista de onde o dedo encostou (um dedo do outro lado da tela não rouba a tecla)
    if (i < 0) {
      i = this.findNearestFlick(t, angle, true);
      if (i >= 0 && p && Math.abs(Math.max(0, Math.min(2, p.downX)) - notes[i].lane) > 1.5) i = -1;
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
      p.carryUntil = -1;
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
      if (dt > this.goodWindowS(n)) continue;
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
      const c = classify(deltaMs, w);
      j = c && c !== 'good' ? c : lenient ? 'good' : 'miss';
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
      p.hold = -1;
      // o dedo continua na tela: a próxima barra na mesma pista vale sem levantar
      p.carryUntil = t + CARRY_S;
      p.lane = this.laneOf(p.laneX);
    }
    this.judge(note, 'tail', j, j === 'miss' ? 0 : deltaMs, t);
    this.events.push({ type: 'holdEnd', note, ok: j !== 'miss', t });
  }

  // ------------------------------------------------------------------ pausa

  /**
   * Continua depois do erro, na mesma partida: pontos, streak e estatísticas continuam somando e a nota
   * que errou volta a ser uma nota para acertar. As notas já julgadas não são julgadas de novo.
   */
  revive(): void {
    if (!this.failed) return;
    this.failed = false;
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
  update(t: number): void {
    if (this.failed) return;
    const notes = this.chart.notes;
    // 1. Notas que passaram da janela sem ação.
    for (let i = this.scanFrom; i < notes.length; i++) {
      const n = notes[i];
      if (n.t > t) break;
      const st = this.states[i];
      if (st.status !== 'pending') continue;
      if (t - n.t > this.goodWindowS(n)) {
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
          this.events.push({ type: 'tick', note, t: st.ticks[st.ticksDone], points: pts });
        }
        st.ticksDone++;
      }
      if (bound) {
        const p = this.pointers.get(st.pointerId);
        if (p) {
          const curve = note.path.some((q) => Math.abs(q.x - note.lane) > 0.01);
          const off = Math.abs(Math.max(-0.4, Math.min(2.4, p.laneX)) - holdXAt(note, Math.min(t, note.end)));
          if (off > (curve ? CURVE_TOLERANCE : HOLD_TOLERANCE)) {
            if (st.offPathSince < 0) st.offPathSince = t;
            else if (t - st.offPathSince > HOLD_OFF_PATH_GRACE) {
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

    // 3. Dedo que terminou uma barra e continua encostado: a barra seguinte na pista dele começa sozinha
    //    quando chega (segurar uma barra e depois a outra, sem levantar o dedo).
    for (const [id, p] of this.pointers) {
      if (p.hold >= 0 || p.carryUntil < t) continue;
      const lane = this.laneOf(p.laneX);
      for (let i = this.scanFrom; i < notes.length; i++) {
        const n = notes[i];
        if (n.t > t) break;
        if (n.kind !== 'hold' || n.lane !== lane || this.states[i].status !== 'pending') continue;
        if ((t - n.t) * 1000 <= this.windows.tap.perfect) this.pressNote(id, p, i, t);
        break;
      }
    }

    // 4. Fim da música.
    if (!this.completed && this.scanFrom >= notes.length && this.activeHolds.length === 0 && t >= this.endTime) {
      this.completed = true;
      this.events.push({ type: 'complete', t });
    }
  }
}
