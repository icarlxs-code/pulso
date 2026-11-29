import { expect, test } from '@playwright/test';
import { join } from 'node:path';

// Envio de música pelo próprio jogo: decodifica, analisa no Web Worker, salva no aparelho e joga.
test('enviar uma música, ver as notas sendo criadas e jogar', async ({ page }) => {
  const erros: string[] = [];
  page.on('pageerror', (e) => erros.push(e.message));
  await page.goto('/?autoplay=1');
  await page.getByRole('button', { name: 'Pular' }).click();
  await page.getByRole('button', { name: 'Enviar música' }).click();
  await page.locator('#upload-file').setInputFiles(join(process.cwd(), 'public', 'songs', 'brasa', 'audio.mp3'));
  await expect(page.getByText('Pronto para jogar')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(/1[34]\d(\.\d)? BPM|70\.\d BPM/)).toBeVisible();
  await page.getByRole('button', { name: 'Jogar' }).click();
  await expect(page.getByRole('radio', { name: 'Extremo', exact: true })).toBeVisible();
  // persiste: aparece na coleção depois de recarregar
  await page.reload();
  await page.getByRole('button', { name: 'Coleção' }).click();
  await expect(page.locator('.song-row')).toHaveCount(5);
  await page.locator('.song-row').first().click();
  await page.getByRole('button', { name: 'Jogar' }).click();
  await expect(page.getByRole('button', { name: 'Pausar' })).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(6000);
  const stats = await page.evaluate(() => (window as any).__pulso.ctrl.testApi().stats());
  expect(stats.judgedUnits).toBeGreaterThan(3);
  expect(stats.counts.miss).toBe(0);
  expect(erros).toEqual([]);
});
