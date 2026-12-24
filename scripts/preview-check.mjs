import assert from "node:assert/strict";
import console from "node:console";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

export async function checkPreview(page, origin) {
  const start = (p) =>
    p.evaluate(() =>
      Number(globalThis.localStorage.getItem("krikbuzz.preview.startedAt")),
    );
  const status = page.locator(".Live");
  const dialog = page.getByRole("dialog");
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  const tab = (name) => dialog.getByRole("tab", { name, exact: true });
  const beginning = await start(page);
  assert(beginning > 0);
  assert.equal(await dialog.count(), 0);
  await page
    .getByRole("button", { name: "Log in or sign up to predict" })
    .click();
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Sign up", exact: true }).click();
  await button("Close").click();
  await page.reload();
  await status.waitFor();
  assert.equal(await start(page), beginning);
  const second = await page.context().newPage();
  await second.setViewportSize({ width: 1280, height: 900 });
  await second.goto(origin);
  await second.locator(".Live").waitFor();
  assert.equal(await start(second), beginning);
  assert.equal(await second.getByRole("dialog").count(), 0);
  await page.bringToFront();
  const elapsed = () => page.evaluate((t) => Date.now() - t, beginning);
  console.log(
    "Voluntary dismiss, protected prompt, reload and second tab verified. Waiting for real deadline.",
  );
  await sleep(Math.max(0, 116000 - (await elapsed())));
  assert.equal(await dialog.count(), 0);
  console.log("Unrestricted guest at ms", await elapsed());
  await dialog.waitFor({ timeout: 15000 });
  console.log("Modal visible at ms", await elapsed());
  assert((await elapsed()) >= 120000);
  assert.equal(await tab("Sign up").getAttribute("aria-selected"), "true");
  assert.equal(await button("Close").count(), 0);
  await page.keyboard.press("Escape");
  await page.mouse.click(2, 2);
  assert(await dialog.isVisible());
  await tab("Sign up").focus();
  await page.keyboard.press("Shift+Tab");
  assert(
    await dialog.evaluate((node) =>
      node.contains(globalThis.document.activeElement),
    ),
  );
  await page.keyboard.press("Tab");
  assert(
    await tab("Sign up").evaluate(
      (node) => node === globalThis.document.activeElement,
    ),
  );
  const seq = () => page.locator("code").textContent();
  const before = await seq();
  await sleep(3400);
  const after = await seq();
  assert.notEqual(before, after);
  console.log("Live sequence behind gate", before, after);
  await page.screenshot({ path: ".local/guest-mobile.png" });
  await second.bringToFront();
  await second.getByRole("dialog").waitFor();
  await second.screenshot({ path: ".local/guest-desktop.png" });
  await second.close();
  await page.bringToFront();
  const email = randomUUID() + "@example.com";
  const password = randomUUID();
  const secret = dialog.getByLabel("Password", { exact: true });
  const address = dialog.getByLabel("Email address");
  await tab("Log in").click();
  await address.fill(email);
  await secret.fill(password);
  await button("Log in").click();
  await dialog
    .getByText("Unable to log in. Check your email and password.", {
      exact: true,
    })
    .waitFor();
  await button("Create an account.").click();
  assert.equal(await address.inputValue(), email);
  assert.equal(await secret.inputValue(), "");
  assert(
    await dialog
      .getByLabel("Full name")
      .evaluate((input) => input === globalThis.document.activeElement),
  );
  await dialog.getByLabel("Full name").fill("Preview fan");
  await secret.fill(password);
  await dialog.getByLabel("Confirm password").fill("mismatch");
  await button("Create account").click();
  await dialog.getByText("Passwords do not match.").waitFor();
  await dialog.getByLabel("Confirm password").fill(password);
  await button("Create account").click();
  await dialog.waitFor({ state: "hidden" });
  const logout = page.getByRole("button", { name: "Log out" });
  await page.getByRole("button", { name: "Profile" }).waitFor();
  await page.reload();
  await page.getByRole("button", { name: "Profile" }).waitFor();
  await status.waitFor();
  assert.equal(await dialog.count(), 0);
  await page.getByRole("button", { name: "Profile" }).click();
  await logout.click();
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  assert(await dialog.isVisible());
  await address.fill(email);
  await secret.fill(password);
  await button("Log in").click();
  await page.getByRole("button", { name: "Profile" }).waitFor();
  assert.equal(await dialog.count(), 0);
  // Deliberately invalidate this test session without printing the token.
  await page.evaluate(() => {
    const key = "krikbuzz.session";
    const saved = JSON.parse(globalThis.sessionStorage.getItem(key));
    saved.token += "invalid";
    globalThis.sessionStorage.setItem(key, JSON.stringify(saved));
  });
  await page.reload();
  await dialog.waitFor();
  assert.equal(await button("Close").count(), 0);
  console.log(
    "Signup, login, logout, valid session bypass, invalid JWT and required modal checks passed",
  );
}
