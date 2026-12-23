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
import { checkPreview } from "./preview-check.mjs";
import { communityCheck } from "./community-check.mjs";
const community = process.env.COMMUNITY_FLOW === "1";
const schema = "browser_" + randomUUID().replaceAll("-", "");
const url = new URL(process.env.DATABASE_URL);
url.searchParams.set("schema", schema);
let browser, vite;
const preview = process.env.PREVIEW_FLOW === "1";
const fans = community || preview || process.env.FAN_FLOW === "1";
const apiPort = fans ? 4199 : 4000;
const pagePort = fans ? 5199 : 5173;
const origin = "http://127.0.0.1:" + pagePort;
await db.$executeRawUnsafe('CREATE SCHEMA "' + schema + '"');
try {
  execFileSync(
    process.execPath,
    ["../node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: url.href }, cwd: "backend" },
  );
  await boot(apiPort, {
    DATABASE_URL: url.href,
    SIMULATOR_INTERVAL_MS: community ? "300" : fans ? "2000" : "85",
    AI_ENABLED: community ? "true" : "false",
    GROQ_API_KEY: community ? randomUUID() : "",
    ...(community
      ? {
          NODE_OPTIONS:
            "--import=" + new URL("./test-groq.mjs", import.meta.url).href,
        }
      : {}),
    CORS_ORIGINS: origin,
  });
  vite = await createServer({
    root: "frontend",
    server: {
      host: "127.0.0.1",
      port: pagePort,
      proxy: {
        "/api": "http://127.0.0.1:" + apiPort,
        "/ws": { target: "ws://127.0.0.1:" + apiPort, ws: true },
      },
    },
  });
  await vite.listen();
  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();

  page.on("websocket", (ws) =>
    console.log(
      ws.url().split("?").at(-1)?.startsWith("matchId")
        ? ws.url()
        : "vite socket",
    ),
  );
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(origin);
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
  if (community) {
    await communityCheck(page, origin);
  } else if (preview) {
    await checkPreview(page, origin);
  } else if (fans) {
    const email = randomUUID() + "@example.com";
    const password = randomUUID();
    const button = (name) => page.getByRole("button", { name, exact: true });
    const dialog = page.getByRole("dialog");
    const credentials = async () => {
      await dialog.getByLabel("Email").fill(email);
      await dialog.getByLabel("Password", { exact: true }).fill(password);
    };
    await button("Log in or sign up to predict").click();
    await dialog.getByRole("tab", { name: "Sign up" }).click();
    await dialog.getByLabel("Full name").fill("Match tester");
    await credentials();
    await dialog.getByLabel("Confirm password").fill(password);
    await button("Show password").click();
    await button("Hide password").click();
    await button("Create account").click();
    await button("Log out").click();
    await dialog.waitFor();
    await credentials();
    await dialog.getByRole("button", { name: "Log in", exact: true }).click();
    await button("Log out").waitFor();
    await page.reload();
    await button("Log out").waitFor();
    await page.locator(".Live").waitFor();
    await button("6–10 runs").click();
    const reply = page.waitForResponse(
      (r) =>
        r.url().endsWith("/predictions") && r.request().method() === "POST",
    );
    await button("Submit prediction").click();
    const response = await reply;
    assert.equal(response.status(), 201);
    const { prediction } = await response.json();
    await page.locator(".picked").waitFor();
    assert.equal(await button("Submit prediction").count(), 0);
    console.log("submitted, duplicate disabled", prediction.over);
    await page.screenshot({ path: ".local/prediction.png", fullPage: true });
    await page.locator(".picked").waitFor({ state: "hidden", timeout: 30000 });
    await page
      .locator(".mine li")
      .filter({ hasText: "Pending settlement" })
      .waitFor();
    await page.locator(".ranks .active").waitFor({ timeout: 30000 });
    const result = await page.locator(".mine li").innerText();
    assert.match(result, /\+\d+ pts/);
    console.log(
      "settled",
      result,
      await page.locator(".ranks .active").innerText(),
    );
    await page.context().setOffline(true);
    await page.locator(".Offline").waitFor();
    await sleep(4900);
    await page.context().setOffline(false);
    await page.locator(".Live").waitFor();
    await page.locator(".ranks .active").waitFor();
    assert.equal(await page.locator(".mine li").innerText(), result);
    assert(!(await report()).overflow);
    await page.setViewportSize({ width: 1250, height: 940 });
    await page.screenshot({ path: ".local/leaderboard.png" });
    await button("Log out").click();
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    assert(await dialog.isVisible());
    assert.equal(await page.locator(".mine").count(), 0);
    assert.equal(
      await page.evaluate(() =>
        globalThis.sessionStorage.getItem("krikbuzz.session"),
      ),
      null,
    );
    console.log("recovered, signed out, private history cleared");
  } else {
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
  }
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
