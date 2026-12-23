import process from "node:process";
import console from "node:console";
import { URL } from "node:url";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { database } from "../backend/dist/database.js";
const db = database(process.env.DATABASE_URL);
const children = [];
async function boot(port, env = {}) {
  const p = spawn(process.execPath, ["dist/server.js"], {
    cwd: "backend",
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, PORT: String(port), ...env },
  });
  children.push(p);
  for (let i = 0; i < 150; i++) {
    if (p.exitCode !== null) throw Error("server exit");
    try {
      if (
        (await globalThis.fetch("http://127.0.0.1:" + port + "/api/health")).ok
      )
        return p;
    } catch {
      // The compiled server may still be opening its database connections.
    }
    await sleep(100);
  }
  throw Error("timeout");
}
async function discard() {
  for (const child of children)
    if (!child.killed && child.exitCode === null) child.kill();
  await db.$disconnect();
}
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const schema = "browser_" + randomUUID().replaceAll("-", "");
const url = new URL(process.env.DATABASE_URL);
url.searchParams.set("schema", schema);
let browser, vite;
await db.$executeRawUnsafe('CREATE SCHEMA "' + schema + '"');
try {
  execFileSync(
    process.execPath,
    ["../node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: url.href }, cwd: "backend" },
  );
  await boot(4000, {
    DATABASE_URL: url.href,
    SIMULATOR_INTERVAL_MS: "85",
    CORS_ORIGINS: "http://127.0.0.1:5173",
  });
  vite = await createServer({
    root: "frontend",
    server: { host: "127.0.0.1" },
  });
  await vite.listen();
  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });

  page.on("websocket", (ws) =>
    console.log(
      ws.url().split("?").at(-1)?.startsWith("matchId")
        ? ws.url()
        : "vite socket",
    ),
  );
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto("http://127.0.0.1:5173");
  await page.locator(".Live").waitFor({ timeout: 10000 });
  const report = async () =>
    page.evaluate(() => ({
      seq: globalThis.document.querySelector("code")?.textContent,
      score: globalThis.document.querySelector(".score")?.innerText,
      feed: globalThis.document.querySelector(".feed li")?.innerText,
      innings: globalThis.document.querySelector(".eyebrow")?.innerText,
      cycle: globalThis.document.querySelector(".kicker")?.innerText,
      overflow: globalThis.document.body.scrollWidth > globalThis.innerWidth,
    }));
  const first = await report();
  console.log(first);
  assert(!first.overflow);
  await page.screenshot({ path: ".local/score.png" });
  await page.getByText("Bowling", { exact: true }).click();
  assert.equal(await page.locator("tbody tr").count(), 5);
  await sleep(1000);
  const updated = await report();
  console.log(updated);
  assert.notEqual(updated.seq, first.seq);
  await page.context().setOffline(true);
  await page.locator(".Offline").waitFor({ timeout: 5000 });
  const offline = await report();
  await sleep(1000);
  await page.context().setOffline(false);
  await page.locator(".Live").waitFor({ timeout: 5000 });
  await sleep(500);
  const back = await report();
  console.log("offline", offline.seq, "recovered", back.seq);
  assert.notEqual(offline.seq, back.seq);
  await page.waitForFunction(
    () =>
      globalThis.document
        .querySelector(".eyebrow")
        ?.textContent?.includes("2nd"),
    null,
    { timeout: 40000 },
  );
  console.log("chase", await report());
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: ".local/desktop.png" });
  await page.waitForFunction(
    () =>
      globalThis.document
        .querySelector(".kicker")
        ?.textContent?.includes("Cycle 2"),
    null,
    { timeout: 40000 },
  );
  console.log("new cycle", await report());
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await vite?.close();
  for (const c of children)
    if (c.exitCode === null) {
      const exited = once(c, "exit");
      c.kill();
      await exited;
    }
  await db.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE');
  await discard();
}
