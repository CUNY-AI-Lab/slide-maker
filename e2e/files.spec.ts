import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import JSZip from "jszip";
import pptxgen from "pptxgenjs";

const shots = process.env.SHOTS;
const shot = (page: Page, name: string) => (shots ? page.screenshot({ path: `${shots}/${name}.png` }) : Promise.resolve());
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAGCAYAAAD68A/GAAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC";

async function powerpoint(): Promise<Buffer> {
  const Pptx = pptxgen as unknown as { new (): import("pptxgenjs").default };
  const p = new Pptx();
  p.layout = "LAYOUT_WIDE";
  const a = p.addSlide();
  a.background = { color: "FFF7E0" };
  a.addText("Enrollment grew in 2024", { x: 0.6, y: 0.4, w: 11, h: 1, fontSize: 40, bold: true, color: "7A1F3D", fontFace: "Calibri" });
  a.addText([{ text: "Hunter led with 23,005 students", options: { bullet: true, breakLine: true } }, { text: "City followed", options: { bullet: true } }], { x: 0.6, y: 1.6, w: 5, h: 2, fontSize: 24 });
  a.addChart(p.ChartType.bar, [{ name: "Students", labels: ["Hunter", "City", "Queens"], values: [23005, 14500, 16700] }], { x: 6.2, y: 1.6, w: 6.4, h: 4.5 });
  a.addImage({ data: `image/png;base64,${PNG}`, x: 0.6, y: 4.5, w: 3, h: 1.8, altText: "A red square" });
  a.addNotes("Thank the registrar.");
  const b = p.addSlide();
  b.addText("What it cost", { x: 0.6, y: 0.4, w: 11, h: 1, fontSize: 36 });
  b.addTable([[{ text: "Campus" }, { text: "Dollars" }], [{ text: "Hunter" }, { text: "$1,200" }]], { x: 0.6, y: 1.8, w: 8, fontSize: 20 });
  b.addShape(p.ShapeType.ellipse, { x: 10, y: 4, w: 2, h: 2, fill: { color: "003DA5" } });
  return (await p.write({ outputType: "nodebuffer" })) as Buffer;
}
const bring = async (page: Page, choice: string, button: string) => {
  await page.goto("/slides/");
  await page.locator('input[type="file"]').first().setInputFiles({ name: "Enrollment.pptx", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", buffer: await powerpoint() });
  await page.getByRole("radio", { name: choice }).check();
  await page.getByRole("button", { name: button }).click();
  await expect(page.locator(".thumb .slide-view")).toHaveCount(2, { timeout: 15_000 });
};
const stage = (page: Page) => page.locator(".canvas-host");

test("opens a PowerPoint as it is, and saves one back", async ({ page }) => {
  await bring(page, "Open it as it is", "Open it");
  await expect(stage(page)).toContainText("Hunter led with 23,005 students");
  await expect(stage(page).locator("[data-piece=chart] svg")).toHaveAttribute("aria-label", /Queens 16,700/);
  await expect(stage(page).locator("img")).toHaveAttribute("alt", "A red square");
  await expect(page.getByLabel("Notes for the speaker")).toHaveValue("Thank the registrar.");
  await shot(page, "8-import");
  await page.locator(".thumb").nth(1).click();
  await expect(stage(page).locator("td, th")).toHaveText(["Campus", "Dollars", "Hunter", "$1,200"]);
  await shot(page, "9-import-table");
  const wait = page.waitForEvent("download");
  await page.getByText("Download", { exact: true }).click();
  await page.getByRole("button", { name: /^PowerPoint/ }).click();
  const zip = await JSZip.loadAsync(readFileSync((await (await wait).path())!));
  const one = await zip.file("ppt/slides/slide1.xml")!.async("text");
  expect(one).toContain("Hunter led with 23,005 students");
  expect(Object.keys(zip.files).filter((f) => /charts\/chart\d+\.xml$/.test(f))).toHaveLength(1);
  expect(await zip.file("ppt/notesSlides/notesSlide1.xml")!.async("text")).toContain("Thank the registrar.");
  expect(await zip.file("ppt/slides/slide2.xml")!.async("text")).toContain("<a:tbl>");
});

test("redesigns a PowerPoint, keeps every word, and gives the old slide back", async ({ page }) => {
  await bring(page, "Redesign it", "Redesign it");
  await expect(page.getByText("Before:")).toBeVisible({ timeout: 25_000 });
  await expect(page.locator(".banner.calm")).toHaveCount(0, { timeout: 25_000 });
  await expect(stage(page)).toContainText("Hunter led with 23,005 students");
  await expect(stage(page).locator("[data-piece=chart] svg")).toHaveAttribute("aria-label", /Queens 16,700/);
  await expect(page.locator(".changes .warn")).toHaveCount(0);
  await shot(page, "10-redesign");
  await page.getByRole("button", { name: "Put the old one back" }).click();
  await expect(stage(page).locator(".slide")).toHaveCSS("background-color", "rgb(255, 247, 224)");
  await shot(page, "11-original");
});

test("adds an image and a video, presents, and saves a web page", async ({ page, context }) => {
  await page.goto("/slides/");
  await page.getByRole("button", { name: "Start with an empty slide" }).click();
  await expect(stage(page)).toContainText("Your title");
  await page.getByRole("button", { name: "Image", exact: true }).click();
  await page.locator("dialog input[type=file]").setInputFiles({ name: "red.png", mimeType: "image/png", buffer: Buffer.from(PNG, "base64") });
  await expect(stage(page).locator("img")).toHaveJSProperty("complete", true);
  // A public page needs a description for every image.
  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.getByText("need a description first")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByLabel("Description for people who can't see it").fill("A red square");
  await page.getByRole("button", { name: "Video or web page" }).click();
  await page.getByLabel("Paste a link").fill('<iframe width="560" src="https://www.youtube.com/embed/dQw4w9WgXcQ?si=x" onload="alert(1)"></iframe>');
  await page.getByRole("button", { name: "Add to the slide" }).click();
  await expect(stage(page).locator("[data-piece=embed]")).toContainText("YouTube video");
  await expect(stage(page).locator("iframe")).toHaveCount(0);
  await shot(page, "12-embed");
  await context.route("https://www.youtube-nocookie.com/**", (r) => r.fulfill({ body: "<p>video</p>", contentType: "text/html" }));
  const wait = page.waitForEvent("download");
  await page.getByText("Download", { exact: true }).click();
  await page.getByRole("button", { name: /^Web page file/ }).click();
  const file = (await (await wait).path())!;
  const html = readFileSync(file, "utf8");
  expect(html).toContain("data:font/woff2");
  expect(html).not.toMatch(/src="\/slides|data-hand/);
  const offline = await context.newPage();
  await offline.setContent(html);
  await expect(offline.locator(".page:not([hidden]) [data-id=title]")).toBeVisible();
  await page.getByText("Present", { exact: true }).first().click();
  await page.getByRole("button", { name: /^Present\s*Full/ }).click();
  await expect(page.locator(".embed iframe")).toHaveAttribute("src", /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".editor")).toBeVisible();
});

test("a hostile slide cannot run or call out", async ({ page }) => {
  const calls: string[] = [];
  page.on("request", (r) => { if (!r.url().includes("127.0.0.1") && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) calls.push(r.url()); });
  let ran = false;
  page.on("dialog", (d) => { ran = true; void d.dismiss(); });
  await page.goto("/slides/");
  const id = await page.evaluate(async () => {
    const send = (method: string, path: string, body: unknown) => fetch(`/slides/api${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
    const { id } = await send("POST", "/decks", { title: "Bad" });
    const html = '<div data-piece="text" data-id="a" style="position:absolute;left:0;top:0;background:url(https://evil.example/x)" onclick="alert(1)">Hi<script>alert(2)</script><img src="https://evil.example/i.png" onerror="alert(3)"><a href="javascript:alert(4)">go</a></div><svg data-piece="diagram" data-id="b"><foreignObject><iframe src="https://evil.example"></iframe></foreignObject><image href="https://evil.example/s.png"/><text>ok</text></svg><div data-piece="embed" data-id="e" data-embed=\'{"url":"javascript:alert(5)","kind":"page"}\' style="left:0;top:0;width:100px;height:100px"></div>';
    await send("PATCH", `/decks/${id}`, { baseRev: 1, meta: { css: '@import "https://evil.example/a.css"; .slide{background:url("https://evil.example/b")} @font-face{font-family:x;src:url(https://evil.example/f)} body,:host{position:fixed;inset:0}' }, slides: [{ id: "s1", html, css: "", bg: "background-image:url(https://evil.example/c)", notes: "", title: "t", plan: "", state: "ready", flags: [], deleted: [] }], order: ["s1"] });
    return id as string;
  });
  await page.goto(`/slides/d/${id}`);
  await expect(stage(page)).toContainText("Hi");
  await stage(page).locator("[data-id=a]").click();
  await page.waitForTimeout(500);
  expect(await stage(page).locator("script, iframe, image, [onclick], [onerror]").count()).toBe(0);
  expect(ran).toBe(false);
  expect(calls).toEqual([]);
});
