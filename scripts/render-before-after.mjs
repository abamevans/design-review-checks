// Renders assets/review-before-after.html to assets/review-before-after.png at 2x.
// Usage: node scripts/render-before-after.mjs
// Requires playwright-core and Google Chrome. This script is not part of npm test.
// Set PLAYWRIGHT_CORE to a file URL or package path when it is not installed here.

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const playwright = await import(process.env.PLAYWRIGHT_CORE ?? "playwright-core");
const chromium = playwright.chromium ?? playwright.default?.chromium;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const htmlPath = path.join(root, "assets", "review-before-after.html");
const pngPath = path.join(root, "assets", "review-before-after.png");

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--font-render-hinting=none"],
});

const page = await browser.newPage({
  viewport: { width: 1200, height: 1100 },
  deviceScaleFactor: 2,
});

await page.goto(pathToFileURL(htmlPath).href);
await page.evaluate(async () => {
  await document.fonts.ready;
});

const report = await page.evaluate(() => {
  const figure = document.querySelector("#figure");
  const figureBox = figure.getBoundingClientRect();
  const problems = [];

  const font = getComputedStyle(figure.querySelector("h1")).fontFamily;
  const mono = getComputedStyle(figure.querySelector(".term")).fontFamily;

  for (const el of figure.querySelectorAll("*")) {
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) continue;
    const outside =
      box.left < figureBox.left - 0.5 ||
      box.top < figureBox.top - 0.5 ||
      box.right > figureBox.right + 0.5 ||
      box.bottom > figureBox.bottom + 0.5;
    if (outside) {
      problems.push(`outside: ${el.className || el.tagName}`);
    }
    if (el.scrollWidth > el.clientWidth + 1) {
      problems.push(
        `wide: ${el.className || el.tagName} ${el.scrollWidth} > ${el.clientWidth}`,
      );
    }
  }

  const text = figure.innerText;
  if (!text.includes("10 blockers, 4 warnings -> Fail")) {
    problems.push("missing fail summary");
  }
  if (!text.includes("0 blockers, 0 warnings -> Pass")) {
    problems.push("missing pass summary");
  }

  return {
    font,
    mono,
    width: figureBox.width,
    height: figureBox.height,
    problems,
  };
});

console.log(JSON.stringify(report, null, 2));
if (report.problems.length > 0) {
  await browser.close();
  process.exit(1);
}

await page.locator("#figure").screenshot({ path: pngPath, type: "png" });
await browser.close();
console.log(pngPath);
