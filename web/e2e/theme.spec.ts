import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

for (const [name, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  for (const mode of ['light', 'dark', 'system'] as const) {
    test(`${name} ${mode}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.addInitScript((value) => localStorage.setItem('theme', value), mode);
      await page.goto('http://127.0.0.1:5184/');
      await expect(page.locator('html')).toHaveAttribute('data-theme', mode === 'light' ? 'light' : 'dark');
      if (name === 'phone') await page.getByRole('button', { name: 'Open the sidebar' }).click();
      await expect(page.getByRole('button', { name: /Colour theme:/ })).toBeVisible();
      await page.screenshot({ path: `test-results/theme-${name}-${mode}.png` });
      for (const path of ['/', '/knowledge', '/knowledge/explore', '/basecamp-101', '/ask/c-email']) {
        if (path !== '/') await page.goto(`http://127.0.0.1:5184${path}`);
        await expect(page.locator('main')).toBeVisible();
        const scan = await new AxeBuilder({ page }).analyze();
        expect(scan.violations.map(({ id, nodes }) => ({ path, id, targets: nodes.map(n => n.target) }))).toEqual([]);
      }
    });
  }
}

test('standalone choice cycles and survives reload', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('http://127.0.0.1:5184/');
  const button = page.getByRole('button', { name: /Colour theme:/ });
  await expect(button).toHaveText('Colour theme: light');
  await button.click(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await button.click(); await expect(button).toHaveText('Colour theme: system');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload(); await expect(button).toHaveText('Colour theme: system');
  await button.click(); await expect(button).toHaveText('Colour theme: light');
});

test('embedded page accepts only its Rock parent and requests theme again after reload', async ({ page }) => {
  await page.route('https://rock-preview.favor.church/**', route => route.fulfill({ contentType: 'text/html', body: `<iframe src="https://idk-preview.favor.church/?embed=rock"></iframe><script>
    window.value = 'dark'; window.requests = 0;
    window.addEventListener('message', e => { if (e.origin === 'https://idk-preview.favor.church' && e.data?.type === 'idk:theme-ready') { window.requests++; e.source.postMessage({type:'idk:theme',version:1,value:window.value}, e.origin); } });
  </script>` }));
  await page.route('https://idk-preview.favor.church/**', async route => {
    const url = new URL(route.request().url());
    const response = await route.fetch({ url: `http://127.0.0.1:5184${url.pathname}${url.search}` });
    await route.fulfill({ response });
  });
  await page.goto('https://rock-preview.favor.church/idk');
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(frame.getByRole('button', { name: /Colour theme:/ })).toHaveCount(0);
  await page.evaluate(() => document.querySelector('iframe')!.contentWindow!.postMessage({type:'idk:theme',version:1,value:'light'}, 'https://idk-preview.favor.church'));
  await expect(frame.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.evaluate(() => { (window as unknown as { value: string }).value = 'dark'; const iframe = document.querySelector('iframe')!; iframe.src = iframe.src; });
  await expect.poll(() => page.evaluate(() => (window as unknown as { requests: number }).requests)).toBeGreaterThanOrEqual(2);
  await expect(frame.locator('html')).toHaveAttribute('data-theme', 'dark');
});
