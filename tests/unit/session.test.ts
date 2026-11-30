import { describe, expect, it } from 'vitest';
import { GameSession, type GameEvent } from '../../src/game/engine/session';
import { buildAutoplay, feedAutoplay } from '../../src/game/engine/autoplay';
import { DIFFICULTY_RULES } from '../../src/game/engine/rules';
import type { RawNote } from '../../src/game/engine/chart';
import { at, makeChart } from './helpers';

function session(notes: RawNote[], difficulty: 'normal' | 'hard' | 'extreme' = 'hard') {
  return new GameSession(makeChart(notes, difficulty), { missPenalty: 'reset' });
}

function judges(events: GameEvent[]) {
  return events.filter((e) => e.type === 'judge').map((e) => (e.type === 'judge' ? `${e.part}:${e.judgment}` : ''));
}

describe('toque', () => {
  it('julga pelo desvio de tempo; toque longe de qualquer tecla é erro', () => {
    const s = session([
      { b: 0, l: 0, k: 'tap' },
      { b: 2, l: 1, k: 'tap' },
      { b: 4, l: 2, k: 'tap' },
    ]);
    s.pointerDown(1, at(0) + 0.01, 0);
    s.pointerUp(1, at(0) + 0.05, 0);
    s.pointerDown(2, at(2) - 0.05, 1); // 50 ms adiantado: PERFEITO (até ±61 ms no Difícil)
    s.pointerDown(3, at(4) - 0.6, 2); // longe demais: toque fora da tecla, quebra a sequência
    const ev = s.drainEvents();
    expect(judges(ev)).toEqual(['note:perfectPlus', 'note:perfect']);
    expect(ev.some((e) => e.type === 'strayTap')).toBe(true);
    expect(s.streak).toBe(0);
    expect(s.strayTaps).toBe(1);
  });

  it('marca erro quando a nota passa sem toque e quebra a sequência', () => {
    const s = session([
      { b: 0, l: 0, k: 'tap' },
      { b: 1, l: 1, k: 'tap' },
    ]);
    s.pointerDown(1, at(0), 0);
    s.update(at(1) + 0.5);
    const ev = s.drainEvents();
    expect(judges(ev)).toEqual(['note:perfectPlus', 'note:miss']);
    expect(ev.find((e) => e.type === 'streak' && e.broken)).toBeTruthy();
    expect(s.streak).toBe(0);
    expect(s.counts.miss).toBe(1);
  });

  it('toque perto da borda pode pegar a nota da pista vizinha', () => {
    const s = session([{ b: 0, l: 1, k: 'tap' }]);
    s.pointerDown(1, at(0), 0.4); // pista 0, mas a 0,6 da pista 1
    expect(judges(s.drainEvents())).toEqual(['note:perfectPlus']);
  });
});

describe('multitoque', () => {
  it('julga duas notas simultâneas com dois dedos', () => {
    const s = session([
      { b: 0, l: 0, k: 'tap' },
      { b: 0, l: 2, k: 'tap' },
    ]);
    s.pointerDown(1, at(0), 0);
    s.pointerDown(2, at(0) + 0.005, 2);
    expect(judges(s.drainEvents())).toEqual(['note:perfectPlus', 'note:perfectPlus']);
  });

  it('um mesmo toque não conta duas vezes', () => {
    const s = session([
      { b: 0, l: 0, k: 'tap' },
      { b: 0.25, l: 0, k: 'tap' },
    ]);
    s.pointerDown(1, at(0), 0);
    s.pointerUp(1, at(0) + 0.03, 0);
    s.update(at(0.25) + 0.5);
    expect(judges(s.drainEvents())).toEqual(['note:perfectPlus', 'note:miss']);
  });
});

