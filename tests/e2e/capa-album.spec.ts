import { expect, test } from '@playwright/test';
import { join } from 'node:path';

// MP3 com capa verde e nome/artista nos metadados: a música entra com o nome certo, a capa aparece na
// galeria e o cenário do jogo fica verde.
test('capa do álbum vira capa da música e o cenário segue a cor dela', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Pular' }).click();
  await page.getByRole('button', { name: 'Enviar música' }).click();
  await page.locator('#upload-file').setInputFiles(join(process.cwd(), 'tests', 'fixtures', 'media', 'com-capa.mp3'));
  await expect(page.getByText('Pronto para jogar')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('.pick__cover')).toBeVisible();
  await page.getByRole('button', { name: 'Coleção' }).click();
  const row = page.locator('.song-row', { hasText: 'Floresta Teste' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Banda Verde');
  const theme = await page.evaluate(async () => {
    const req = indexedDB.open('pulso');
    const db: IDBDatabase = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    const all: any[] = await new Promise((r) => {
      const q = db.transaction('songs').objectStore('songs').getAll();
      q.onsuccess = () => r(q.result);
    });
    const s = all.find((x) => x.meta.title === 'Floresta Teste');
    return { theme: s.meta.theme, cover: String(s.cover).slice(0, 20) };
  });
  console.log('TEMA', JSON.stringify(theme));
  expect(theme.cover).toMatch(/^data:image/);
  const g = parseInt(theme.theme.glow.slice(3, 5), 16), r = parseInt(theme.theme.glow.slice(1, 3), 16), b = parseInt(theme.theme.glow.slice(5, 7), 16);
  expect(g).toBeGreaterThan(r + 40);
  expect(g).toBeGreaterThan(b + 40);
});
