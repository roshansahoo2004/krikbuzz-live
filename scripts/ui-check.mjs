import assert from "node:assert/strict";
import console from "node:console";
import { squads } from "../backend/dist/roster.js";

export function checkNames(content, minimum = 1) {
  assert.doesNotMatch(content, /\b(?:AUS|IND)-\d+\b/);
  const names = [...squads.IND, ...squads.AUS].filter((p) =>
    content.includes(p.name),
  );
  assert(
    names.length >= minimum,
    "Expected roster names in " + content.slice(0, 120),
  );
}

export async function checkUI(page, origin) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const nav = async (name) => {
    if (await button("Navigation").isVisible())
      await button("Navigation").click();
    await page
      .getByRole("navigation")
      .getByRole("link", { name, exact: true })
      .click();
    await page
      .locator("nav [aria-current=page]")
      .filter({ hasText: name })
      .waitFor({ state: "attached" });
  };
  async function fit(label) {
    const check = await page.evaluate(() => {
      const doc = globalThis.document;
      const bad = [...doc.querySelectorAll("button,a,input,select,td,th")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.width > 0 &&
            !el.classList.contains("skip") &&
            (r.left < -1 ||
              r.right > globalThis.innerWidth + 1 ||
              (el.scrollWidth > el.clientWidth + 2 && el.tagName !== "INPUT"))
          );
        })
        .map((e) => e.outerHTML.slice(0, 90));
      return {
        bad,
        overflow: doc.documentElement.scrollWidth - globalThis.innerWidth,
      };
    });
    assert.deepEqual(
      check,
      { bad: [], overflow: 0 },
      label + JSON.stringify(check),
    );
  }
  const theme = async (mode) => {
    await page.getByRole("button", { name: /Theme:/ }).click();
    await page
      .getByRole("group", { name: "Theme" })
      .getByRole("button", { name: mode })
      .click();
  };
  const shot = async (name) =>
    page.screenshot({ path: ".local/" + name + ".png" });
  const sizes = [1440, 390, 320, 375, 768, 1024, 1920];
  await page.locator(".feed li").first().waitFor();
  await page.locator(".pulse svg.chart").waitFor();
  // Capture populated charts from real deliveries, with no fixture scores.
  await page.waitForFunction(
    () =>
      Number(
        globalThis.document.querySelector("code")?.textContent.split("#")[1],
      ) >= 65,
  );
  for (const width of sizes) {
    const device = width === 1440 ? "desktop" : width === 390 ? "mobile" : null;
    await page.setViewportSize({ width, height: width >= 1024 ? 1000 : 844 });
    for (const mode of ["light", "dark"]) {
      await theme(mode);
      await fit(width + " " + mode);
      if (device) await shot(device + "-" + mode);
    }
    checkNames(await page.locator(".crease").textContent(), 3);
    checkNames(await page.locator(".feed").textContent(), 2);
    await page
      .getByText(/Simulated cricket match featuring real player names/)
      .waitFor();
    await nav("Scorecard");
    await page
      .getByRole("table", { name: "Bowling statistics", exact: true })
      .waitFor();
    checkNames(await page.locator(".scorecard.stack").textContent(), 11);
    await fit(width + " scorecard");
    if (device) await shot(device + "-scorecard");
    for (const name of ["Australia", "India"]) {
      const tab = page.locator(".tabs button").filter({ hasText: name });
      await tab.click();
      assert.equal(await tab.getAttribute("aria-pressed"), "true");
      await fit(width + " " + name);
      if (name === "Australia" && device) await shot(device + "-australia");
    }
    await nav("Match Statistics");
    await page.locator(".analytics").waitFor();
    assert.equal(await page.locator(".analytics .chart").count(), 4);
    await page.locator(".analytics summary").first().click();
    await fit(width + " stats");
    if (device) {
      await page.locator(".analytics summary").first().click();
      await shot(device + "-stats");
    }
    for (const name of ["Predictions", "Leaderboard", "Fan Zone"]) {
      await nav(name);
      await page
        .getByRole("heading", { name, exact: true, level: 1 })
        .waitFor();
      await fit(width + " " + name);
    }
    await nav("Live Matches");
    await page.locator(".score").waitFor();
    await button("Sign up").click();
    await page.getByRole("dialog").waitFor();
    await fit(width + " signup");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert(
      await button("Sign up").evaluate(
        (el) => el === globalThis.document.activeElement,
      ),
    );
    console.log(
      width,
      "both themes, views, keyboard focus and overflow passed",
    );
  }
  await page.reload();
  await page.locator(".Live").waitFor();
  await button("Theme: dark").waitFor();
  await theme("system");
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  assert.equal(
    await page.evaluate(
      () =>
        globalThis.getComputedStyle(globalThis.document.documentElement)
          .colorScheme,
    ),
    "light",
  );
  await page.reload();
  await page.locator(".Live").waitFor();
  await page.keyboard.press("Tab");
  assert(
    await page
      .locator(".skip")
      .evaluate((el) => el === globalThis.document.activeElement),
  );
  await page.keyboard.press("Enter");
  assert(
    await page
      .locator("main")
      .evaluate((el) => el === globalThis.document.activeElement),
  );
  const test = await page.context().newPage();
  let resume;
  const pending = new Promise((resolve) => {
    resume = resolve;
  });
  await test.route("**/api/matches", async (r) => {
    await pending;
    await r.continue();
  });
  await test.route("**/archive?*", (r) =>
    r.fulfill({ status: 503, json: { error: "Unavailable" } }),
  );
  await test.goto(origin + "/#stats");
  await test.locator(".skeleton").waitFor();
  resume();
  await test.getByText(/Delivery history unavailable/).waitFor();
  await test.unroute("**/archive?*");
  await test.getByRole("button", { name: "Retry" }).click();
  await test.locator(".analytics").waitFor();
  await test.goto(origin + "/#live");
  await test.locator(".ranks .empty").waitFor();
  await test.locator(".feed li").first().waitFor();
  await test.getByRole("button", { name: "Older balls" }).click();
  const anchor = await test.locator(".delivery").first().innerText();
  await test.waitForTimeout(620);
  assert.equal(await test.locator(".delivery").first().innerText(), anchor);
  await test.getByRole("button", { name: /Latest ↑/ }).click();
  await test.getByRole("button", { name: "Highlights" }).click();
  assert.equal(await test.locator(".feed .dot").count(), 0);
  await test.close();
  console.log(
    "Theme reload, system preference, keyboard skip and archive error recovery passed",
  );
}
