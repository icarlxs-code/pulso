import { expect, test } from '@playwright/test';

// Jogador sintético: dispara PointerEvents reais no canvas, nos instantes das notas (relógio de áudio).
// Exercita o caminho completo: InputController -> projeção inversa da tela -> sessão -> julgamento.
test('toques, holds e swipes por eventos de ponteiro reais são julgados corretamente', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Pular' }).click();
  await page.getByRole('button', { name: 'Coleção' }).click();
  await page.getByRole('button', { name: /Primeiro Pulso/ }).click();
  await page.getByRole('button', { name: 'Jogar' }).click();
  await expect(page.getByText('TOQUE OS DOIS BLOCOS')).toBeVisible({ timeout: 30_000 });
  // tocar para começar (toque real no canvas)
  await page.locator('canvas[role=img]').click({ position: { x: 60, y: 600 } });
  await expect(page.getByRole('button', { name: 'Pausar' })).toBeVisible();

  const result = await page.evaluate(async () => {
    type Api = {
      chart: { notes: any[]; duration: number };
      songTime(): number;
      laneClientX(x: number): number;
      padClientY(): number;
      laneWidth(): number;
      stats(): any;
      phase(): string;
    };
    const api: Api = (window as any).__pulso.ctrl.testApi();
    const canvas = document.querySelector('canvas[role=img]')!;
    const y = api.padClientY();
    const fire = (type: string, id: number, x: number, yy: number) =>
      canvas.dispatchEvent(
        new PointerEvent(type, { pointerId: id, clientX: x, clientY: yy, bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: id === 1 }),
      );
    const dirVec: Record<string, [number, number]> = {
      up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0],
      upLeft: [-0.7, -0.7], upRight: [0.7, -0.7], downLeft: [-0.7, 0.7], downRight: [0.7, 0.7],
    };
    const holdX = (n: any, t: number) => {
      const p = n.path;
      if (t <= p[0].t) return p[0].x;
      for (let i = 1; i < p.length; i++) if (t <= p[i].t) return p[i - 1].x + ((p[i].x - p[i - 1].x) * (t - p[i - 1].t)) / (p[i].t - p[i - 1].t || 1);
      return p[p.length - 1].x;
    };
    // agenda cada ação como um "passo" com o instante musical em que deve acontecer
    const steps: { t: number; run: () => void }[] = [];
    let pid = 10;
    const flick = (id: number, x: number, yy: number, dir: string, t: number) => {
      const [dx, dy] = dirVec[dir];
      const d = api.laneWidth() * 0.5;
      for (let k = 1; k <= 4; k++) steps.push({ t: t + k * 0.008, run: () => fire('pointermove', id, x + (dx * d * k) / 4, yy + (dy * d * k) / 4) });
      return [x + dx * d, yy + dy * d] as const;
    };
    for (const n of api.chart.notes) {
      const id = ++pid;
      const x = api.laneClientX(n.lane);
      if (n.kind === 'tap' || n.kind === 'stage') {
        steps.push({ t: n.t, run: () => fire('pointerdown', id, x, y) });
        steps.push({ t: n.t + 0.05, run: () => fire('pointerup', id, x, y) });
      } else if (n.kind === 'swipe') {
        steps.push({ t: n.t - 0.012, run: () => fire('pointerdown', id, x, y) });
        const [ex, ey] = flick(id, x, y, n.dir, n.t - 0.012);
        steps.push({ t: n.t + 0.06, run: () => fire('pointerup', id, ex, ey) });
      } else {
        steps.push({ t: n.t, run: () => fire('pointerdown', id, x, y) });
        for (let tt = n.t + 0.05; tt < n.end; tt += 0.05) {
          const xx = api.laneClientX(holdX(n, tt));
          steps.push({ t: tt, run: () => fire('pointermove', id, xx, y) });
        }
        const ex = api.laneClientX(holdX(n, n.end));
        if (n.endDir) {
          const [fx, fy] = flick(id, ex, y, n.endDir, n.end - 0.01);
          steps.push({ t: n.end + 0.05, run: () => fire('pointerup', id, fx, fy) });
        } else {
          steps.push({ t: n.end + 0.02, run: () => fire('pointerup', id, ex, y) });
        }
      }
    }
    steps.sort((a, b) => a.t - b.t);
    // laço de alta frequência (MessageChannel) para disparar cada passo no instante certo
    await new Promise<void>((resolve) => {
      let i = 0;
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        const now = api.songTime();
        while (i < steps.length && steps[i].t <= now) steps[i++].run();
        if (i >= steps.length) return resolve();
        ch.port2.postMessage(0);
      };
      ch.port2.postMessage(0);
    });
    // espera a sessão fechar
    const t0 = performance.now();
    while (!['finishing', 'finished'].includes(api.phase()) && performance.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 100));
    return api.stats();
  });

  console.log('ENTRADA REAL', JSON.stringify({ counts: result.counts, accuracy: result.accuracy, meanOffsetMs: result.meanOffsetMs, maxStreak: result.maxStreak, score: result.score }));
  expect(result.completed).toBe(true);
  // tolera o atraso de agendamento do navegador (alguns ms), mas não erros
  expect(result.counts.miss).toBe(0);
  expect(result.accuracy).toBeGreaterThan(0.9);
  expect(Math.abs(result.meanOffsetMs)).toBeLessThan(25);
  await expect(page.locator('.score-pill')).toBeVisible({ timeout: 20_000 });
});
