// Comportamentos indevidos não podem gerar acerto (diretiva: tocar sem parar nas três pistas, toques aleatórios,
// cedo, tarde, a mesma tecla duas vezes, arrastos soltos). Charts gerados pelo gerador do jogo e charts à mão.
import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/analysis/analyzer';
import { generateChart } from '../../src/analysis/generate';
import { makeTestTrack } from '../../src/analysis/testbench';
import { parseChart } from '../../src/game/engine/chart';
import { GameSession } from '../../src/game/engine/session';
import { at, makeChart } from './helpers';

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

const tr = makeTestTrack('bateria');
const analysis = analyze(tr.pcm, tr.sampleRate);

describe('tocar sem parar nas três pistas não joga a música', () => {
  for (const d of ['normal', 'hard', 'extreme'] as const) {
    it(`${d}: o primeiro toque fora de tecla encerra a partida; quase nenhuma tecla é "comida"`, () => {
      const chart = parseChart(generateChart(analysis, d, 'spam'));
      const s = new GameSession(chart, { failOnMiss: true });
      let id = 1;
      // 12 toques por segundo em cada pista, defasados, do começo ao fim
      for (let t = 0.2; t < chart.notes[chart.notes.length - 1].t && !s.failed; t += 1 / 36) {
        const lane = id % 3;
        s.pointerDown(id, t, lane);
        s.pointerUp(id, t + 0.02, lane);
        id++;
        s.update(t);
      }
      expect(s.failed).toBe(true);
      const hits = s.states.filter((x) => x.status === 'hit' || x.status === 'holding' || x.status === 'done').length;
      expect(hits).toBeLessThanOrEqual(2);
    });
  }

  it('sem o erro que encerra (tutorial), quem toca sem parar quebra a sequência o tempo todo e fica no ×1', () => {
    const chart = parseChart(generateChart(analysis, 'extreme', 'spam'));
    const s = new GameSession(chart, { missPenalty: 'reset' });
    let id = 1;
    let maxStreak = 0;
    for (let t = 0.2; t < 20; t += 1 / 36) {
      s.pointerDown(id, t, id % 3);
      s.pointerUp(id, t + 0.02, id % 3);
      id++;
      s.update(t);
      maxStreak = Math.max(maxStreak, s.streak);
    }
    expect(s.strayTaps).toBeGreaterThan(200);
    expect(maxStreak).toBeLessThan(10); // nunca chega ao ×2
  });
});

describe('toques aleatórios', () => {
  it('toques ao acaso em charts reais: nenhum acerto sai de um toque longe da tecla', () => {
    const r = rng(7);
    for (const d of ['hard', 'extreme'] as const) {
      const chart = parseChart(generateChart(analysis, d, 'aleatorio'));
      const s = new GameSession(chart, {});
      let id = 1;
      const hitsFar: string[] = [];
      for (let k = 0; k < 400; k++) {
        const t = 0.5 + r() * 25;
        const lane = Math.floor(r() * 3);
        const before = s.states.map((x) => x.status);
        s.pointerDown(id, t, lane);
        s.pointerUp(id, t + 0.03, lane);
        id++;
        s.states.forEach((x, i) => {
          if (before[i] === 'pending' && (x.status === 'hit' || x.status === 'holding')) {
            const n = chart.notes[i];
            // janela do Extremo: BOM até 170 ms atrasado e 1,4× isso adiantado (tecla ainda em cima do bloco)
            if (n.lane !== lane || n.t - t > 0.17 * 1.4 + 0.005 || t - n.t > 0.175) hitsFar.push(`${n.kind}@${n.t.toFixed(2)}/p${n.lane} por toque ${t.toFixed(2)}/p${lane}`);
          }
        });
      }
      expect(hitsFar).toEqual([]);
    }
  });
});