describe('swipe', () => {
  it('acerta com a direção certa e erra com a direção oposta', () => {
    const s = session([
      { b: 0, l: 1, k: 'swipe', d: 'up' },
      { b: 2, l: 1, k: 'swipe', d: 'left' },
    ]);
    s.pointerDown(1, at(0) - 0.02, 1);
    s.flick(1, at(0), 95);
    s.pointerUp(1, at(0) + 0.05, 1);
    s.pointerDown(2, at(2), 1);
    s.flick(2, at(2) + 0.01, 0); // para a direita
    expect(judges(s.drainEvents())).toEqual(['note:perfectPlus', 'note:miss']);
  });

  it('tocar sem deslizar não conta: a nota vira erro quando passa', () => {
    const s = session([{ b: 0, l: 1, k: 'swipe', d: 'down' }]);
    s.pointerDown(1, at(0), 1);
    s.pointerUp(1, at(0) + 0.05, 1);
    s.update(at(0) + 1);
    expect(judges(s.drainEvents())).toEqual(['note:miss']);
  });

  it('swipe duplo com dois polegares', () => {
    const s = session([
      { b: 0, l: 0, k: 'swipe', d: 'up' },
      { b: 0, l: 1, k: 'swipe', d: 'up' },
    ]);
    s.pointerDown(1, at(0), 0);
    s.pointerDown(2, at(0), 1);
    s.flick(1, at(0), 90);
    s.flick(2, at(0), 88);
    expect(judges(s.drainEvents())).toEqual(['note:perfectPlus', 'note:perfectPlus']);
  });

  it('teclado: swipe sem pista acha a nota mais próxima', () => {
    const s = session([{ b: 0, l: 2, k: 'swipe', d: 'right' }]);
    s.flick(null, at(0), 0);
    expect(judges(s.drainEvents())).toEqual(['note:perfectPlus']);
  });
});

describe('hold', () => {
  it('segurar até o fim pontua cabeça, batidas intermediárias e fim', () => {
    const s = session([{ b: 0, l: 1, k: 'hold', e: 4 }]);
    s.pointerDown(1, at(0), 1);
    s.update(at(4) + 0.01);
    const ev = s.drainEvents();
    expect(judges(ev)).toEqual(['head:perfectPlus', 'tail:perfectPlus']);
    expect(ev.filter((e) => e.type === 'tick').length).toBe(3);
    expect(s.states[0].status).toBe('done');
  });

  it('soltar cedo não erra: o fim vale BOM e as batidas restantes não pontuam', () => {
    const s = session([{ b: 0, l: 1, k: 'hold', e: 4 }]);
    s.pointerDown(1, at(0), 1);
    s.update(at(1));
    s.pointerUp(1, at(1), 1);
    expect(judges(s.drainEvents())).toEqual(['head:perfectPlus', 'tail:good']);
    expect(s.states[0].status).toBe('done');
  });

  it('soltar um pouco antes do fim ainda conta com a categoria do desvio', () => {
    const s = session([{ b: 0, l: 1, k: 'hold', e: 4 }]);
    s.pointerDown(1, at(0), 1);
    s.update(at(4) - 0.08);
    s.pointerUp(1, at(4) - 0.08, 1);
    expect(judges(s.drainEvents())).toEqual(['head:perfectPlus', 'tail:great']);
  });

  it('hold curvo: precisa acompanhar o caminho entre pistas', () => {
    const notes: RawNote[] = [{ b: 0, l: 0, k: 'hold', e: 4, p: [[1, 0], [3, 2]] }];
    const ok = session(notes);
    ok.pointerDown(1, at(0), 0);
    for (let b = 0; b <= 4; b += 0.1) {
      const t = at(b);
      const x = b <= 1 ? 0 : b >= 3 ? 2 : (b - 1);
      ok.pointerMove(1, t, x);
      ok.update(t);
    }
    ok.update(at(4) + 0.01);
    expect(ok.states[0].status).toBe('done');

    const parado = session(notes);
    parado.pointerDown(1, at(0), 0);
    for (let b = 0; b <= 4; b += 0.1) parado.update(at(b)); // dedo fica na pista 0
    // não levou o dedo para a outra pista: a nota em curva não foi feita (erro no fim da nota)
    expect(parado.states[0].status).toBe('broken');
    expect(parado.states[0].tailJudgment).toBe('miss');
    expect(parado.score).toBeLessThan(ok.score);
  });

  it('hold com seta: termina com swipe na direção certa', () => {
    const s = session([{ b: 0, l: 2, k: 'hold', e: 2, d: 'left' }]);
    s.pointerDown(1, at(0), 2);
    s.update(at(2));
    s.flick(1, at(2) + 0.01, 180);
    expect(judges(s.drainEvents())).toEqual(['head:perfectPlus', 'tail:perfectPlus']);

    const semSwipe = session([{ b: 0, l: 2, k: 'hold', e: 2, d: 'left' }]);
    semSwipe.pointerDown(1, at(0), 2);
    semSwipe.update(at(2));
    semSwipe.pointerUp(1, at(2), 2);
    // só segurou, sem deslizar no fim: a nota não foi feita
    expect(judges(semSwipe.drainEvents())).toEqual(['head:perfectPlus', 'tail:miss']);
  });

  it('cabeça perdida perde o hold inteiro (duas unidades)', () => {
    const s = session([{ b: 0, l: 1, k: 'hold', e: 4 }]);
    s.update(at(1));
    expect(judges(s.drainEvents())).toEqual(['head:miss', 'tail:miss']);
  });
});

