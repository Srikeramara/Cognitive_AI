// Visual review helper: node scripts/screens.mjs <outDir> <role> <path...>
// Signs in against the running dev server (http://127.0.0.1:3000) and saves desktop + mobile screenshots.
import { chromium, devices } from "@playwright/test";

const [outDir, role, ...paths] = process.argv.slice(2);
const emails = { admin: "admin@aranya.example", faculty: "meera.iyer@aranya.example", student: "arjun.sharma@aranya.example", none: null };
const base = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const browser = await chromium.launch();
for (const [label, opts] of [["desktop", { viewport: { width: 1360, height: 900 } }], ["mobile", devices["Pixel 7"]]]) {
  const ctx = await browser.newContext({ ...opts, locale: "en-IN", timezoneId: "Asia/Kolkata" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (process.env.EMAIL) emails[role] = process.env.EMAIL;
  if (emails[role]) {
    await page.goto(`${base}/login`);
    await page.getByLabel("Institute code").fill("AIT");
    await page.getByLabel("Email").fill(emails[role]);
    await page.getByLabel("Password", { exact: true }).fill("Pathwise@2026");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  }
  for (const p of paths) {
    await page.goto(`${base}${p}`);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(300);
    const name = `${role}${p.replace(/[/:]/g, "_")}-${label}.png`;
    await page.screenshot({ path: `${outDir}/${name}`, fullPage: label === "desktop" });
    console.log("saved", name);
  }
  if (errors.length) console.log("PAGE ERRORS", label, errors);
  await ctx.close();
}
await browser.close();
