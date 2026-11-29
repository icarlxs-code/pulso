import { expect, test } from '@playwright/test';

// Pausa e retomada no relógio real do áudio: a música volta exatamente do ponto onde parou (mesmo com
// calibração ligada) e o tempo musical nunca anda para trás no início ou na retomada.
test('pausar e retomar não desloca a música nem faz o relógio voltar', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Pular' }).click();
  await page.getByRole('button', { name: 'Coleção' }).click();
  await page.getByRole('button', { name: /Primeiro Pulso/ }).click();
  await page.getByRole('button', { name: 'Jogar' }).click();
  await expect(page.getByText('TOQUE OS DOIS BLOCOS')).toBeVisible({ timeout: 30_000 });

  const r = await page.evaluate(async () => {
    const w = (ms: number) => new Promise((res) => setTimeout(res, ms));
    const ctrl: any = (window as any).__pulso.ctrl;
    ctrl.audio.userOffsetMs = 80; // calibração ligada (antes, cada pausa recuava a música nesse valor)
    await ctrl.start();
    // amostra o tempo musical logo no início: não pode voltar
    const startSamples: number[] = [];
    for (let i = 0; i < 60; i++) {
      startSamples.push(ctrl.audio.songTime());
      await w(5);
    }
    await w(2500);
    ctrl.pause();
    const pausedAt = ctrl.audio.audioPosition();
    ctrl.resume();
    // espera a contagem 3-2-1 terminar
    while (ctrl.currentPhase !== 'playing') await w(10);
    const resumeSamples: number[] = [];
    const audioPos: number[] = [];
    for (let i = 0; i < 60; i++) {
      resumeSamples.push(ctrl.audio.songTime());
      audioPos.push(ctrl.audio.audioPosition());
      await w(5);
    }
    const backwards = (xs: number[]) => xs.some((x, i) => i > 0 && x < xs[i - 1] - 1e-4);
    return {
      pausedAt,
      firstAfter: audioPos[0],
      startBack: backwards(startSamples),
      resumeBack: backwards(resumeSamples),
    };
  });
  console.log('SINCRONIA', JSON.stringify(r));
  expect(r.startBack).toBe(false);
  expect(r.resumeBack).toBe(false);
  // volta do mesmo ponto: diferença menor que 15 ms (antes recuava 80 ms = a calibração)
  expect(Math.abs(r.firstAfter - r.pausedAt)).toBeLessThan(0.015);
});
