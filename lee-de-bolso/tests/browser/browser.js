import { chromium, devices, firefox, webkit } from 'playwright';

export async function openBrowsers() {
  const chromiumOptions = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {};
  const desktop = await chromium.launch(chromiumOptions);
  const engine = process.env.PLAYWRIGHT_MOBILE_ENGINE || 'chromium';
  const launchers = { firefox, webkit, chromium };
  try {
    const mobile = await launchers[engine].launch(engine === 'chromium' ? chromiumOptions : {});
    return { desktop, mobile, close: () => Promise.all([desktop.close(), mobile.close()]) };
  } catch (error) {
    await desktop.close();
    throw error;
  }
}

export async function pageFor(browser, mobile = false) {
  const { defaultBrowserType: _engine, ...device } = devices['iPhone 13'];
  if (browser.browserType().name() === 'firefox') delete device.isMobile;
  const context = await browser.newContext({
    ...(mobile ? device : { viewport: { width: 1100, height: 900 } }),
    timezoneId: 'America/Sao_Paulo',
    acceptDownloads: true
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  return page;
}

export async function login(system, page, email) {
  await page.goto(system.origin);
  await page.getByRole('textbox', { name: 'E-mail', exact: true }).fill(email);
  await page.getByRole('button', { name: 'Enviar link' }).click();
  await page.getByText(/receberá um link por e-mail/).waitFor();
  const message = system.inbox.messages.findLast(mail => mail.to === email);
  await page.goto(message.link);
  await page.getByRole('button', { name: 'Confirmar entrada' }).click();
  await page.getByRole('heading', { name: 'Hoje' }).waitFor();
}

export function nav(page, id) {
  return page.locator('nav [data-nav=' + id + ']').click();
}

export function settings(page) {
  return page.getByRole('button', { name: 'Ajustes' }).click();
}

export function saveResponse(page) {
  return page.waitForResponse(response => response.url().endsWith('/api/data') && response.request().method() === 'PUT' && response.ok());
}