describe('janela de tempo', () => {
  const notes = [{ b: 0, l: 1, k: 'tap' as const }];
  it('cedo demais (antes do BOM): a tecla é gasta como erro, não fica esperando', () => {
    const s = new GameSession(makeChart(notes, 'extreme'), {});
    s.pointerDown(1, at(0) - 0.27, 1);
    expect(s.states[0].judgment).toBe('miss');
  });
  it('dentro do BOM vale; um pouco antes do PERFEITO+ é PERFEITO', () => {
    const a = new GameSession(makeChart(notes, 'extreme'), {});
    a.pointerDown(1, at(0) - 0.12, 1);
    expect(a.states[0].judgment).toBe('good');
    const b = new GameSession(makeChart(notes, 'extreme'), {});
    b.pointerDown(1, at(0) - 0.045, 1);
    expect(b.states[0].judgment).toBe('perfect');
    const c = new GameSession(makeChart(notes, 'extreme'), {});
    c.pointerDown(1, at(0) + 0.029, 1);
    expect(c.states[0].judgment).toBe('perfectPlus');
  });
  it('depois do BOM a tecla já errou; o toque atrasado não a recupera', () => {
    const s = new GameSession(makeChart(notes, 'extreme'), {});
    s.pointerDown(1, at(0) + 0.18, 1);
    expect(s.states[0].judgment).toBe('miss');
    expect(s.counts.perfectPlus + s.counts.perfect + s.counts.great + s.counts.good).toBe(0);
  });
});

describe('uma tecla, um acerto', () => {
  it('tocar a mesma tecla duas vezes: o segundo toque é erro (a tecla não é consumida de novo)', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 1, k: 'tap' }, { b: 4, l: 1, k: 'tap' }], 'extreme'), {});
    s.pointerDown(1, at(0), 1);
    s.pointerUp(1, at(0) + 0.03, 1);
    s.pointerDown(2, at(0) + 0.06, 1);
    expect(s.counts.perfectPlus).toBe(1);
    expect(s.strayTaps).toBe(1);
    expect(s.states[1].status).toBe('pending');
  });
  it('dois dedos na mesma tecla ao mesmo tempo: um acerta, o outro é erro', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 1, k: 'tap' }], 'extreme'), {});
    s.pointerDown(1, at(0), 1);
    s.pointerDown(2, at(0) + 0.005, 1.1);
    expect(s.counts.perfectPlus).toBe(1);
    expect(s.strayTaps).toBe(1);
  });
  it('deslizar o dedo por cima das teclas não acerta nada', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 0, k: 'tap' }, { b: 0.5, l: 1, k: 'tap' }, { b: 1, l: 2, k: 'hold', e: 3 }], 'extreme'), {});
    s.pointerDown(1, at(0), 0);
    for (let k = 0; k <= 40; k++) {
      const t = at(0) + k * 0.025;
      s.pointerMove(1, t, Math.min(2, k * 0.06));
      s.update(t);
    }
    expect(s.states[0].status).toBe('hit');
    expect(s.states[1].judgment).toBe('miss');
    expect(s.states[2].judgment).toBe('miss');
  });
  it('arrastos soltos (sem tecla de arrastar na pista do dedo) não acertam toques nem notas longas', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 1, k: 'tap' }, { b: 1, l: 2, k: 'hold', e: 3 }], 'extreme'), {});
    s.flick(null, at(0), 90, 1);
    s.flick(null, at(1), 0, 2);
    s.update(at(1) + 0.3);
    expect(s.states[0].judgment).toBe('miss');
    expect(s.states[1].judgment).toBe('miss');
  });
});

describe('tecla um pouco acima do bloco (vídeo do jogador, 01/12)', () => {
  it('toque adiantado até 1,4× o BOM vale BOM (não é cedo demais); atrasado continua no BOM normal', async () => {
    const { GameSession } = await import('../../src/game/engine/session');
    const notes = [{ b: 0, l: 1, k: 'tap' as const }];
    const a = new GameSession(makeChart(notes, 'extreme'), { failOnMiss: true });
    a.pointerDown(1, at(0) - 0.225, 1); // tecla ainda em cima do bloco
    expect(a.states[0].judgment).toBe('good');
    expect(a.failed).toBe(false);
    const b = new GameSession(makeChart(notes, 'extreme'), { failOnMiss: true });
    b.pointerDown(1, at(0) + 0.2, 1);
    expect(b.states[0].judgment).toBe('miss');
  });
});
