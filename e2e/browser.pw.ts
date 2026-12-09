import { expect, type Page } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildStandaloneHtml } from "../src/server/export";
import { test, watchTraffic } from "./fixtures";

const literals = ["$&", "$$", "$'", "$`", "</SCRIPT>", "<!--", "</style>"].join(" ");
const title = "Field notes " + literals;
const initialPhase = 'phase = Text("Sampling planned")';
const patch = 'phase = Text("Sampling completed")';
const ui = [
  'root = Page("Creek survey", [phase, sample, sections, observations, report])',
  initialPhase,
  "sample = Text(" + JSON.stringify(literals) + ")",
  'sections = Tabs([{label: "Overview", content: overview}, {label: "Details", content: details}])',
  'overview = Text("Three sites surveyed")',
  'details = Text("Measurements were taken at dawn")',
  'observations = Table(["Site", "Count"], [["Alder", 12], ["Willow", 3]])',
  'report = Form([observer], "Send observation", "Observation")',
  'observer = TextInput("name", "Observer")',
].join("\n");

test.beforeAll(({ browser }, info) => {
  console.log(
    process.platform +
      " | Node " +
      process.version +
      " | " +
      info.project.name +
      " " +
      browser.version(),
  );
});

async function openDetails(page: Page) {
  await expect(page.getByText("Three sites surveyed")).toBeVisible();
  await expect(page.getByText("Measurements were taken at dawn")).toBeHidden();
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await expect(page.getByText("Measurements were taken at dawn")).toBeVisible();
  await expect(page.getByText("Three sites surveyed")).toBeHidden();
}

test("renders and patches live, then opens the downloaded snapshot offline", async ({
  app,
  browser,
  context,
}, info) => {
  const source = info.outputPath("survey.oui");
  const patchFile = info.outputPath("patch.oui");
  const exportedSource = info.outputPath("exported.oui");
  const snapshot = info.outputPath("survey.html");
  await writeFile(source, ui);
  await writeFile(patchFile, patch);

  const live = await watchTraffic(context, app.url);
  await test.step("render, patch and interact in the connected canvas", async () => {
    const { page } = live;
    await page.goto(app.url);
    await expect(page.getByTitle("connected", { exact: true })).toBeVisible();
    await expect(page).toHaveTitle("TajuUI");
    await expect(
      page.getByRole("banner").getByText("TajuUI", { exact: true }),
    ).toBeVisible();

    await app.command("render", source, "--title", title);
    await expect(
      page.getByRole("heading", { name: "Creek survey", level: 1 }),
    ).toBeVisible();
    await expect(page.getByText("Sampling planned", { exact: true })).toBeVisible();
    await expect(page.getByText(literals, { exact: true })).toBeVisible();

    await app.command("patch", patchFile);
    await expect(page.getByText("Sampling completed", { exact: true })).toBeVisible();
    await expect(page.getByText("Sampling planned", { exact: true })).toBeHidden();
    expect(live.documents).toEqual([app.url + "/"]);
    expect(live.sockets).toEqual([app.url.replace(/^http/, "ws") + "/ws"]);
    await openDetails(page);

    const observer = page.getByRole("textbox", { name: "Observer" });
    await observer.fill("Robin");
    await expect(observer).toHaveValue("Robin");
    await expect(page.getByRole("button", { name: "Send observation" })).toBeEnabled();
  });

  const expectedSource = ui.replace(initialPhase, patch);
  await test.step("export source with the CLI and HTML through the browser", async () => {
    await app.command("export", "main", "--format", "oui", "--out", exportedSource);
    expect(await readFile(exportedSource, "utf8")).toBe(expectedSource);

    const { page } = live;
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTitle("Download this view as a self-contained HTML file").click(),
    ]);
    expect(download.suggestedFilename()).toBe("main.html");
    await download.saveAs(snapshot);
    live.expectQuiet();
  });

  await context.close();
  await app.stop();
  await expect(fetch(app.url)).rejects.toThrow();

  await test.step("open the actual HTML in a fresh offline context", async () => {
    const offline = await browser.newContext({ offline: true, serviceWorkers: "block" });
    try {
      const traffic = await watchTraffic(offline);
      const { page } = traffic;
      const file = pathToFileURL(snapshot).href;
      await page.goto(file);
      expect(page.url()).toBe(file);
      expect(await page.evaluate(() => navigator.onLine)).toBe(false);

      await expect(page).toHaveTitle(title + " · TajuUI");
      await expect(page.getByText("Exported from TajuUI", { exact: false })).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Creek survey", level: 1 }),
      ).toBeVisible();
      await expect(page.getByText("Sampling completed", { exact: true })).toBeVisible();
      await expect(page.getByText(literals, { exact: true })).toBeVisible();
      expect(await page.evaluate(() => Reflect.get(window, "__TAJU_DOC__"))).toEqual({
        ui: expectedSource,
        title,
      });
      await expect(page.getByRole("cell", { name: "Alder", exact: true })).toBeVisible();
      await openDetails(page);
      await expect(page.getByRole("button", { name: "Send observation" })).toBeDisabled();
      expect(traffic.sockets).toEqual([]);
      traffic.expectQuiet();
    } finally {
      await offline.close();
    }
  });
});

