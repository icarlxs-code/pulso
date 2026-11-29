import { expect, test } from '@playwright/test';

// Teste de imagem da calibração: um "jogador" toca 35 ms depois de cada brilho; a medição tem que dar
// ~35 ms, aparecer separada do teste de som e ser salva para a saída de áudio atual.
test('calibração de imagem mede o atraso do toque e salva separado do som', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Pular' }).click();
  await page.getByRole('button', { name: 'Calibrar' }).click();
  await page.getByRole('button', { name: 'Teste de imagem' }).click();

  const taps = await page.evaluate(async () => {
    const w = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const pad = document.querySelector('.calib__pad') as HTMLElement;
    let was = false;
    let n = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 16000) {
      const on = pad.classList.contains('is-flash');
      if (on && !was) {
        await w(35);
        pad.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1 }));
        n++;
      }
      was = on;
      await w(2);
      if (performance.now() - t0 > 2000 && /Escolha/.test(pad.textContent ?? '')) break;
    }
    return n;
  });
  expect(taps).toBeGreaterThan(15);
  const row = page.locator('.calib__row').nth(1);
  const text = (await row.innerText()).replace(/\s+/g, ' ');
  console.log('CALIBRACAO', text);
  const ms = Number(/([+-]?\d+) ms/.exec(text)?.[1]);
  expect(ms).toBeGreaterThanOrEqual(30);
  expect(ms).toBeLessThanOrEqual(60);
  // o teste de som não foi feito: continua vazio
  await expect(page.locator('.calib__row').nth(0)).toContainText('—');
  await page.getByRole('button', { name: 'Aplicar' }).click();
  await expect(page.getByText('Calibração salva para esta saída de áudio')).toBeVisible();
});
