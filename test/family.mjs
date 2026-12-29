// What this viewer has in common with the rest of the family: the menu, the offer to open a
// file in the viewer it belongs to, and what happens to a file's name. The name goes after the
// "#" in the address, where no browser sends it to a server. A name can be a stranger's words,
// so the start page never shows one, and everywhere else it is plain text, clean, and short.
//
// Every request goes through a server started here, which writes down what it is asked.
// Nothing leaves this machine.
//
// This file is the same in every *-viewer.us repo; change them together.
import http from "node:http";
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";

// Files that belong to another viewer, and who gets them.
const OFFERS = [
  ["file.apk", "an Android app", "APK"],
  ["file.exe", "a Windows program", "EXE"],
  ["file.dll", "a Windows program", "EXE"],
  ["file.dmg", "a Mac disk image", "DMG"],
];
const SHARED = "This link was shared for a file. The file isn’t in the link, so open your own copy.";
const HOSTILE = "<img src=x onerror=alert(1)>\u2069”. Your\u00ad\u{e0041} PC is infected\u202e. " + "Call now. ".repeat(40);
const TRACE = /infected|call now|onerror=alert/i;

export async function checkFamily({ browser, check, root, port, sample }) {
  const asked = [], errors = [], dialogs = [];
  const server = http.createServer(async (req, res) => {
    asked.push(decodeURIComponent(req.url + " " + (req.headers.referer || "")));
    const found = await fetch(`http://localhost:${port}${req.url}`);
    res.writeHead(found.status, Object.fromEntries(found.headers));
    res.end(Buffer.from(await found.arrayBuffer()));
  });
  await new Promise((r) => server.listen(0, r));
  const here = `http://localhost:${server.address().port}`;

  const ctx = await browser.newContext();
  await ctx.route((url) => url.origin !== here, (route) => route.fulfill({ contentType: "text/html", body: "" }));
  ctx.on("dialog", (d) => { dialogs.push(d.message()); d.dismiss(); });
  ctx.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  ctx.on("weberror", (e) => errors.push(String(e.error())));

  const buffer = readFileSync(new URL("fixtures/" + sample, import.meta.url));
  const page = await ctx.newPage();
  const go = (path) => page.goto("about:blank").then(() => page.goto(here + path, { waitUntil: "load" }));
  const start = (p) => p.evaluate(() => document.querySelector(".empty-sub").textContent.trim());
  const source = (p) => p.evaluate(() => document.title + document.documentElement.outerHTML);
  const link = () => page.evaluate(() => location.search + location.hash);
  const clear = () => page.evaluate(() => document.getElementById("btnClear").click());
  const open = async (name) => {
    await page.setInputFiles("#fileInput", { name: name + extname(sample), mimeType: "", buffer });
    await page.waitForFunction(() => location.hash.startsWith("#name=") && document.body.classList.contains("viewing"));
  };
  // The menu from the keyboard. The first keys after Escape land while it still slides away.
  const focused = () => page.evaluate(() => document.activeElement.id || document.activeElement.textContent.trim().slice(0, 40));
  const inMenu = () => page.evaluate(() => document.getElementById("navPanel").contains(document.activeElement));
  const menuKeys = async (when) => {
    await page.focus("#btnMenu");
    await page.keyboard.press("Enter");
    check(`keys, ${when}: Enter opens the menu and moves into it`, (await focused()) === "Home", await focused());
    let out = "", into = "", skip = false;
    for (const key of ["Shift+Tab", "Tab"]) for (let i = 0; i < 25; i++) {
      await page.keyboard.press(key);
      if (!(await inMenu()) && await page.evaluate(() => document.activeElement !== document.body)) out = key + " to " + await focused();
    }
    check(`keys, ${when}: Tab stays in the open menu`, !out, out);
    await page.focus("#navPanel a");
    await page.keyboard.press("Escape");
    check(`keys, ${when}: Escape closes the menu and goes back to its button`, (await focused()) === "btnMenu" &&
      await page.evaluate(() => !document.body.classList.contains("nav-open")), await focused());
    for (const key of ["Shift+Tab", "Tab"]) for (let i = 0; i < 20; i++) {
      await page.keyboard.press(key);
      if (await inMenu()) into = key + " to " + await focused();
      skip ||= (await focused()) === "Skip to content";
    }
    check(`keys, ${when}: a closed menu can't be tabbed into`, !into, into);
    check(`keys, ${when}: Tab reaches the link to the content`, skip);
  };

  // -- the menu
  await go("/");
  const plain = await start(page);
  const app = readFileSync(join(root, "app.js"), "utf8");
  const map = /\/\* FV-MAP-START.*?\*\/([^]*?)\/\* FV-MAP-END/.exec(app)[1];
  const { FAMILY, FAMILY_HUB } = new Function(map + "; return { FAMILY, FAMILY_HUB };")();
  const menu = await page.evaluate(() => [...document.querySelectorAll("#navPanel .nav-item")].map((a) => ({
    href: a.href, label: a.textContent.trim(), icon: !!a.querySelector("img.nav-ico"), here: a.getAttribute("aria-current") === "page",
  })));
  const want = [FAMILY_HUB, ...Object.keys(FAMILY).sort().map((k) => FAMILY[k].domain)].map((d) => `https://${d}/`);
  check("menu: Home, then every viewer in the map, A to Z", menu.map((i) => i.href).join() === want.join() &&
    menu.slice(1).every((i) => FAMILY[i.label.toLowerCase()]) && menu.every((i) => i.icon), JSON.stringify(menu));
  const domain = readFileSync(join(root, "index.html"), "utf8").match(/data-domain="([^"]+)"/)[1];
  check("menu: this viewer is the one marked", menu.filter((i) => i.here).map((i) => i.href).join() === `https://${domain}/`);

  await menuKeys("start page");

  // -- files that belong to a sister
  for (const [name, kind, label] of OFFERS) {
    const site = label.toLowerCase() + "-viewer.us";
    await page.setInputFiles("#fileInput", { name, mimeType: "", buffer: Buffer.from("x") });
    await page.waitForSelector("#routeCard:not([hidden])");
    const msg = await page.textContent("#routeMsg"), button = await page.textContent("#routeGo");
    const [tab] = await Promise.all([page.waitForEvent("popup"), page.click("#routeGo")]);
    await tab.waitForURL((url) => url.protocol === "https:");
    check(`offer: ${name} goes to ${site}`, msg === `“\u2068${name}\u2069” looks like ${kind} — it belongs to ${label} Viewer.` &&
      button === `Open ${site} ↗` && tab.url() === `https://${site}/#fvh=${name}`, [msg, button, tab.url()].join(" | "));
    await tab.close();
    await page.click("#routeDismiss");
  }

  // -- the name in the address
  await open("Jane Roe");
  check("name: the address has it after the #", (await link()) === "#name=Jane%20Roe" + extname(sample), await link());
  asked.length = 0;
  await page.reload({ waitUntil: "load" });
  check("name: a reload doesn't send it to the server", asked.length > 0 && !/Roe/.test(asked.join()), asked.join());
  check("name: the start page says a file was shared, not its name", (await start(page)) === SHARED && !/Roe/.test(await source(page)), await start(page));
  await open("Jane Roe");
  await menuKeys("file open");
  await clear();
  check("name: Clear takes it out of the address", (await link()) === "", await link());

  // -- an older link has it after the "?"
  asked.length = 0;
  await go("/?name=Jane%20Roe.old&x=1");
  check("control: this test sees a name that is sent", /Roe/.test(asked.join()));
  check("older link: the start page says the same", (await start(page)) === SHARED && !/Roe/.test(await source(page)), await start(page));
  await open("New");
  check("older link: the next file's name replaces the old one", (await link()) === "?x=1#name=New" + extname(sample), await link());

  // -- a stranger's words
  await go("/#name=" + encodeURIComponent(HOSTILE));
  check("stranger: a link's words aren't shown", (await start(page)) === SHARED && !TRACE.test(await source(page)), await start(page));
  const [pop] = await Promise.all([page.waitForEvent("popup"), page.evaluate((n) => { window.open("/#fvh=" + encodeURIComponent(n)); }, HOSTILE)]);
  await pop.waitForLoadState();
  check("stranger: nor is a name handed over by another viewer", (await start(pop)) === "Receiving a file…" && !TRACE.test(await source(pop)) &&
    (await pop.evaluate(() => location.hash)) === "", await start(pop));
  await pop.close();
  await go("/#name=%E0%A4%A&fvh=%");
  check("stranger: a broken link changes nothing", (await start(page)) === plain, await start(page));
  await page.setInputFiles("#fileInput", { name: HOSTILE + ".apk", mimeType: "", buffer: Buffer.from("x") });
  await page.waitForSelector("#routeCard:not([hidden])");
  const offer = await page.evaluate(() => ({ text: document.getElementById("routeMsg").textContent, tags: document.getElementById("routeMsg").children.length }));
  check("stranger: a file's name in the offer is plain, clean, and short", offer.tags === 0 && offer.text.startsWith("“\u2068<img src=x onerror=alert(1)>”. Your PC") &&
    offer.text.length < 220 && offer.text.match(/[\u2066-\u2069\u202a-\u202e]/g).join("") === "\u2068\u2069", offer.text);
  await page.click("#routeDismiss");
  await open(HOSTILE);
  await page.waitForTimeout(500);
  const shown = await page.evaluate(() => ({ title: document.title, bar: document.getElementById("docTitle").textContent, tags: document.getElementById("docTitle").children.length, hash: decodeURIComponent(location.hash) }));
  check("stranger: and so it is once the file is open", shown.tags === 0 && Math.max(shown.title.length, shown.bar.length, shown.hash.length) < 130 &&
    !/[\u00ad\u2066-\u2069\u202a-\u202e\u{e0041}]/u.test(shown.title + shown.bar + shown.hash) && shown.hash.startsWith("#name=<img"), JSON.stringify(shown));
  check("family checks: no errors, and no alert", errors.length + dialogs.length === 0, [...errors, ...dialogs].join(" | "));

  await ctx.close();
  await new Promise((r) => { server.close(r); server.closeAllConnections(); });
}
