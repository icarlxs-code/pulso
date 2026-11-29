// Relógio de desenho. O tempo musical vem SEMPRE do áudio (AudioEngine.songTime); este módulo só
// suaviza os degraus do relógio de áudio (que avança em blocos de ~3 a 10 ms) para o movimento das
// notas ficar liso. Regras:
//  - o julgamento nunca usa este relógio (usa o carimbo do toque convertido para o tempo do áudio);
//  - a correção é por tempo decorrido, não por quadro: 30, 60, 90 ou 120 fps convergem igual;
//  - se o erro passar de `snapS` (travada, aba em segundo plano, retomada), salta direto para o áudio:
//    nenhuma queda de FPS deixa atraso acumulado.

export interface RenderClockOptions {
  /** Constante de tempo da correção (s). Menor = segue o áudio mais de perto. */
  tauS: number;
  /** Erro máximo tolerado antes de saltar para o áudio (s). */
  snapS: number;
}

export const DEFAULT_CLOCK: RenderClockOptions = { tauS: 0.12, snapS: 0.035 };

export class RenderClock {
  private t = 0;
  private perf = 0;
  private ok = false;
  /** Último erro (s) entre o relógio de desenho e o áudio, para diagnóstico. */
  lastError = 0;

  constructor(private opts: RenderClockOptions = DEFAULT_CLOCK) {}

  reset(): void {
    this.ok = false;
  }

  /**
   * @param audioT tempo musical lido do áudio agora (s)
   * @param perfMs instante do quadro em ms (performance.now)
   */
  tick(audioT: number, perfMs: number): number {
    if (!this.ok) {
      this.ok = true;
      this.t = audioT;
      this.perf = perfMs;
      this.lastError = 0;
      return audioT;
    }
    const dt = Math.max(0, (perfMs - this.perf) / 1000);
    this.perf = perfMs;
    const pred = this.t + dt;
    const err = audioT - pred;
    this.lastError = err;
    if (Math.abs(err) > this.opts.snapS || dt > 0.25) {
      this.t = audioT;
      return audioT;
    }
    const k = 1 - Math.exp(-dt / this.opts.tauS);
    this.t = pred + err * k;
    return this.t;
  }
}
