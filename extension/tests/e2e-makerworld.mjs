// End-to-end: the MakerWorld integration on a local stand-in page (tests/fixtures/
// makerworld.html; the real site blocks automated browsers). Checks the injected chip,
// the button and menu texts, that MakerWorld's own download is captured and converted,
// and that only the converted file is saved.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { allowDownloads, buildExtension, buildFixtures, ext, findBrowser, launch, workDir } from "./support.mjs";

const PORT = 47823;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const browserPath = findBrowser();
if (!browserPath) {
  console.log("SKIP: no Chromium-based browser found (set CHROME_PATH)");
  process.exit(0);
}

const work = workDir();
const { project, painted, catalog } = buildFixtures(work);
buildExtension({ PN_PROFILES_DIR: catalog, PN_TEST_ORIGINS: ORIGIN, PN_REPORT_URL: `${ORIGIN}/report` });

const page = readFileSync(join(ext, "tests/fixtures/makerworld.html"));
// MakerWorld's page since December 2026: its printers are a filter menu, not a carousel, and
// the closest carousel to the button is the photo gallery, which must be left alone.
const gallery = `<div class="gallery"><div class="swiper"><div class="swiper-wrapper">
  <div class="swiper-slide"><img alt=""></div><div class="swiper-slide"><img alt=""></div><div class="swiper-slide is-plate"></div>
</div></div></div>`;
const heading = `<div class="is-sticky"><div><h4>Print Files (1)</h4><div><button type="button" aria-expanded="false"><span>A1, P1S</span></button></div></div></div>`;
const filterPage = page.toString()
  .replaceAll(/<h4>Print Files \(1\)<\/h4>\s*<div class="swiper">[\s\S]*?<\/div><\/div>(?=\s*<div class="profiles">)/g, heading)
  .replaceAll('<div class="section', '<div class="profile-module-box section')
  .replace("<body>", `<body><div class="column">${gallery}`)
  .replace("<!-- MakerWorld keeps hidden", "</div><!-- MakerWorld keeps hidden")
  // The filter's menu: created outside the section when it opens, several printers at a time.
  .replace("</script>", `
    document.querySelector(".section:not(.mobile-box) button[aria-expanded]").addEventListener("click", () => {
      const open = document.querySelector(".filter-popper");
      if (open) return open.remove();
      const popper = document.createElement("div");
      popper.className = "MuiPopper-root filter-popper";
      popper.innerHTML = '<div class="filter-menu-wrap"><div class="printer"><div>' + ["All Printers", "P1S", "A1", "A1 mini"]
        .map((n) => '<button type="button" class="' + (/^(P1S|A1)$/.test(n) ? "selected " : "") + 'native">' + n + "</button>").join("") + "</div></div></div>";
      document.body.append(popper);
    });
  </script>`);
let projectBytes = readFileSync(project);
let f3mfStatus = 200;
let slowFile = false;
const reports = [];
const server = createServer((req, res) => {
  if (req.url === "/report") {
    // Stands in for tools/report-worker: the extension has no host permission, only CORS.
    const cors = { "access-control-allow-origin": req.headers.origin ?? "*", "access-control-allow-headers": "content-type" };
    if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      reports.push({ origin: req.headers.origin, ...JSON.parse(body) });
      res.writeHead(201, cors).end("{}");
    });
    return;
  }
  if (req.url === "/") return res.writeHead(200, { "content-type": "text/html" }).end(page);
  if (req.url === "/filter") return res.writeHead(200, { "content-type": "text/html" }).end(filterPage);
  if (req.url.startsWith("/api/v1/design-service/instance/1/f3mf")) {
    if (f3mfStatus !== 200) return res.writeHead(f3mfStatus).end();
    return res.writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ name: "boat.3mf", url: `${ORIGIN}/cdn/boat.3mf` }));
  }
  if (req.url === "/cdn/boat.3mf" && slowFile) {
    res.writeHead(200, { "content-type": "application/octet-stream", "content-length": projectBytes.length });
    res.write(projectBytes.subarray(0, projectBytes.length >> 1));
    setTimeout(() => res.end(projectBytes.subarray(projectBytes.length >> 1)), 2_000);
    return;
  }
  if (req.url === "/cdn/boat.3mf") return res.writeHead(200, { "content-type": "application/octet-stream" }).end(projectBytes);
  res.writeHead(404).end();
}).listen(PORT, "127.0.0.1");

