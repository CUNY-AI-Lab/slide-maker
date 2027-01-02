import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function start(page: Page) {
  await page.goto("/slides/");
  await page.getByLabel("Describe the presentation").fill("A lecture on the Lowell mills.");
  await page.getByRole("button", { name: "Plan the slides" }).click();
}
async function fits(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const els = [document.documentElement, ...document.querySelectorAll(".bar,.desk,.work,.outline,.panel,.box,.compact-nav,.progress")];
    return els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className || el.tagName);
  })).toEqual([]);
}
async function check(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
}
const saved = (page: Page) => expect(page.locator(".save")).toHaveText("Saved");
const make = (page: Page) => page.getByRole("button", { name: "Make 3 slides" }).click();
const progress = (page: Page) => page.getByRole("region", { name: "Slide progress" });

test("a failed slide stops the visible run, survives reload and retries only unfinished slides", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 730 });
  let first = 0, fail = true;
  await page.route("**/api/model", async (r) => {
    const { task, input } = r.request().postDataJSON();
    if (task === "first") first++;
    if (task === "slide" && fail) {
      if (JSON.stringify(input).includes("Make slide 2:")) {
        await r.fulfill({ status: 400, json: { error: { code: "bad_slide", message: "No slide returned." } } });
      }
      // Leave the parallel third request in flight. The client must cancel it.
      return;
    }
    await r.continue();
  });
  await start(page);
  await make(page);
  await expect(progress(page).getByRole("alert")).toContainText("Could not make slide 2. No slide returned.");
  await expect(progress(page)).toContainText("1 of 3 slides ready");
  await expect(page.locator(".spin, .tag")).toHaveCount(0);
  await expect(page.getByText(/Making slides/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  await page.getByLabel("Notes for the speaker").fill("Opening remarks");
  await page.getByLabel("What to change", { exact: true }).last().fill("Shorten the opening");
  await saved(page);
  await page.reload();
  await expect(progress(page).getByRole("alert")).toHaveText("Slide 2 failed.");
  await expect(page.getByLabel("What to change", { exact: true }).last()).toHaveValue("Shorten the opening");
  await page.getByRole("button", { name: "View slide 2" }).click();
  await expect(page.getByRole("region", { name: "Planned slide" })).toContainText("A bar chart.");
  await fits(page);
  await check(page);
  fail = false;
  await page.getByRole("button", { name: "Retry unfinished slides" }).click();
  await expect(page.locator(".progress.complete")).toContainText("3 of 3 slides ready");
  await page.getByRole("button", { name: "Previous slide" }).click();
  await expect(page.getByLabel("Notes for the speaker")).toHaveValue("Opening remarks");
  expect(first).toBe(1);
  await saved(page);
  await page.reload();
  await expect(progress(page)).toContainText("3 of 3 slides ready");
});

test("Stop before slide one persists without restarting the model on reload", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/model", (r) => {
    if (r.request().postDataJSON().task === "first" && ++calls === 1) return;
    return r.continue();
  });
  await start(page);
  await make(page);
  await expect.poll(() => calls).toBe(1);
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(progress(page)).toContainText("Slide creation paused");
  await saved(page);
  await page.reload();
  await expect(progress(page)).toContainText("Slide creation paused");
  await expect(page.locator(".spin, .tag")).toHaveCount(0);
  expect(calls).toBe(1);
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(page.locator(".progress.complete")).toBeVisible();
  expect(calls).toBe(2);
});

test("questions remain selectable and copyable after reloading, replanning and making slides", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 320, height: 650 });
  const question = "Who will attend the lecture and how much time do you have?";
  const answer = "A first-year seminar for 20 minutes";
  let calls = 0;
  await page.route("**/api/model", (r) => {
    if (r.request().postDataJSON().task === "outline" && ++calls === 1) {
      const text = JSON.stringify({ questions: [question, "Which readings?"], slides: [] });
      return r.fulfill({ contentType: "text/event-stream", body: `event: text\ndata: ${JSON.stringify(text)}\n\nevent: done\ndata: {}\n\n` });
    }
    return r.continue();
  });
  await start(page);
  const copy = page.getByRole("button", { name: "Copy question 1" });
  await copy.click();
  await expect(page.getByText("Question copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(question);
  await page.getByLabel(question).fill(answer);
  await fits(page);
  await check(page);
  await saved(page);
  await page.reload();
  await expect(page.getByLabel(question)).toHaveValue(answer);
  expect(calls).toBe(1);
  await page.getByRole("button", { name: "Plan the slides" }).click();
  await page.getByText(/Earlier questions/).click();
  await expect(page.getByText(answer, { exact: true })).toBeVisible();
  await fits(page);
  await make(page);
  await expect(page.locator(".progress.complete")).toBeVisible();
  await page.locator(".canvas-host [data-id=title]").click();
  await page.getByText("Plan and questions").click();
  await expect(page.getByText(answer, { exact: true })).toBeVisible();
  await check(page);
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await copy.click();
  await expect(page.getByText(/Question selected/)).toBeVisible();
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(question);
  await page.keyboard.press("ControlOrMeta+c");
  await expect(page.getByText(question, { exact: true })).toBeVisible();
  await fits(page);
});

test("touch, keyboard and viewport changes preserve the selected slide and the draft", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, reducedMotion: "reduce", colorScheme: "dark" });
  try {
    const page = await context.newPage();
    await start(page);
    await make(page);
    await expect(page.locator(".progress.complete")).toBeVisible();
    await page.getByRole("button", { name: "Next slide" }).tap();
    await page.getByText("Slide text", { exact: true }).tap();
    await expect(page.locator(".text-review")).toContainText("Wages");
    await page.getByLabel("Notes for the speaker").fill("Review the chart");
    await page.locator(".canvas-host [data-id=wages]").tap();
    await expect(page.getByLabel("1850, Wages")).toBeVisible();
    for (const [width, height] of [[320, 600], [844, 390], [768, 1024], [1024, 768], [1280, 720], [390, 800]] as const) {
      await page.setViewportSize({ width, height });
      await fits(page);
      await expect(page.getByLabel("Notes for the speaker")).toHaveValue("Review the chart");
      await expect(page.locator(".canvas-host [data-id=wages]")).toBeVisible();
    }
    await page.getByText("More", { exact: true }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("button", { name: "Video or web page" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByText("More", { exact: true })).toBeFocused();
    await check(page);
  } finally {
    await context.close();
  }
});