describe('pausa e retomada', () => {
  it('hold suspenso continua se o dedo voltar logo após retomar', () => {
    const s = session([{ b: 0, l: 1, k: 'hold', e: 8 }]);
    s.pointerDown(1, at(0), 1);
    s.update(at(2));
    s.suspend(); // pausa: tempo musical congelado em at(2)
    s.resume(at(2));
    s.pointerDown(7, at(2) + 0.1, 1);
    s.update(at(8) + 0.01);
    expect(s.states[0].status).toBe('done');
  });

  it('hold suspenso termina ali se o jogador não voltar (vale como soltar cedo)', () => {
    const s = session([{ b: 0, l: 1, k: 'hold', e: 8 }]);
    s.pointerDown(1, at(0), 1);
    s.update(at(2));
    s.suspend();
    s.resume(at(2));
    s.update(at(3));
    expect(s.states[0].status).toBe('done');
    expect(s.states[0].tailJudgment).toBe('good');
  });
});

describe('fases e fim da música', () => {
  it('nota de fase avança a fase e dá bônus; fim emite "complete" uma vez', () => {
    const s = session([
      { b: 0, l: 1, k: 'tap' },
      { b: 4, l: 1, k: 'stage' },
      { b: 8, l: 0, k: 'tap' },
      { b: 12, l: 2, k: 'stage' },
    ]);
    s.pointerDown(1, at(0), 1);
    s.pointerDown(2, at(4), 1);
    let ev = s.drainEvents();
    const st = ev.find((e) => e.type === 'stage');
    expect(st && st.type === 'stage' && st.index).toBe(1);
    expect(s.stage).toBe(1);
    s.update(at(12) + 1); // erra o resto
    ev = s.drainEvents();
    expect(ev.filter((e) => e.type === 'stage').length).toBe(1);
    expect(s.stage).toBe(2);
    expect(ev.filter((e) => e.type === 'complete').length).toBe(1);
    s.update(at(12) + 2);
    expect(s.drainEvents().filter((e) => e.type === 'complete').length).toBe(0);
    expect(s.stats().completed).toBe(true);
  });
});

describe('partida automática (determinismo)', () => {
  const notes: RawNote[] = [];
  for (let b = 0; b < 160; b += 1) {
    const l = (b % 3) as 0 | 1 | 2;
    if (b % 16 === 15) notes.push({ b, l, k: 'stage' });
    else if (b % 8 === 3) notes.push({ b, l, k: 'swipe', d: (['up', 'down', 'left', 'right', 'upLeft', 'downRight'] as const)[b % 6] });
    else if (b % 20 === 6) {
      notes.push({ b, l: 0, k: 'hold', e: b + 3, p: [[b + 1, 0], [b + 2, 2]], d: 'up' });
      b += 3;
    } else notes.push({ b, l, k: 'tap' });
  }

  for (const diff of ['normal', 'hard', 'extreme'] as const) {
    it(`partida perfeita dá exatamente ${DIFFICULTY_RULES[diff].displayMax} no ${diff}`, () => {
      const chart = makeChart(notes, diff);
      const s = new GameSession(chart);
      const inputs = buildAutoplay(chart);
      feedAutoplay(s, inputs, 0, chart.notes[chart.notes.length - 1].t + 5);
      const st = s.stats();
      expect(st.completed).toBe(true);
      expect(st.counts.miss).toBe(0);
      expect(st.counts.perfectPlus).toBe(s.totalUnits);
      expect(st.score).toBe(DIFFICULTY_RULES[diff].displayMax);
      expect(st.accuracy).toBeCloseTo(1);
    });
  }

  it('mesma entrada produz o mesmo resultado; desvio de 50 ms reduz a pontuação', () => {
    const chart = makeChart(notes, 'extreme');
    const run = (offsetMs: number) => {
      const s = new GameSession(chart);
      feedAutoplay(s, buildAutoplay(chart, { offsetMs }), 0, 200);
      return s.stats();
    };
    expect(run(50)).toEqual(run(50));
    const late = run(50);
    expect(late.score).toBeLessThan(100_000);
    expect(late.meanOffsetMs).toBeGreaterThan(0);
    expect(late.late).toBeGreaterThan(0);
  });

  it('pular notas gera erros e reduz a pontuação', () => {
    const chart = makeChart(notes, 'hard');
    const s = new GameSession(chart);
    feedAutoplay(s, buildAutoplay(chart, { skip: new Set([5, 6, 7]) }), 0, 200);
    expect(s.stats().counts.miss).toBeGreaterThanOrEqual(3);
    expect(s.score).toBeLessThan(DIFFICULTY_RULES.hard.displayMax);
  });
});

