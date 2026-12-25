import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";
import { Buffer } from "node:buffer";
const browser = await chromium.launch({
  channel: "chrome",
  chromiumSandbox: true,
});
try {
  const page = await browser.newPage();
  const mark = readFileSync("frontend/public/mark.svg").toString("base64");
  for (const [size, name, ratio] of [
    [192, "192", 0.86],
    [512, "512", 0.86],
    [512, "maskable", 0.68],
  ]) {
    const png = await page.evaluate(
      async ([size, mark, ratio]) => {
        const c = globalThis.document.createElement("canvas");
        c.width = c.height = size;
        const g = c.getContext("2d");
        g.fillStyle = "#0d1930";
        g.fillRect(0, 0, size, size);
        const img = new globalThis.Image();
        img.src = "data:image/svg+xml;base64," + mark;
        await img.decode();
        const w = size * ratio,
          h = (w * 42) / 48;
        g.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        return c.toDataURL().split(",")[1];
      },
      [size, mark, ratio],
    );
    writeFileSync(
      "frontend/public/icon-" + name + ".png",
      Buffer.from(png, "base64"),
    );
  }
} finally {
  await browser.close();
}
