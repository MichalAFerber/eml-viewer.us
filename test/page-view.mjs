// What the analytics server receives. Opens the site under its real name, with its real
// headers and a copy of Plausible's real script (https://plausible.tgwab.us/js/script.manual.js
// as of December 27, 2026), and answers every request here, so nothing leaves this machine. The page is opened from a private address, with a
// file name in its own address; then a file with a link inside is opened and links are
// clicked. None of those may reach Plausible.
//
// This file is the same in every *-viewer.us repo; change them together.
import { readFileSync, existsSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { extname, join } from "node:path";

const ANALYTICS = "https://plausible.tgwab.us";
const SCRIPT = readFileSync(new URL("fixtures/plausible-script.manual.min.js", import.meta.url));

// The sample file, test/fixtures/page-view-sample.*, holds this link. It is opened under
// a private name.
const LINK = "https://partner.example/deal?for=jane-roe";
const NAME = "Jane Roe severance offer";
const PRIVATE = /roe|severance|partner|inbox/i;

// `linked`: this viewer turns a link in the file into one the visitor can click.
export async function checkPageView({ browser, check, root, port, sample, linked }) {
  const domain = readFileSync(join(root, "index.html"), "utf8").match(/data-domain="([^"]+)"/)[1];
  const site = "https://" + domain;
  const file = { name: NAME + extname(sample), mimeType: "", buffer: readFileSync(new URL("fixtures/" + sample, import.meta.url)) };
  let events = [];
  const sent = [], errors = [];

  const ctx = await browser.newContext();
  // Plausible's script stays quiet in a driven browser unless this is set.
  await ctx.addInitScript(() => { window.__plausible = true; });
  await ctx.route("**/*", async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === site) {
      const found = url.pathname === "/" || existsSync(join(root, url.pathname));
      const res = await fetch(`http://localhost:${port}${found ? url.pathname : "/404.html"}`);
      return route.fulfill({
        status: found ? 200 : 404,
        headers: Object.fromEntries(res.headers),
        body: Buffer.from(await res.arrayBuffer()),
      });
    }
    if (url.origin === ANALYTICS) {
      sent.push(req.url(), JSON.stringify(await req.allHeaders()), req.postData() || "");
      if (url.pathname === "/api/event") {
        events.push(JSON.parse(req.postData()));
        return route.fulfill({ status: 202, headers: { "access-control-allow-origin": "*" }, body: "ok" });
      }
      if (url.pathname === "/js/script.manual.js") {
        return route.fulfill({ contentType: "application/javascript", body: SCRIPT });
      }
    }
    return route.fulfill({ status: 404, body: "" });
  });

  const page = await ctx.newPage();
  page.on("console", (m) => {
    // the missing page below is meant to be missing
    if (m.type() === "error" && !m.location().url.startsWith(site + "/no/such/page")) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));

  // Until `n` events have arrived, or long enough to say they will not.
  const arrived = async (n) => {
    for (let i = 0; i < 50 && events.length < n; i++) await page.waitForTimeout(100);
  };
  // Hiding the page makes Plausible send how long and how far the visitor read. It is the
  // last thing sent, so anything a click sent is in the list before it.
  const leave = async () => {
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await arrived(2);
  };
  const visit = (e) => ({ n: e.n, u: e.u, d: e.d, ...(e.n === "pageview" ? { r: e.r } : {}) });
  const expectVisit = (what, address, referrer) => {
    const want = [
      { n: "pageview", u: address, d: domain, r: referrer },
      { n: "engagement", u: address, d: domain },
    ];
    check(`page view: ${what}`, isDeepStrictEqual(events.map(visit), want), JSON.stringify(events));
    events = [];
  };

  const shared = `/?name=${encodeURIComponent(file.name)}`;
  const inbox = "https://mail.example/inbox?from=roe";

  await page.goto(site + shared + "#roe", { waitUntil: "load", referer: inbox });
  await arrived(1);
  check("page view: ?name= stays in the address bar", page.url().startsWith(site + shared), page.url());

  await page.setInputFiles("#fileInput", file);
  const opened = await page.waitForFunction(() => document.body.classList.contains("viewing"), null, { timeout: 10000 })
    .then(() => true, () => false);
  check("page view: the sample file opens", opened);
  if (linked) {
    const live = await page.locator(`a[href="${LINK}"]`).first()
      .waitFor({ state: "attached", timeout: 10000 }).then(() => true, () => false);
    check("page view: the link inside the file can be clicked", live);
  }
  await page.evaluate(() => {
    // runs after every other listener, so the page stays here and trackers still see the click
    for (const type of ["click", "auxclick"]) window.addEventListener(type, (e) => e.preventDefault());
    for (const a of document.querySelectorAll("a[href]")) {
      for (const [type, how] of [["click", {}], ["click", { ctrlKey: true }], ["auxclick", { button: 1 }]]) {
        a.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...how }));
      }
    }
  });
  await leave();
  expectVisit("one, without the file name or the full referrer; no clicks", `${site}/`, "https://mail.example");

  await page.goto(`${site}/`, { waitUntil: "load" });
  await arrived(1);
  await leave();
  expectVisit("typed address", `${site}/`, null);

  await page.goto(`${site}/no/such/page${shared.slice(1)}#roe`, { waitUntil: "load", referer: site + shared });
  await arrived(1);
  await leave();
  expectVisit("404 page, from this site", `${site}/no/such/page`, null);

  check("page view: nothing private in any request to the analytics server",
    sent.length > 0 && !sent.some((s) => PRIVATE.test(decodeURIComponent(s))),
    sent.find((s) => PRIVATE.test(decodeURIComponent(s))) || "no request was seen");
  check("page view: nothing refused", errors.length === 0, errors[0]);
  await ctx.close();
}