describe('falha (como no original: um erro encerra a partida)', () => {
  const notes: RawNote[] = [
    { b: 0, l: 0, k: 'tap' },
    { b: 2, l: 1, k: 'tap' },
    { b: 4, l: 2, k: 'tap' },
  ];
  it('deixar a nota passar encerra a partida', () => {
    const s = new GameSession(makeChart(notes), { failOnMiss: true });
    s.pointerDown(1, 1.0, 0);
    s.pointerUp(1, 1.05, 0);
    s.update(3);
    expect(s.failed).toBe(true);
    expect(s.ended).toBe(true);
    expect(s.drainEvents().some((e) => e.type === 'fail')).toBe(true);
    // depois da falha nada mais é julgado
    s.pointerDown(2, 3.0, 2);
    expect(s.stats().counts.perfectPlus).toBe(1);
  });
  it('tocar a pista errada (sem tecla nela) é erro e encerra a partida', () => {
    const s = new GameSession(makeChart(notes), { failOnMiss: true });
    s.pointerDown(1, 1.0, 2); // a nota está na pista 0
    expect(s.failed).toBe(true);
    const f = s.drainEvents().find((e) => e.type === 'fail');
    expect(f && f.type === 'fail' && f.reason).toBe('stray');
  });
  it('toque solto sem nota por perto é erro', () => {
    const s = new GameSession(makeChart(notes), { failOnMiss: true });
    s.pointerDown(1, 1.5, 2);
    expect(s.failed).toBe(true);
  });
  it('tocar cedo demais gasta a tecla como erro (não fica esperando por ela)', () => {
    const s = new GameSession(makeChart(notes), { failOnMiss: true });
    s.pointerDown(1, 1.0, 0);
    s.pointerUp(1, 1.04, 0);
    s.pointerDown(2, 2.0 - 0.29, 1); // 290 ms antes (adiantado vale BOM até 262 ms no Difícil)
    expect(s.failed).toBe(true);
    expect(s.states[1].status).toBe('missed');
    const f = s.drainEvents().find((e) => e.type === 'fail');
    expect(f && f.type === 'fail' && f.reason).toBe('early');
  });
  it('tocar depois que a tecla passou da janela não acerta: ela já errou', () => {
    const s = new GameSession(makeChart(notes), { failOnMiss: true });
    s.pointerDown(1, 1.0 + 0.2, 0); // 200 ms atrasado (BOM até 187 ms no Difícil)
    expect(s.states[0].status).toBe('missed');
    expect(s.failed).toBe(true);
  });
  it('sem falha (tutorial), a música segue', () => {
    const s = new GameSession(makeChart(notes));
    s.update(10);
    expect(s.failed).toBe(false);
    expect(s.completed).toBe(true);
  });
});

