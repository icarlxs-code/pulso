import { expect, test } from '@playwright/test';

// Celular lento simulado: cada quadro trava 30 ms. O controle de desempenho tem que baixar a qualidade
// sozinho (desligar efeitos e reduzir a resolução) e salvar o nível para a próxima partida.
test('controle de desempenho baixa a qualidade quando os quadros travam', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Pular' }).click();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: /^Jogar$/ }).click();
  await expect(page.getByText('TOQUE OS DOIS BLOCOS')).toBeVisible({ timeout: 60_000 });
  const before = await page.evaluate(() => (document.querySelector('canvas[role=img]') as HTMLCanvasElement).width);
  await page.evaluate(async () => {
    const c: any = (window as any).__pulso.ctrl;
    c.setup.autoplay = true;
    await c.start();
    const hog = () => {
      const t = performance.now();
      while (performance.now() - t < 30) { /* trava o quadro */ }
      requestAnimationFrame(hog);
    };
    requestAnimationFrame(hog);
  });
  await page.waitForFunction(() => (window as any).__pulso.ctrl.quality >= 2, null, { timeout: 30_000 });
  const after = await page.evaluate(() => ({
    q: (window as any).__pulso.ctrl.quality,
    w: (document.querySelector('canvas[role=img]') as HTMLCanvasElement).width,
    src: document.querySelector('canvas.is-source') !== null,
  }));
  console.log('DESEMPENHO', before, JSON.stringify(after));
  expect(after.q).toBeGreaterThanOrEqual(2);
  expect(after.src).toBe(false); // efeitos de luz desligados
  expect(after.w).toBeLessThan(before); // resolução menor
});
