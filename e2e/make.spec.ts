import { expect, test, type Page } from "@playwright/test";

const shots = process.env.SHOTS;
const shot = (page: Page, name: string) => (shots ? page.screenshot({ path: `${shots}/${name}.png` }) : Promise.resolve());
async function makeDeck(page: Page): Promise<void> {
  await page.goto("/slides/");
  await page.getByLabel("Describe the presentation").fill("The mill girls of Lowell, for a first-year history class, ten minutes.");
  await page.getByRole("button", { name: "Plan the slides" }).click();
  await expect(page.getByRole("heading", { name: "The plan" })).toBeVisible();
  await page.getByRole("button", { name: "Make 3 slides" }).click();
  await expect(page.locator(".thumb .slide-view")).toHaveCount(3, { timeout: 12_000 });
  await expect(page.locator(".banner")).toHaveCount(0, { timeout: 30_000 });
}
const title = (page: Page) => page.locator(".canvas-host [data-id=title]");

test("plans, makes, edits by hand, undoes, asks, publishes", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/slides/");
  await shot(page, "1-home");
  await page.getByLabel("Describe the presentation").fill("The mill girls of Lowell, for a first-year history class.");
  await page.getByRole("button", { name: "Plan the slides" }).click();
  await expect(page.getByRole("heading", { name: "The plan" })).toBeVisible();
  await shot(page, "2-plan");
  await page.getByRole("button", { name: "Make 3 slides" }).click();
  await expect(page.locator(".thumb .slide-view")).toHaveCount(3, { timeout: 12_000 });
  await expect(page.locator(".banner")).toHaveCount(0, { timeout: 30_000 });
  await expect(title(page)).toHaveText("They struck before they could vote");
  // The fact with a source passes; the one without is offered for checking.
  await expect(page.locator(".claims li")).toContainText(["Some 9,000"]);
  // The scripted model writes notes anyway; the app must not keep them. They are the person's to write.
  await expect(page.getByLabel("Notes for the speaker")).toHaveValue("");
  await shot(page, "3-editor");

  // Move with the keyboard, write by hand.
  await title(page).click();
  const before = await title(page).evaluate((el) => el.style.left);
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(() => title(page).evaluate((el) => el.style.left)).toBe(`${parseFloat(before) + 10}px`);
  await title(page).dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("My own words");
  await page.keyboard.press("Escape");
  await expect(title(page)).toHaveText("My own words");
  await shot(page, "4-edited");

  // Drag.
  const box = (await title(page).boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 130, box.y + 220, { steps: 5 });
  await page.mouse.up();
  expect((await title(page).boundingBox())!.y).toBeGreaterThan(box.y + 150);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => Math.round((await title(page).boundingBox())!.y)).toBe(Math.round(box.y));

  // A model's change keeps the words the person wrote.
  await page.keyboard.press("Escape");
  await page.locator(".stage").click({ position: { x: 5, y: 5 } });
  await page.getByLabel("What to change", { exact: true }).last().fill("Shorten the title");
  await page.getByRole("button", { name: "Change it" }).click();
  await expect(page.getByText("Before:")).toBeVisible();
  await expect(title(page)).toHaveText("My own words");
  await page.getByRole("button", { name: "Keep the new one" }).click();

  // A chart's numbers.
  await page.locator(".thumb").nth(1).click();
  await page.locator(".canvas-host [data-id=wages]").click();
  await page.getByLabel("1850, Wages").fill("50");
  await page.getByLabel("1850, Wages").blur();
  await expect(page.locator(".canvas-host [data-id=wages] svg")).toHaveAttribute("aria-label", /1850 50%/);
  await shot(page, "5-chart");

  // Everything survives a reload.
  await expect(page.locator(".save")).toHaveText("Saved");
  await page.reload();
  await expect(page.locator(".thumb").nth(1)).toHaveAttribute("aria-current", "true");
  await expect(page.locator(".canvas-host [data-id=wages] svg")).toHaveAttribute("aria-label", /1850 50%/);
  await page.locator(".thumb").first().click();
  await expect(title(page)).toHaveText("My own words");

  // Public page: no sign-in, no notes, no sources.
  await page.getByRole("button", { name: "Share" }).click();
  await page.getByRole("button", { name: "Make it public" }).click();
  const link = await page.getByLabel("Link to the public page").inputValue();
  await shot(page, "6-share");
  const visitor = await context.newPage();
  await visitor.goto(link);
  await expect(visitor.locator(".show-slide [data-id=title]")).toHaveText("My own words");
  await shot(visitor, "7-public");
  const copy = await (await visitor.request.get(`${link}/deck.json`)).text();
  expect(copy).not.toMatch(/Say hello|data-quote|data-hand|first-year history/);
  await visitor.keyboard.press("ArrowRight");
  await expect(visitor.locator(".show-slide")).toContainText("Wages fell");
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect(page.getByText("The public page is gone.")).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByText("These slides are not public")).toBeVisible();
  expect(errors.filter((e) => !/404/u.test(e))).toEqual([]);
});
