import { expect, test } from '@playwright/test';

// Fluxo crítico de ponta a ponta. A partida usa o jogador automático (só existe em desenvolvimento),
// que passa pelo mesmo caminho de entrada da sessão que um toque humano.
test('primeiro acesso, partida completa, resultado e persistência', async ({ page }) => {
  const erros: string[] = [];
  page.on('pageerror', (e) => erros.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') erros.push(m.text());
  });

  // 1. abrir o app
  await page.goto('/?autoplay=1');
  // 2. onboarding: avança as explicações e informa o nome
  await expect(page.getByText('Toque no tempo')).toBeVisible();
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Nome do jogador').fill('Testadora');
  await page.getByRole('button', { name: 'Ir para o início' }).click();
  await expect(page.getByText('Testadora')).toBeVisible();

  // 3. abrir catálogo
  await page.getByRole('button', { name: 'Coleção' }).click();
  await expect(page.getByRole('heading', { name: 'Coleção' })).toBeVisible();
  await expect(page.locator('.song-row')).toHaveCount(4);
  // busca
  await page.getByPlaceholder('Buscar por título, artista ou gênero').fill('synthwave');
  await expect(page.locator('.song-row')).toHaveCount(1);
  await page.getByPlaceholder('Buscar por título, artista ou gênero').fill('');

  // 4. selecionar música (faixa de aprendizado, Normal)
  await page.getByRole('button', { name: /Primeiro Pulso/ }).click();
  await expect(page.getByRole('radio', { name: 'Normal', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radio', { name: /Difícil, bloqueada/ })).toBeVisible();

  // 5. iniciar partida
  await page.getByRole('button', { name: 'Jogar' }).click();
  await expect(page.getByRole('button', { name: 'Pausar' })).toBeVisible({ timeout: 30_000 });

  // 7. pausar e retomar
  await page.waitForTimeout(4000);
  await page.getByRole('button', { name: 'Pausar' }).click();
  await expect(page.getByRole('dialog', { name: 'Pausa' })).toBeVisible();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByRole('button', { name: 'Pausar' })).toBeVisible({ timeout: 10_000 });

  // 6 e 8. jogar a faixa até o fim
  // 9. conferir resultado (números reais do motor: partida automática perfeita = máximo do Normal)
  await expect(page.locator('.score-pill')).toContainText('50.000', { timeout: 120_000 });
  await expect(page.getByText('Partida automática de teste')).toBeVisible();
  await expect(page.locator('.stats-row')).toContainText('Erros');
  const misses = await page.locator('.stats-row div').nth(4).locator('strong').textContent();
  expect(misses).toBe('0');

  // 10. sair e confirmar persistência após recarregar
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByText(/Recorde\s*50\.000/)).toBeVisible();
  await page.reload();
  await expect(page.getByText('Testadora')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Coleção' }).click();
  await page.getByRole('button', { name: /Primeiro Pulso/ }).click();
  await expect(page.getByText(/Recorde\s*50\.000/)).toBeVisible();
  // a progressão liberou o Difícil
  await expect(page.getByRole('radio', { name: 'Difícil', exact: true })).toBeVisible();

  // 11. abrir perfil e configurações
  await page.getByRole('button', { name: 'Voltar' }).first().click();
  await page.getByRole('button', { name: 'Voltar' }).first().click();
  await page.getByRole('button', { name: 'Abrir perfil' }).click();
  await expect(page.getByRole('heading', { name: 'Perfil' })).toBeVisible();
  await expect(page.locator('.history li')).toHaveCount(1);
  await expect(page.getByText('Primeiro pulso', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Voltar' }).first().click();
  await page.getByRole('button', { name: 'Ajustes' }).click();
  await expect(page.getByRole('switch', { name: 'Reduzir flashes' })).toBeVisible();
  await page.getByRole('switch', { name: 'Reduzir flashes' }).click();
  await expect(page.getByRole('switch', { name: 'Reduzir flashes' })).toHaveAttribute('aria-checked', 'true');

  expect(erros).toEqual([]);
});

test('falha ao carregar o áudio mostra erro e permite tentar de novo', async ({ page }) => {
  await page.route('**/songs/neon-carioca/audio.mp3', (r) => r.abort());
  await page.goto('/');
  await page.getByRole('button', { name: 'Pular' }).click();
  await page.getByRole('button', { name: 'Coleção' }).click();
  await page.getByRole('button', { name: /Neon Carioca/ }).click();
  await page.getByRole('button', { name: 'Jogar' }).click();
  await expect(page.getByRole('alert')).toContainText('Não deu para carregar');
  await page.unroute('**/songs/neon-carioca/audio.mp3');
  await page.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(page.getByText('TOQUE OS DOIS BLOCOS')).toBeVisible({ timeout: 30_000 });
});

test('estado vazio da busca e catálogo indisponível', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Pular' }).click();
  await page.getByRole('button', { name: 'Coleção' }).click();
  await page.getByPlaceholder('Buscar por título, artista ou gênero').fill('zzzz');
  await expect(page.getByText('Nada encontrado')).toBeVisible();

  const page2 = await page.context().newPage();
  await page2.route('**/songs/catalog.json', (r) => r.fulfill({ status: 503, body: 'off' }));
  await page2.goto('/');
  await expect(page2.getByRole('heading', { name: 'Catálogo indisponível' })).toBeVisible({ timeout: 15_000 });
});
