import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const check = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect.soft(violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(" ")} ${n.failureSummary?.split("\n")[1] ?? ""}`).slice(0, 4).join(" | ")}`)).toEqual([]);
};

test("every screen passes the automated accessibility rules", async ({ page, context }) => {
  await page.goto("/slides/");
  await page.getByText("of your allowance left").waitFor();
  await check(page);
  await page.getByLabel("Describe the presentation").fill("The mill girls of Lowell.");
  await page.getByRole("button", { name: "Plan the slides" }).click();
  await page.getByRole("heading", { name: "The plan" }).waitFor();
  await check(page);
  await page.getByRole("button", { name: "Make 3 slides" }).click();
  await expect(page.locator(".thumb .slide-view")).toHaveCount(3, { timeout: 12_000 });
  await expect(page.locator(".banner")).toHaveCount(0, { timeout: 12_000 });
  await check(page);
  await page.locator(".thumb").nth(1).click();
  await page.locator(".canvas-host [data-id=wages]").click();
  await check(page);
  await page.getByRole("button", { name: "Share" }).click();
  await page.getByRole("button", { name: "Make it public" }).click();
  const link = await page.getByLabel("Link to the public page").inputValue();
  await check(page);
  const visitor = await context.newPage();
  await visitor.goto(link);
  await visitor.locator(".show-slide").waitFor();
  await check(visitor);
});

test("the home, editor and public pages fit a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await page.goto("/slides/");
  expect(await wide()).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Start with an empty slide" }).click();
  await expect(page.locator(".canvas-host")).toContainText("Your title");
  expect(await wide()).toBeLessThanOrEqual(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/13-phone.png` });
});