const { browser, id } = await launch(browserPath, work);
const errors = [];
try {
  await allowDownloads(browser, join(work, "downloads"));
  const options = await browser.newPage();
  await options.goto(`chrome-extension://${id}/options.html`);
  await options.evaluate(() => chrome.storage.sync.set({
    printers: [{ id: "c5p", slicer: "flashstudio", printer: "Flashforge Creator 5 Pro 0.4 nozzle", slicerAuto: true }],
  }));

  const mw = await browser.newPage();
  mw.on("pageerror", (e) => errors.push(String(e)));
  await mw.goto(ORIGIN);
  const label = () => mw.$eval(".section:not(.mobile-box) .primaryButton span", (e) => e.textContent);

  // 1. Our chip, next to "All", looking like MakerWorld's.
  await mw.waitForSelector('[data-pn-printer="c5p"]', { timeout: 30_000 });
  const chips = await mw.$$eval(".section:not(.mobile-box) .swiper-slide", (s) => s.map((x) => x.textContent.trim()));
  if (chips.join(",") !== "All,Creator 5 Pro,,A1 mini,P1S") throw new Error(`unexpected chips: ${chips}`);
  // The line has the same gap to the chips on both sides, and my printers are marked.
  await mw.waitForFunction(() => {
    const d = document.querySelector(".section:not(.mobile-box) [data-pn-divider]");
    const box = d.getBoundingClientRect();
    const style = getComputedStyle(d);
    const line = box.left + parseFloat(style.paddingLeft);
    const left = line - d.previousElementSibling.querySelector(".chip").getBoundingClientRect().right;
    const right = d.nextElementSibling.querySelector(".chip").getBoundingClientRect().left - (line + 1);
    return Math.abs(left - 10) < 1 && Math.abs(right - 10) < 1;
  }, { timeout: 5_000 });
  const background = (selector) => mw.$eval(selector, (e) => getComputedStyle(e).backgroundColor);
  const myChip = '.section:not(.mobile-box) [data-pn-printer="c5p"] .chip';
  if (await background(myChip) !== "rgb(228, 241, 238)") throw new Error(`my chip: ${await background(myChip)}`);

  // 2. Selecting it shows every profile and turns the button into ours.
  // MakerWorld's "All" is selected underneath to show every profile: never on screen.
  await mw.evaluate(() => {
    window.allPainted = false;
    const all = document.querySelector(".section:not(.mobile-box) .swiper-slide .chip");
    const check = () => {
      if (all.classList.contains("selected")) window.allPainted = true;
      window.allWatch = requestAnimationFrame(check);
    };
    check();
  });
  await mw.click('.section:not(.mobile-box) [data-pn-printer="c5p"] .chip');
  await mw.waitForFunction(() => document.querySelector(".section:not(.mobile-box) .primaryButton span").textContent === "Download for Creator 5 Pro");
  await new Promise((r) => setTimeout(r, 300));
  if (await mw.evaluate(() => { cancelAnimationFrame(window.allWatch); return window.allPainted; })) throw new Error("\"All\" was seen selected");
  // The chip in PrintNomad's colours while it is selected.
  await mw.waitForFunction(() => document.querySelector('.section:not(.mobile-box) [data-pn-printer="c5p"] .chip').classList.contains("selected"));
  if (await background(myChip) !== "rgb(46, 116, 102)") throw new Error(`selected chip: ${await background(myChip)}`);
  // MakerWorld's button keeps its colour.
  if (await background(".section:not(.mobile-box) .primaryButton") === "rgb(46, 116, 102)") throw new Error("the button changed colour");
  const selected = await mw.$$eval(".section:not(.mobile-box) .chip.selected", (c) => c.map((x) => x.textContent));
  if (selected.join() !== "Creator 5 Pro") throw new Error(`selected chips: ${selected}`);
  // "All" was clicked once (one route change), not once per copy of the section.
  const clicks = await mw.evaluate(() => window.chipClicks);
  if (clicks !== 1) throw new Error(`MakerWorld's chips were clicked ${clicks} times`);

  // 3. The menu offers it too.
  await mw.click(".section:not(.mobile-box) .icon-box");
  await mw.waitForSelector("[data-pn-item]");
  const item = await mw.$eval("[data-pn-item]", (e) => e.textContent.trim());
  if (item !== "Download for Creator 5 Pro") throw new Error(`menu item: ${item}`);
  const order = await mw.$$eval(".MuiPopper-root .list > *", (items) => items.map((i) => i.textContent.trim()));
  if (order.join("|") !== "Download for Creator 5 Pro|Download 3MF|Download STL/CAD Files i") throw new Error(`menu: ${order}`);
  await mw.click(".section:not(.mobile-box) .icon-box"); // close it

  // 4. The button captures MakerWorld's download (through its menu the first time,
  //    then its button), converts it and saves only the result; MakerWorld's stored
  //    download preference is left as it was.
  const convertOnce = async (n) => {
    // MakerWorld's menu must not flash while PrintNomad uses it.
    await mw.evaluate(() => {
      window.menuSeen = false;
      new MutationObserver(() => {
        const menu = document.querySelector(".MuiPopper-root");
        if (menu && getComputedStyle(menu).clipPath === "none") window.menuSeen = true;
      }).observe(document.body, { childList: true });
    });
    await mw.click(".section:not(.mobile-box) .primaryButton");
    // A spinner while it works.
    await mw.waitForSelector(".section:not(.mobile-box) .primaryButton [data-pn-loading]", { timeout: 10_000 });
    // MakerWorld rewrites the label meanwhile: it must not be visible.
    const flashed = await mw.evaluate(() => {
      const span = document.querySelector(".section:not(.mobile-box) .primaryButton span");
      span.textContent = "Download 3MF";
      return getComputedStyle(span).visibility;
    });
    if (flashed !== "hidden") throw new Error("MakerWorld's label would flash on the button");
    await mw.waitForFunction(() => /Saved|Could not|Error/.test(document.querySelector(".section:not(.mobile-box) .primaryButton span").textContent),
      { timeout: 120_000 });
    const status = await label();
    if (status !== "Saved ✓") throw new Error(`status: ${status}`);
    if (await mw.evaluate(() => window.menuSeen)) throw new Error("MakerWorld's menu was visible during the conversion");
    if (await mw.evaluate(() => "bbHiding" in document.documentElement.dataset)) throw new Error("menus still hidden");
    await mw.waitForFunction(() => document.querySelector(".section:not(.mobile-box) .primaryButton span").textContent === "Download for Creator 5 Pro", { timeout: 10_000 });
    const complete = (await options.evaluate(() => chrome.downloads.search({}))).filter((d) => d.state === "complete");
    if (complete.length !== n) throw new Error(`${complete.length} downloads after ${n} conversion(s): the original must not be saved`);
    const model = execFileSync("python3", ["-c",
      "import json,sys,zipfile; print(json.loads(zipfile.ZipFile(sys.argv[1]).read('Metadata/project_settings.config'))['printer_model'])",
      complete[0].filename]).toString().trim();
    if (model !== "Flashforge Creator 5 Pro") throw new Error(`the saved file is for ${model}, not the converted project`);

  };
  await convertOnce(1);
  await convertOnce(2);
  // After a route change the button is "Open in Bambu Studio" again: it must not be pressed.
  await mw.evaluate(() => window.routeChange());
  await convertOnce(3);
  // A click that starts nothing is retried, without waiting for a long timeout.
  await mw.evaluate(() => { window.ignoredClicks = 1; });
  await convertOnce(4);
  // A menu that leaves out the action the button already does costs no long wait.
  await mw.evaluate(() => { window.menuOmits3mf = true; });
  const omitted = Date.now();
  await convertOnce(5);
  // 5 s of that is "Saved" staying on the button; waiting for the whole menu timeout adds 4 more.
  if (Date.now() - omitted > 7_000) throw new Error(`menu without 3MF took ${Date.now() - omitted} ms`);
  await mw.evaluate(() => { window.menuOmits3mf = false; });
  // Status and spinner stay in the same place while the status changes.
  slowFile = true;
  await mw.evaluate(() => {
    window.statusLog = [];
    const button = document.querySelector(".section:not(.mobile-box) .primaryButton");
    const note = () => {
      const layer = button.querySelector("[data-pn-loading]");
      if (!layer) return;
      const box = layer.getBoundingClientRect();
      window.statusLog.push({ status: layer.dataset.pnStatus, place: `${box.left},${box.top},${box.width},${getComputedStyle(layer).paddingLeft}` });
    };
    new MutationObserver(note).observe(button, { attributes: true, subtree: true, attributeFilter: ["data-pn-status"] });
  });
  await mw.click(".section:not(.mobile-box) .primaryButton");
  await mw.waitForFunction(() => /Saved/.test(document.querySelector(".section:not(.mobile-box) .primaryButton span").textContent), { timeout: 120_000 });
  const statusLog = await mw.evaluate(() => window.statusLog);
  const statuses = [...new Set(statusLog.map((e) => e.status))].join("|");
  if (statuses !== "Downloading…|Converting…") throw new Error(`statuses: ${statuses}`);
  if (new Set(statusLog.map((e) => e.place)).size !== 1) throw new Error(`the status moved: ${JSON.stringify(statusLog)}`);
  slowFile = false;
  await mw.waitForFunction(() => document.querySelector(".section:not(.mobile-box) .primaryButton span").textContent === "Download for Creator 5 Pro", { timeout: 10_000 });
  if (await mw.evaluate(() => window.openedInStudio)) throw new Error("MakerWorld's own action ran");
  if (await mw.evaluate(() => localStorage.getItem("model_operate_last_key")) !== null) {
    throw new Error("MakerWorld's stored download preference was changed");
  }

  // "All" can be chosen again, and looks selected, though it was selected underneath all along.
  await mw.click(".section:not(.mobile-box) .swiper-slide:first-child .chip");
  await mw.waitForFunction(() => document.querySelector(".section:not(.mobile-box) .primaryButton span").textContent === "Open in Bambu Studio", { timeout: 10_000 });
  await new Promise((r) => setTimeout(r, 100));
  const afterAll = await mw.$$eval(".section:not(.mobile-box) .chip.selected", (c) => c.map((x) => x.textContent));
  if (afterAll.join() !== "All") throw new Error(`selected after clicking All: ${afterAll}`);
  await mw.click('.section:not(.mobile-box) [data-pn-printer="c5p"] .chip');
  await mw.waitForFunction(() => document.querySelector(".section:not(.mobile-box) .primaryButton span").textContent === "Download for Creator 5 Pro", { timeout: 10_000 });
  // 5. A native chip gives MakerWorld its button back.
  await mw.click(".section:not(.mobile-box) .swiper-slide:last-child .chip");
  await mw.waitForFunction(() => document.querySelector(".section:not(.mobile-box) .primaryButton span").textContent === "Open in Bambu Studio", { timeout: 10_000 });
  // 6. A project with more colours on a plate than extruders: converted without asking.
  projectBytes = readFileSync(painted);
  await mw.click('.section:not(.mobile-box) [data-pn-printer="c5p"] .chip');
  await mw.click(".section:not(.mobile-box) .primaryButton");
  await mw.waitForFunction(() => /Saved|Could not/.test(document.querySelector(".section:not(.mobile-box) .primaryButton span").textContent),
    { timeout: 120_000 });
  if (await label() !== "Saved ✓ · check colours") throw new Error(`too many colours: ${await label()}`);
  if (await mw.evaluate(() => document.querySelector("[data-pn-modal]"))) throw new Error("a modal opened");
  const all = (await options.evaluate(() => chrome.downloads.search({}))).filter((d) => d.state === "complete");
  if (all.length !== 7) throw new Error(`${all.length} downloads after the last conversion`);
  console.log("OK: chip, button, menu, capture, conversion, restore and too many colours");

  // 7. A damaged project: the code on the button, the panel, and the report sent in one click.
  projectBytes = Buffer.from("not a zip");
  await mw.waitForFunction(() => document.querySelector(".section:not(.mobile-box) .primaryButton span").textContent === "Download for Creator 5 Pro", { timeout: 30_000 });
  await mw.click(".section:not(.mobile-box) .primaryButton");
  const inModal = (field) => `document.querySelector("[data-pn-modal]")?.shadowRoot?.querySelector('[data-field="${field}"]')`;
  await mw.waitForFunction(inModal("send"), { timeout: 120_000 });
  if (await label() !== "Error PN102") throw new Error(`button after a damaged file: ${await label()}`);
  await mw.evaluate(`Object.assign(${inModal("comment")}, { value: "from the test" })`);
  // An address that is not one stops the send; a good one goes with it, but not in the report text.
  await mw.evaluate(`Object.assign(${inModal("contact")}, { value: "a@b" })`);
  await mw.evaluate(`${inModal("send")}.click()`);
  await mw.waitForFunction(`${inModal("send-result")}.textContent.includes("email")`);
  if (reports.length) throw new Error("sent with an invalid email");
  await mw.evaluate(`Object.assign(${inModal("contact")}, { value: "tester@example.com" })`);
  await mw.evaluate(`${inModal("send")}.click()`);
  await mw.waitForFunction(`${inModal("send-result")}.textContent.includes("thank you")`, { timeout: 30_000 });
  const [sent] = reports;
  if (reports.length !== 1 || sent.code !== "PN102" || sent.comment !== "from the test" || sent.contact !== "tester@example.com" || sent.report.includes("tester@") || !sent.report.includes("PN102")
    || !sent.origin?.startsWith("chrome-extension://")) {
    throw new Error(`report received: ${JSON.stringify(reports)}`);
  }
  await mw.evaluate(`${inModal("close")}.click()`);
  console.log("OK: damaged project shows its code and the report is sent with one click");

  // 8. The message says what happened: sign-in only when MakerWorld refuses the download.
  const failure = async (prepare) => {
    await mw.waitForFunction(() => document.querySelector(".section:not(.mobile-box) .primaryButton span").textContent === "Download for Creator 5 Pro", { timeout: 30_000 });
    await prepare();
    await mw.click(".section:not(.mobile-box) .primaryButton");
    await mw.waitForFunction(inModal("close"), { timeout: 60_000 });
    const text = await mw.evaluate(() => document.querySelector("[data-pn-modal]").shadowRoot.textContent);
    await mw.evaluate(`${inModal("close")}.click()`);
    return text;
  };
  f3mfStatus = 401;
  const refused = await failure(async () => {});
  f3mfStatus = 200;
  if (!refused.includes("signed in")) throw new Error(`refused download: ${refused}`);
  const ignored = await failure(() => mw.evaluate(() => { window.ignoredClicks = 2; }));
  if (!ignored.includes("did not start") || ignored.includes("signed in")) throw new Error(`download not started: ${ignored}`);
  console.log("OK: a refused download asks to sign in, one that never started does not");

  // 9. A printer MakerWorld lists goes first, keeps MakerWorld's own button and is not converted.
  const carousel = () => mw.$$eval(".section:not(.mobile-box) .swiper-slide", (s) => s.map((x) => x.textContent.trim()).join(","));
  const setPrinters = (list) => options.evaluate((printers) => chrome.storage.sync.set({ printers }), list);
  const c5p = { id: "c5p", slicer: "flashstudio", printer: "Flashforge Creator 5 Pro 0.4 nozzle", slicerAuto: true };
  await mw.waitForFunction(() => document.querySelector(".section:not(.mobile-box) .primaryButton span").textContent === "Download for Creator 5 Pro", { timeout: 30_000 });
  await setPrinters([c5p, { id: "p1s", slicer: "flashstudio", printer: "P1S", slicerAuto: true }]);
  await mw.waitForFunction(() => document.querySelector(".section:not(.mobile-box) .swiper-slide:nth-child(2)").textContent.trim() === "P1S", { timeout: 10_000 });
  if (await carousel() !== "All,P1S,Creator 5 Pro,,A1 mini") throw new Error(`order: ${await carousel()}`);
  await mw.click(".section:not(.mobile-box) .swiper-slide:nth-child(2) .chip");
  await mw.waitForFunction(() => document.querySelector(".section:not(.mobile-box) .primaryButton span").textContent !== "Download for Creator 5 Pro", { timeout: 10_000 });
  await mw.click(".section:not(.mobile-box) .primaryButton");
  await new Promise((r) => setTimeout(r, 500));
  if (await mw.$(".section:not(.mobile-box) .primaryButton [data-pn-loading]")) throw new Error("a printer MakerWorld lists was converted");
  // A printer removed from My printers takes its chip and the divider with it.
  await setPrinters([]);
  await mw.waitForFunction(() => !document.querySelector("[data-pn-divider], [data-pn-printer]"), { timeout: 10_000 });
  console.log("OK: printers MakerWorld lists go first and keep its button; divider and chips follow My printers");

  // 10. Printers as a filter menu: ours in it, the gallery untouched.
  projectBytes = readFileSync(project);
  const shown = ".section:not(.mobile-box)";
  const until = (text) => mw.waitForFunction((s, wanted) => document.querySelector(`${s} .primaryButton span`).textContent === wanted,
    { timeout: 120_000 }, shown, text);
  await mw.goto(`${ORIGIN}/filter`);
  await setPrinters([c5p]);
  const filterButton = `${shown} button[aria-expanded]`;
  const rowChip = '.filter-menu-wrap [data-pn-printer="c5p"]';
  await mw.waitForSelector(filterButton);
  await mw.waitForFunction(() => document.querySelector("iframe[src*='bridge.html']"));
  await new Promise((r) => setTimeout(r, 1_000)); // the printers are loaded
  const menuTexts = () => mw.$$eval(".filter-menu-wrap button", (b) => b.map((x) => x.textContent).join());
  await mw.click(filterButton);
  await mw.waitForSelector(rowChip, { timeout: 30_000 });
  if (await menuTexts() !== "All Printers,Creator 5 Pro,P1S,A1,A1 mini") throw new Error(`filter menu: ${await menuTexts()}`);
  await mw.click(rowChip);
  await until("Download for Creator 5 Pro");
  if (await mw.$eval(rowChip, (e) => e.ariaPressed) !== "true") throw new Error("row chip not selected");
  if (await mw.$$eval(".filter-menu-wrap .selected", (b) => b.map((x) => x.textContent).join()) !== "Creator 5 Pro,P1S,A1") throw new Error("selection in the filter menu");
  // Closed and opened again (MakerWorld makes a new menu), it is still selected.
  await mw.click(filterButton);
  await mw.waitForFunction(() => !document.querySelector(".filter-menu-wrap"));
  if (await mw.$eval(filterButton, (b) => b.dataset.pnFilter) !== "Creator 5 Pro") throw new Error("the filter's button does not say the printer");
  await mw.click(filterButton);
  await mw.waitForSelector(`${rowChip}.selected`);
  const before = (await options.evaluate(() => chrome.downloads.search({}))).filter((d) => d.state === "complete").length;
  await mw.click(`${shown} .primaryButton`);
  await until("Saved ✓");
  await until("Download for Creator 5 Pro");
  const after = (await options.evaluate(() => chrome.downloads.search({}))).filter((d) => d.state === "complete").length;
  if (after !== before + 1) throw new Error(`${after - before} files saved from the filter layout`);
  // A second click gives MakerWorld its button back; so does "All printers".
  await mw.click(rowChip);
  await until("Open in Bambu Studio");
  await mw.click(rowChip);
  await until("Download for Creator 5 Pro");
  await mw.click(".filter-menu-wrap button:first-child");
  await until("Open in Bambu Studio");
  if (await mw.$(`${rowChip}.selected`)) throw new Error("still selected after All printers");
  if (await mw.$eval(".gallery", (g) => g.querySelectorAll(".swiper-slide").length !== 3 || !!g.querySelector("[data-pn-printer], [data-pn-divider], [data-pn-mine]"))) {
    throw new Error("the photo gallery was changed");
  }
  await setPrinters([]);
  await mw.waitForFunction(() => !document.querySelector("[data-pn-printer]"), { timeout: 10_000 });
  console.log("OK: printers as a filter menu: ours in it, conversion, gallery untouched");
} finally {
  await browser.close();
  server.close();
}
if (errors.length) {
  console.error("page errors:", errors);
  process.exit(1);
}