test("loads an in-workspace CSV and sorts, pages and filters the rendered table", async ({
  app,
  context,
}, info) => {
  const data = join(app.workspace, "data");
  await mkdir(data);
  await writeFile(join(data, "samples.csv"), "Site,Count\nAlder,12\nWillow,3\nCedar,21\n");
  const source = info.outputPath("table.oui");
  await writeFile(source, 'root = Table([], [], "./data/samples.csv", [], true, true, 2)');

  const { page, expectQuiet } = await watchTraffic(context, app.url);
  await app.command("render", source);
  const [response] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/data"),
    page.goto(app.url),
  ]);
  expect(response.ok()).toBe(true);
  expect(new URL(response.url()).searchParams.get("path")).toBe("./data/samples.csv");

  const table = page.getByRole("table");
  const rows = table.getByRole("row").filter({ has: page.getByRole("cell") });
  const sites = rows.locator("td:first-child");
  await expect(table.getByRole("columnheader", { name: /Site/ })).toBeVisible();
  await expect(sites).toHaveText(["Alder", "Willow"]);
  const count = table.getByRole("columnheader", { name: /Count/ });
  await count.getByRole("button").click();
  await expect(count).toHaveAttribute("aria-sort", "ascending");
  await expect(sites).toHaveText(["Willow", "Alder"]);

  await page.getByRole("button", { name: "Next page" }).click();
  await expect(sites).toHaveText(["Cedar"]);
  await expect(page.getByRole("button", { name: "Next page" })).toBeDisabled();

  const filter = page.getByRole("searchbox");
  await filter.fill("willow");
  await expect(sites).toHaveText(["Willow"]);
  await filter.fill("unmatched");
  await expect(
    table.getByRole("cell", { name: "No row matches “unmatched”.", exact: true }),
  ).toBeVisible();
  expectQuiet();
});

test("round-trips literal text in trusted JavaScript and CSS assets", async ({
  browser,
}, info) => {
  const dist = info.outputPath("synthetic-dist");
  await mkdir(join(dist, "assets"), { recursive: true });
  await writeFile(
    join(dist, "index.html"),
    '<!doctype html><html><head><meta charset="UTF-8"><title>TajuUI</title>' +
      '<script type="module" src="./assets/app.js"></script>' +
      '<link rel="stylesheet" href="./assets/app.css"></head>' +
      '<body><p id="script-text"></p><p id="style-text"></p></body></html>',
  );
  await writeFile(
    join(dist, "assets", "app.js"),
    'document.getElementById("script-text").textContent = ' +
      JSON.stringify(literals) +
      ";",
  );
  const cssText = literals + " </StYlE>";
  await writeFile(
    join(dist, "assets", "app.css"),
    '#style-text::before { content: "' + cssText + '"; }',
  );
  const snapshot = info.outputPath("asset-literals.html");
  await writeFile(
    snapshot,
    buildStandaloneHtml(dist, { seq: 1, ui, title, ts: 0 }, "main"),
  );

  const offline = await browser.newContext({ offline: true, serviceWorkers: "block" });
  try {
    const traffic = await watchTraffic(offline);
    const { page } = traffic;
    await page.goto(pathToFileURL(snapshot).href);
    await expect(page.locator("#script-text")).toHaveText(literals);
    const cssContent = await page
      .locator("#style-text")
      .evaluate((element) => getComputedStyle(element, "::before").content);
    expect(cssContent).toBe('"' + cssText + '"');
    expect(traffic.sockets).toEqual([]);
    traffic.expectQuiet();
  } finally {
    await offline.close();
  }
});

test("round-trips literal <!-- and <script sequences in a trusted JavaScript asset", async ({
  browser,
}, info) => {
  const dist = info.outputPath("double-escape-dist");
  await mkdir(join(dist, "assets"), { recursive: true });
  await writeFile(
    join(dist, "index.html"),
    '<!doctype html><html><head><meta charset="UTF-8"><title>TajuUI</title>' +
      '<script type="module" src="./assets/app.js"></script></head>' +
      '<body><p id="script-text"></p><p id="after-marker">after</p></body></html>',
  );
  const doubleEscapeText = "<!-- <script>alert(1)</script> <SCRIPT>x</SCRIPT>";
  await writeFile(
    join(dist, "assets", "app.js"),
    'document.getElementById("script-text").textContent = ' +
      JSON.stringify(doubleEscapeText) +
      ";",
  );
  const snapshot = info.outputPath("double-escape.html");
  await writeFile(
    snapshot,
    buildStandaloneHtml(dist, { seq: 1, ui, title, ts: 0 }, "main"),
  );

  const offline = await browser.newContext({ offline: true, serviceWorkers: "block" });
  try {
    const traffic = await watchTraffic(offline);
    const { page } = traffic;
    await page.goto(pathToFileURL(snapshot).href);
    await expect(page.locator("#script-text")).toHaveText(doubleEscapeText);
    await expect(page.locator("#after-marker")).toHaveText("after");
    expect(traffic.sockets).toEqual([]);
    traffic.expectQuiet();
  } finally {
    await offline.close();
  }
});
