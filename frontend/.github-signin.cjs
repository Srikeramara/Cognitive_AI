// One-off: a visible browser window at GitHub's device sign-in page. The user signs in and enters the code
// themselves; this script types nothing and closes when the window is closed (or after 15 minutes).
const { chromium } = require("@playwright/test");
(async () => {
  const browser = await chromium.launch({ headless: false, args: ["--window-size=1100,860"] });
  const page = await browser.newPage({ viewport: null });
  await page.goto("https://github.com/login/device");
  await page.bringToFront();
  await Promise.race([
    new Promise((resolve) => browser.on("disconnected", resolve)),
    new Promise((resolve) => page.on("close", resolve)),
    new Promise((resolve) => setTimeout(resolve, 15 * 60 * 1000)),
  ]);
  await browser.close().catch(() => {});
})().catch((e) => { console.error(e.message); process.exit(1); });
