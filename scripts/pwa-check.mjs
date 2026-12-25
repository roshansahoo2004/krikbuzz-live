import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import console from "node:console";

export async function checkPwa(page, origin) {
  page.setDefaultTimeout(10000);
  const context = page.context();
  const button = (name) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  const tab = async (name) => {
    if (await button("Navigation").isVisible())
      await button("Navigation").click();
    await page
      .getByRole("navigation")
      .getByRole("link", { name, exact: true })
      .click();
  };
  const saved = "krikbuzz.public-score.v1";
  await page.waitForFunction(
    (key) =>
      globalThis.navigator.serviceWorker.controller &&
      globalThis.localStorage.getItem(key),
    saved,
  );
  const cdp = await context.newCDPSession(page);
  const errors = await cdp.send("Page.getInstallabilityErrors");
  console.log("Chrome install checks", JSON.stringify(errors));
  assert.deepEqual(errors.installabilityErrors, []);
  const manifest = await cdp.send("Page.getAppManifest");
  assert(manifest.data.includes("Krikbuzz Live"));
  const urls = await page.evaluate(async () => {
    const keys = await globalThis.caches.keys();
    const files = await (
      await globalThis.caches.open(
        keys.find((k) => k.startsWith("krikbuzz-shell")),
      )
    ).keys();
    return files.map((f) => f.url);
  });
  assert(
    urls.some((f) => f.endsWith(".js")) && urls.some((f) => f.endsWith(".css")),
  );
  assert(!urls.some((f) => f.includes("/api")));
  console.log("Production shell assets", urls.length);
  const bell = button(/Wicket notifications/);
  await bell.click();
  await button("Install app").waitFor();
  await bell.click();
  await button("Sign up").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill("Browser tester");
  await dialog.getByLabel("Email address").fill(randomUUID() + "@example.org");
  const password = randomUUID();
  await dialog.getByLabel("Password", { exact: true }).fill(password);
  await dialog.getByLabel("Confirm password").fill(password);
  await button("Create account").click();
  await button("Profile").waitFor();
  await tab("Scorecard");
  await page.locator(".tabs button").last().click();
  await page.waitForFunction(
    () =>
      globalThis.document.querySelector(".pick .action:not(:disabled)") !==
        null || globalThis.document.querySelector(".choices") !== null,
  );
  await context.setOffline(true);
  await page.locator(".Offline").waitFor();
  assert.equal(await page.locator(".pick button:enabled").count(), 0);
  const before = await page.evaluate(
    (key) => JSON.parse(globalThis.localStorage.getItem(key)).seq,
    saved,
  );
  await page.reload();
  await page.waitForTimeout(800);
  await page.getByText(/Offline — showing last saved scorecard/).waitFor();
  await page
    .getByText(/Last synced/)
    .first()
    .waitFor();
  await page.getByRole("table", { name: "Batting statistics" }).waitFor();
  assert.equal(
    await page.locator("footer code").textContent(),
    "Seq #" + before,
  );
  await page.screenshot({ path: ".local/offline-scorecard.png" });
  await tab("Match Statistics");
  await page.locator(".analytics").waitFor();
  await tab("Fan Zone");
  await page.getByLabel("Your question").fill("Who is bowling?");
  assert(
    await page.getByRole("button", { name: "Ask", exact: true }).isDisabled(),
  );
  await page.getByLabel("Your message").fill("Not sent");
  assert(await button("Send").isDisabled());
  assert.equal(
    await page.locator("footer code").textContent(),
    "Seq #" + before,
  );
  const socket = page.waitForEvent("websocket", (ws) =>
    ws.url().includes("matchId"),
  );
  await context.setOffline(false);
  assert((await socket).url().endsWith("since=" + before));
  await page.locator(".Live").waitFor();
  await page.waitForFunction(
    (n) =>
      Number(
        globalThis.document.querySelector("footer code").textContent.slice(5),
      ) > n,
    before,
  );
  console.log(
    "Offline reload, stats, restricted actions and replay from",
    before,
    "to",
    await page.locator("footer code").textContent(),
  );
  await page.evaluate(() => {
    const w = globalThis;
    w.SpeechRecognition = class {
      start() {
        w.rec = this;
        this.onresult({ results: [[{ transcript: "Who is" }]] });
      }
      stop() {
        this.onresult({ results: [[{ transcript: "Who is batting?" }]] });
        this.onend();
      }
      abort() {
        w.aborted = true;
      }
    };
    Object.defineProperty(w, "speechSynthesis", {
      configurable: true,
      value: {
        getVoices: () => [],
        speak: (u) => {
          w.spoken = u.text;
        },
        cancel: () => {
          w.spoken = null;
        },
      },
    });
  });
  await tab("Live Matches");
  await tab("Fan Zone");
  const input = page.getByLabel("Your question");
  let requests = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/ask")) requests++;
  });
  await button("Start listening").click();
  assert.equal(await input.inputValue(), "Who is");
  await button("Stop listening").click();
  assert.equal(await input.inputValue(), "Who is batting?");
  assert.equal(requests, 0);
  await input.fill("Who is bowling?");
  await page.locator(".conversation").last().scrollIntoViewIfNeeded();
  await page.screenshot({ path: ".local/voice.png" });
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await button("Read aloud").click();
  assert.equal(
    await page.evaluate(() => globalThis.spoken),
    await page.locator(".answer p").textContent(),
  );
  await button("Stop speaking").click();
  assert.equal(await page.evaluate(() => globalThis.spoken), null);
  await button("Start listening").click();
  await page.evaluate(() => globalThis.rec.onerror({ error: "not-allowed" }));
  await page.getByText(/Microphone permission denied/).waitFor();
  await button("Read aloud").click();
  await tab("Live Matches");
  assert.equal(await page.evaluate(() => globalThis.spoken), null);
  console.log(
    "Mock speech interim, final, edit, explicit grounded request, permission denial, speaking and cancellation passed",
  );
  await cdp.send("Browser.setPermission", {
    permission: { name: "notifications" },
    setting: "denied",
    origin,
  });
  await bell.click();
  await page.getByText(/Notifications blocked/).waitFor();
  assert(await button("Enable wicket notifications").isDisabled());
  await bell.click();
  await context.grantPermissions(["notifications"], { origin });
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => {
    const w = globalThis;
    w.received = [];
    w.displayCalls = [];
    const show = w.registration.showNotification.bind(w.registration);
    w.registration.showNotification = async (title, options) => {
      await show(title, options);
      w.displayCalls.push(options.tag);
    };
    w.addEventListener("push", (event) => {
      if (event.isTrusted) w.received.push(event.data?.json()?.tag);
    });
  });
  await bell.click();
  await button("Enable wicket notifications").waitFor();
  await page.waitForFunction(
    () => !globalThis.document.querySelector(".device .action")?.disabled,
  );
  await page.screenshot({ path: ".local/alerts.png" });
  // Real PushManager, ephemeral account and VAPID pair. Bound the browser registration wait.
  await button("Enable wicket notifications").click();
  const result = await page.evaluate(async () => {
    const reg = await globalThis.navigator.serviceWorker.ready;
    for (let i = 0; i < 24; i++) {
      if (await reg.pushManager.getSubscription()) return "registered";
      const message = globalThis.document.querySelector(
        ".device [role=status]",
      )?.textContent;
      if (message?.includes("unavailable")) return "provider unavailable";
      await new Promise((resolve) => globalThis.setTimeout(resolve, 500));
    }
    return "registration timed out";
  });
  console.log("Real PushManager with test browser permission:", result);
  if (result === "registered") {
    await page.getByLabel("Wicket filter").selectOption("IND");
    await button("Save preferences").click();
    await page.getByText("Preferences saved.").waitFor();
    const reply = page.waitForResponse((r) =>
      r.url().endsWith("/api/push/test"),
    );
    await button("Send test notification").click();
    const accepted = await reply;
    console.log("Test send HTTP", accepted.status());
    await page.goto("about:blank");
    await page.waitForTimeout(500);
    const open = await worker.evaluate(
      async () =>
        (await globalThis.clients.matchAll({ type: "window" })).length,
    );
    assert.equal(open, 0);
    const initial = await worker.evaluate(() => globalThis.received.length);
    const start = (
      await (await context.request.get(origin + "/api/matches")).json()
    ).matches[0].lastSeq;
    // Repeat the test action from the disposable account with no match window.
    const sent = accepted.request();
    const second = await globalThis.fetch(origin + "/api/push/test", {
      method: "POST",
      redirect: "error",
      body: sent.postData(),
      headers: {
        "Content-Type": "application/json",
        authorization: sent.headers().authorization,
      },
    });
    console.log("No-window test send HTTP", second.status);
    for (let i = 0; i < 45; i++) {
      await page.waitForTimeout(1000);
      if (
        await worker.evaluate(
          (start) =>
            globalThis.received
              .slice(start)
              .some((tag) => tag.startsWith("demo-")),
          initial,
        )
      )
        break;
    }
    console.log(
      "Trusted push tags with zero match windows",
      await worker.evaluate(
        (start) => globalThis.received.slice(start),
        initial,
      ),
    );
    const { balls } = await (
      await context.request.get(
        origin + "/api/matches/demo/balls?since=" + start,
      )
    ).json();
    console.log(
      "Committed India wickets without a window",
      balls.filter((b) => b.wicket && b.innings === 1).map((b) => b.seq),
    );
    console.log(
      "Resolved browser display calls",
      await worker.evaluate(() => globalThis.displayCalls),
    );
    console.log(
      "Real push event tags observed in worker",
      await worker.evaluate(() => globalThis.received),
    );
    await page.goto(origin);
    await page.locator(".Live").waitFor();
    await bell.click();
    console.log(
      "Real test notification observed:",
      await page.evaluate(
        async () =>
          !!(
            await (
              await globalThis.navigator.serviceWorker.ready
            ).getNotifications({ tag: "test" })
          ).length,
      ),
    );
    await button("Disable wicket notifications").click();
    await page.getByText("Notifications disabled.").waitFor();
  }
  await worker.evaluate(async () => {
    const w = globalThis;
    const event = new w.PushEvent("push", {
      data: JSON.stringify({
        title: "Krikbuzz test",
        body: "Controlled notification",
        tag: "test",
        expires: Date.now() + 30000,
      }),
    });
    let shown = null;
    Object.defineProperty(event, "waitUntil", {
      value: (p) => {
        shown = p;
      },
    });
    w.dispatchEvent(event);
    if (!shown) throw Error("Push event did not request a notification");
    await shown;
  });
  console.log(
    "Synthetic worker push, showNotification resolved. Browser notification count:",
    await page.evaluate(
      async () =>
        (
          await (
            await globalThis.navigator.serviceWorker.ready
          ).getNotifications()
        ).length,
    ),
  );
  await page.evaluate(async () => {
    for (const n of await (
      await globalThis.navigator.serviceWorker.ready
    ).getNotifications())
      n.close();
  });
  const privateCached = await page.evaluate(async () => {
    const cache = globalThis.caches;
    for (const key of await cache.keys())
      if (key.startsWith("krikbuzz-shell")) {
        for (const r of await (await cache.open(key)).keys())
          if (r.url.includes("/api/") || r.headers.has("authorization"))
            return true;
      }
    return false;
  });
  assert.equal(privateCached, false);
  await context.setOffline(true);
  await page.locator(".Offline").waitFor();
  await page.evaluate(() =>
    globalThis.localStorage.setItem("krikbuzz.preview.ended", "1"),
  );
  await button("Profile").click();
  await button("Log out").click();
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  assert(await dialog.isVisible());
  assert(await dialog.locator("form .action").isDisabled());
  console.log(
    "Private cache exclusion and mandatory offline sign-in gate passed",
  );
}
