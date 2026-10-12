import "./lib/load-env";
import path from "node:path";
import { chromium } from "@playwright/test";

async function main() {
  const browser = await chromium.launch();
  const context = await browser.newContext({ storageState: path.resolve("tests", "e2e", ".auth", "staff.json") });
  for (const url of ["/dashboard", "/counts"]) {
    const page = await context.newPage();
    let rebuilds = 0;
    page.on("console", (m) => { if (m.text().includes("rebuilding")) rebuilds += 1; });
    await page.goto(`http://localhost:3000${url}`, { timeout: 90000, waitUntil: "domcontentloaded" }).catch((e) => console.log("goto failed", url, e.message.slice(0, 80)));
    await page.waitForTimeout(6000);
    console.log(url, "rebuilds:", rebuilds, "title:", await page.title().catch(() => "?"));
    await page.close();
  }
  await browser.close();
}
void main();