describe('margem para soltar a nota longa', () => {
  const notes: RawNote[] = [{ b: 0, l: 0, k: 'hold', e: 4 }]; // 2 s a 120 BPM, começa em 1 s
  it('soltar um pouco antes do fim não erra, só não é completa', () => {
    const s = new GameSession(makeChart(notes), { failOnMiss: true });
    s.pointerDown(1, 1.0, 0);
    s.update(2.5);
    s.pointerUp(1, 2.5, 0); // faltavam 0,5 s (segurou 75%)
    expect(s.failed).toBe(false);
    const ev = s.drainEvents();
    const tail = ev.find((e) => e.type === 'judge' && e.part === 'tail');
    // nota do fim proporcional ao quanto segurou: 75% = ÓTIMO; sem o bônus de longa completa
    expect(tail && tail.type === 'judge' && tail.judgment).toBe('great');
    const end = ev.find((e) => e.type === 'holdEnd');
    expect(end && end.type === 'holdEnd' && end.full).toBe(false);
  });
  it('segurar só um pouco já vale (sem a pontuação completa)', () => {
    const s = new GameSession(makeChart(notes), { failOnMiss: true });
    s.pointerDown(1, 1.0, 0);
    s.pointerUp(1, 1.3, 0);
    expect(s.failed).toBe(false);
    const full = new GameSession(makeChart(notes));
    full.pointerDown(1, 1.0, 0);
    full.update(3.1);
    expect(s.score).toBeLessThan(full.score);
  });
});

describe('dois polegares', () => {
  it('todos os charts publicados e gerados são tocáveis com os dois dedões', async () => {
    const { readFileSync } = await import('node:fs');
    const { parseChart } = await import('../../src/game/engine/chart');
    const { planThumbs } = await import('../../src/game/engine/thumbs');
    const { analyze } = await import('../../src/analysis/analyzer');
    const { generateChart } = await import('../../src/analysis/generate');
    const { makeTestTrack } = await import('../../src/analysis/testbench');
    for (const s of ['primeiro-pulso', 'neon-carioca', 'mare-alta', 'brasa']) {
      for (const d of ['normal', 'hard', 'extreme']) {
        const c = parseChart(JSON.parse(readFileSync(`public/songs/${s}/${d}.json`, 'utf-8')));
        expect(planThumbs(c).impossible, `${s}/${d}`).toEqual([]);
      }
    }
    for (const id of ['bateria', 'rapidos', 'melodia']) {
      const tr = makeTestTrack(id);
      const a = analyze(tr.pcm, tr.sampleRate);
      for (const d of ['normal', 'hard', 'extreme'] as const) {
        const c = parseChart(generateChart(a, d, id));
        expect(planThumbs(c).impossible, `${id}/${d}`).toEqual([]);
        // nunca 3 notas ao mesmo tempo
        for (let i = 2; i < c.notes.length; i++) expect(c.notes[i].t - c.notes[i - 2].t > 0.03 || c.notes[i].kind === 'stage').toBe(true);
      }
    }
  }, 60_000);
});

describe('nota longa acumulativa', async () => {
  const { GameSession } = await import('../../src/game/engine/session');
  const { makeChart, at } = await import('./helpers');
  const longas = Array.from({ length: 10 }, (_, i) => ({ b: i * 6, l: (i % 3) as 0 | 1 | 2, k: 'hold' as const, e: i * 6 + 4 }));
  it('segurar até o fim vale mais que soltar na metade; 5 completas seguidas comemoram', () => {
    const cheio = new GameSession(makeChart(longas, 'extreme'));
    const meio = new GameSession(makeChart(longas, 'extreme'));
    const combos: number[] = [];
    longas.forEach((n, i) => {
      cheio.pointerDown(i + 1, at(n.b), n.l);
      cheio.update(at(n.e) + 0.01);
      cheio.pointerUp(i + 1, at(n.e) + 0.02, n.l);
      for (const e of cheio.drainEvents()) if (e.type === 'holdCombo') combos.push(e.count);
      meio.pointerDown(i + 1, at(n.b), n.l);
      meio.update(at(n.b + 2));
      meio.pointerUp(i + 1, at(n.b + 2), n.l);
    });
    cheio.update(at(70));
    meio.update(at(70));
    expect(cheio.score).toBeGreaterThan(meio.score * 1.3);
    expect(combos).toEqual([5, 10]);
    expect(cheio.score).toBe(cheio.rules.displayMax); // partida perfeita continua sendo o máximo exato
  });
});
