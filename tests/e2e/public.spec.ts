import { test, expect } from '@playwright/test';

test('plano de treino: diagnóstico gratuito sem conta e venda desligada sem credenciais', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/treino');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.getByLabel(/Média de 5/).fill('22,5');
  await page.getByLabel(/OLL conhecidos/).fill('57');
  await page.getByLabel(/PLL conhecidos/).fill('21');
  await page.getByRole('button', { name: /Ver meu nível/ }).click();
  await expect(page.getByText('Nível avançado')).toBeVisible();
  await expect(page.getByText(/A venda de planos ainda não está ativa/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('acervo público retirado: /algoritmos leva ao plano de treino', async ({ page }) => {
  await page.goto('/algoritmos');
  await expect(page).toHaveURL(/\/treino$/);
});

test('navegação pública em tela pequena sem transbordamento', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/treino', '/campeonatos', '/sobre', '/conta']) {
    await page.goto(path);
    await expect(page.locator('main')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.goto('/sobre');
  await expect(page.getByText('Henrique Rojas', { exact: true }).first()).toBeVisible();
});

test('a área administrativa exige conta autorizada', async ({ page }) => {
  await page.goto('/admin');
  await expect(page.getByText(/entre|entrar|acesso restrito|permissão|conecte/i).first()).toBeVisible();
  const response = await page.request.get('/api/admin/events');
  expect(response.status()).toBe(401);
});
