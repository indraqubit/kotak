// Chromium via CDP. Port 9222 hanya bisa dibuka oleh user 'kotak' (iptables di entrypoint).

import { chromium } from "playwright-core";
import { truncate } from "./text.js";

const CDP_URL = "http://127.0.0.1:9222";
const MAX_ELEMENTS = 200;
const LABEL_CHARS = 80;

let browser = null;
let activePage = null;

export async function getPage() {
  if (!browser || !browser.isConnected()) {
    browser = await chromium.connectOverCDP(CDP_URL);
    activePage = null;
  }
  if (!activePage || activePage.isClosed()) {
    const ctx = browser.contexts()[0] ?? (await browser.newContext());
    const pages = ctx.pages();
    activePage = pages.length ? pages[pages.length - 1] : await ctx.newPage();
    await activePage.bringToFront().catch(() => {});
  }
  return activePage;
}

export async function newTab() {
  const page = await getPage();
  activePage = await page.context().newPage();
  return activePage;
}

export async function switchTab(index) {
  const page = await getPage();
  const target = page.context().pages()[index];
  if (!target) throw new Error(`Tab ${index} tidak ada.`);
  await target.bringToFront();
  activePage = target;
  return target;
}

export async function listTabs() {
  const page = await getPage();
  return Promise.all(page.context().pages().map(async (p, i) => `[${i}] ${await p.title()} — ${p.url()}`));
}

export function locatorFor(page, { ref, selector, text }) {
  if (ref) return page.locator(`[data-kotak="${String(ref).replace(/"/g, "")}"]`).first();
  if (selector) return page.locator(selector).first();
  if (text) return page.getByText(text, { exact: false }).first();
  throw new Error("Isi salah satu: ref, selector, atau text.");
}

export async function readPage(page, maxChars) {
  const elements = await page.evaluate(({ maxElements, labelChars }) => {
    document.querySelectorAll("[data-kotak]").forEach((el) => el.removeAttribute("data-kotak"));
    const out = [];
    let i = 0;
    const q = 'a[href],button,input,select,textarea,[role=button],[role=link],[contenteditable=true]';
    for (const el of document.querySelectorAll(q)) {
      if (i >= maxElements) break;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const id = String(++i);
      el.setAttribute("data-kotak", id);
      const val = el.type === "password" ? "" : el.value;
      const label = (el.innerText || val || el.getAttribute("aria-label") ||
        el.getAttribute("placeholder") || el.getAttribute("name") || el.getAttribute("title") || "")
        .trim().replace(/\s+/g, " ").slice(0, labelChars);
      const type = el.getAttribute("type") ? ` type=${el.getAttribute("type")}` : "";
      out.push(`[${id}] <${el.tagName.toLowerCase()}${type}> ${label}`);
    }
    return out;
  }, { maxElements: MAX_ELEMENTS, labelChars: LABEL_CHARS });
  const body = await page.evaluate(() => document.body?.innerText || "");
  return [
    `Judul: ${await page.title()}`,
    `URL: ${page.url()}`,
    "",
    "== Teks halaman ==",
    truncate(body.replace(/\n{3,}/g, "\n\n"), maxChars),
    "",
    "== Elemen interaktif (pakai nomor sebagai ref) ==",
    elements.join("\n") || "(tidak ada)",
  ].join("\n");
}
