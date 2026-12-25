import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import console from "node:console";
import { checkNames } from "./ui-check.mjs";

export async function communityCheck(page, origin) {
  const chat = page.locator(".messages");
  const draft = page.getByLabel("Your message");
  const answer = page.locator(".answer");
  const dialog = page.getByRole("dialog");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Navigation").click();
  await page.getByRole("link", { name: "Fan Zone" }).click();
  await button("Log in to chat").click();
  await dialog.getByRole("tab", { name: "Sign up" }).click();
  await dialog.getByLabel("Full name").fill("Test fan");
  await dialog.getByLabel("Email address").fill(randomUUID() + "@example.org");
  const password = randomUUID();
  await dialog.getByLabel("Password", { exact: true }).fill(password);
  await dialog.getByLabel("Confirm password").fill(password);
  await button("Create account").click();
  await draft.waitFor();
  const send = async (text, code) => {
    const reply = page.waitForResponse(
      (r) => r.url().endsWith("/chat") && r.request().method() === "POST",
    );
    await draft.fill(text);
    await draft.press("Enter");
    assert.equal((await reply).status(), code);
  };
  await send("<b>Good over!</b>", 201);
  await chat.getByText("<b>Good over!</b>").waitFor();
  assert.equal(await chat.locator("p b").count(), 0);
  await send("personal insult", 422);
  await page.getByText(/Message rejected/).waitFor();
  assert.equal(await draft.inputValue(), "personal insult");
  const spectator = await page.context().newPage();
  await spectator.goto(origin + "/#fans");
  await spectator.locator(".Live").waitFor();
  await spectator.locator(".messages").getByText("<b>Good over!</b>").waitFor();
  await send("What a match!", 201);
  await spectator.locator(".messages").getByText("What a match!").waitFor();
  await send("Well played", 201);
  await send("What a boundary IND-1", 201);
  await chat.getByText("What a boundary IND-1").waitFor();
  await send("Try later", 429);
  await page.getByText(/Limit reached/).waitFor();
  assert.equal(await draft.inputValue(), "Try later");
  await spectator.close();
  await page.context().setOffline(true);
  await page.locator(".Offline").waitFor();
  await page.context().setOffline(false);
  await page.locator(".Live").waitFor();
  await page.reload();
  await chat.getByText("What a match!").waitFor();
  assert.equal(await chat.locator("article").count(), 4);
  const input = page.getByLabel("Your question");
  await input.fill("How tall is the stadium? IND-1");
  await button("Ask").click();
  await answer.getByText(/not available in the stored/).waitFor();
  assert.equal(
    await answer.locator("b").textContent(),
    "How tall is the stadium? IND-1",
  );
  await input.fill("Who is currently batting?");
  await button("Ask").click();
  await answer.getByText(/is on strike with/).waitFor();
  checkNames(await answer.locator("p").textContent(), 2);
  await input.fill("Current score?");
  await button("Ask").click();
  await answer.getByText(/after .* overs/).waitFor();
  await input.fill("Who is the captain?");
  await button("Ask").click();
  await answer.getByText(/Checking the scorebook/).waitFor();
  await answer.getByText(/not available in the stored/).waitFor();
  console.log(
    "Mobile chat, moderation, rate limit, draft, second viewer, recovery and grounded questions passed",
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  const recap = page
    .locator(".recap")
    .filter({ hasText: "AI innings summary" })
    .first();
  // Even an accelerated innings can exceed 45s with illegal deliveries and polling.
  await recap.waitFor({ timeout: 80000 });
  assert.equal(await recap.locator("li").count(), 3);
  assert.match(await recap.innerText(), /Innings 1/);
  assert.match(await recap.innerText(), /Cycle 1/);
  checkNames(await recap.textContent());
  await page.getByRole("link", { name: "Live Matches" }).click();
  await page
    .locator(".feed")
    .getByText(/· AI/)
    .first()
    .waitFor({ timeout: 30000 });
  checkNames(
    await page
      .locator(".delivery")
      .filter({ hasText: "AI commentary" })
      .first()
      .locator("p")
      .textContent(),
  );
  await page.getByRole("link", { name: "Fan Zone" }).click();
  await page
    .locator(".conversation")
    .first()
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: ".local/community.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .locator(".conversation")
    .first()
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  assert(await button("Send").evaluate((b) => b.offsetHeight < 55));
  await page.screenshot({ path: ".local/community-mobile.png" });
  assert(
    await page.evaluate(
      () => globalThis.document.body.scrollWidth <= globalThis.innerWidth,
    ),
  );
  console.log(
    "In-place commentary and three summary highlights verified with a controlled provider",
  );
}
