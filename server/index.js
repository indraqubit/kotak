// kotak: MCP server pribadi yang memberi AI (ChatGPT, Claude, dll.) komputer sendiri.
// Tools: bash, layar (screenshot/klik/ketik), file, dan kontrol Chrome via CDP.

import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { chromium } from "playwright-core";

const execFileP = promisify(execFile);

const SECRET = process.env.MCP_SECRET || "";
if (SECRET.length < 24) {
  console.error("MCP_SECRET wajib diisi (minimal 24 karakter). Jalankan setup.sh.");
  process.exit(1);
}

const HOME = "/home/agent";
const PORT = Number(process.env.PORT || 8080);
const MAX_OUT = 30000;
const env = { ...process.env, DISPLAY: ":1", HOME };

// ---------- helpers ----------
const ok = (s) => ({ content: [{ type: "text", text: s }] });
const fail = (e) => ({ isError: true, content: [{ type: "text", text: `Error: ${e?.message || e}` }] });
const truncate = (s, n = MAX_OUT) =>
  s.length > n ? s.slice(0, n) + `\n…[dipotong, ${s.length - n} karakter lagi]` : s;
const resolvePath = (p) => path.resolve(HOME, p);
const safe = (fn) => async (args) => {
  try { return await fn(args); } catch (e) { return fail(e); }
};

const xdo = (...args) => execFileP("xdotool", args.map(String), { env });

async function screenshotB64() {
  const { stdout } = await execFileP("import", ["-window", "root", "png:-"], {
    env, encoding: "buffer", maxBuffer: 50 * 1024 * 1024,
  });
  return stdout.toString("base64");
}

function runBash(command, timeoutSec) {
  return new Promise((resolve) => {
    const child = spawn("bash", ["-lc", command], { cwd: HOME, env, detached: true });
    let out = "";
    const onData = (d) => { if (out.length < MAX_OUT * 2) out += d.toString(); };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, "SIGKILL"); } catch {}
    }, timeoutSec * 1000);
    // 'exit' (bukan 'close') supaya proses background (nohup ... &) tidak bikin tool nyangkut.
    child.on("exit", (code) => {
      clearTimeout(timer);
      setTimeout(() => resolve({ code, out, timedOut }), 150);
    });
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: -1, out: String(e), timedOut }); });
  });
}

// ---------- Chrome via CDP ----------
let browser = null;
let activePage = null;
async function getPage() {
  if (!browser || !browser.isConnected()) {
    browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
    activePage = null;
  }
  if (activePage && !activePage.isClosed()) return activePage;
  const ctx = browser.contexts()[0] ?? (await browser.newContext());
  const pages = ctx.pages();
  activePage = pages.length ? pages[pages.length - 1] : await ctx.newPage();
  await activePage.bringToFront().catch(() => {});
  return activePage;
}

function locatorFor(page, { ref, selector, text }) {
  if (ref) return page.locator(`[data-kotak="${String(ref).replace(/"/g, "")}"]`).first();
  if (selector) return page.locator(selector).first();
  if (text) return page.getByText(text, { exact: false }).first();
  throw new Error("Isi salah satu: ref, selector, atau text.");
}

async function readPage(page, maxChars) {
  const elements = await page.evaluate(() => {
    document.querySelectorAll("[data-kotak]").forEach((el) => el.removeAttribute("data-kotak"));
    const out = [];
    let i = 0;
    const q = 'a[href],button,input,select,textarea,[role=button],[role=link],[contenteditable=true]';
    for (const el of document.querySelectorAll(q)) {
      if (i >= 200) break;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const id = String(++i);
      el.setAttribute("data-kotak", id);
      const val = el.type === "password" ? "" : el.value;
      const label = (el.innerText || val || el.getAttribute("aria-label") ||
        el.getAttribute("placeholder") || el.getAttribute("name") || el.getAttribute("title") || "")
        .trim().replace(/\s+/g, " ").slice(0, 80);
      const type = el.getAttribute("type") ? ` type=${el.getAttribute("type")}` : "";
      out.push(`[${id}] <${el.tagName.toLowerCase()}${type}> ${label}`);
    }
    return out;
  });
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

// ---------- MCP server ----------
function makeServer() {
  const server = new McpServer(
    { name: "kotak", version: "1.0.0" },
    {
      instructions:
        "kotak adalah komputer Linux (Debian) milik pengguna: desktop 1280x800, Chromium yang tetap login, " +
        "terminal, dan folder ~/files yang persisten. Untuk web, utamakan browser_* (hemat dan presisi); " +
        "pakai screenshot + mouse/keyboard hanya untuk aplikasi desktop atau halaman yang sulit. " +
        "Simpan hasil kerja di ~/files.",
    }
  );

  server.tool(
    "bash",
    "Jalankan perintah bash di komputer (cwd: /home/agent, user 'agent' punya sudo). " +
      "Untuk proses lama/background: nohup cmd > log.txt 2>&1 &",
    { command: z.string(), timeout_sec: z.number().int().min(1).max(600).optional() },
    safe(async ({ command, timeout_sec }) => {
      const { code, out, timedOut } = await runBash(command, timeout_sec ?? 120);
      const head = timedOut ? `[timeout setelah ${timeout_sec ?? 120} detik]` : `[exit ${code}]`;
      return ok(`${head}\n${truncate(out) || "(tanpa output)"}`);
    })
  );

  server.tool(
    "screenshot",
    "Ambil screenshot seluruh layar (1280x800). Koordinat di gambar = koordinat untuk mouse_click.",
    {},
    safe(async () => ({ content: [{ type: "image", data: await screenshotB64(), mimeType: "image/png" }] }))
  );

  server.tool(
    "mouse_click",
    "Klik di koordinat layar.",
    {
      x: z.number().int(), y: z.number().int(),
      button: z.enum(["left", "right", "middle"]).optional(),
      double: z.boolean().optional(),
    },
    safe(async ({ x, y, button, double }) => {
      const b = { left: 1, middle: 2, right: 3 }[button ?? "left"];
      await xdo("mousemove", x, y);
      if (double) await xdo("click", "--repeat", 2, "--delay", 100, b);
      else await xdo("click", b);
      return ok(`Klik ${button ?? "left"}${double ? " (dobel)" : ""} di (${x}, ${y}).`);
    })
  );

  server.tool(
    "scroll",
    "Scroll di posisi layar tertentu (atau posisi mouse sekarang).",
    {
      direction: z.enum(["up", "down", "left", "right"]),
      amount: z.number().int().min(1).max(30).optional(),
      x: z.number().int().optional(), y: z.number().int().optional(),
    },
    safe(async ({ direction, amount, x, y }) => {
      if (x !== undefined && y !== undefined) await xdo("mousemove", x, y);
      const b = { up: 4, down: 5, left: 6, right: 7 }[direction];
      await xdo("click", "--repeat", amount ?? 5, "--delay", 30, b);
      return ok(`Scroll ${direction} ${amount ?? 5}x.`);
    })
  );

  server.tool(
    "type_text",
    "Ketik teks di elemen yang sedang fokus.",
    { text: z.string() },
    safe(async ({ text }) => {
      await xdo("type", "--delay", 15, "--", text);
      return ok(`Diketik ${text.length} karakter.`);
    })
  );

  server.tool(
    "key",
    "Tekan tombol/kombinasi, format xdotool. Contoh: Return, Escape, ctrl+l, ctrl+shift+t, alt+Tab.",
    { keys: z.string() },
    safe(async ({ keys }) => {
      await xdo("key", "--", ...keys.split(/\s+/).filter(Boolean));
      return ok(`Tekan: ${keys}`);
    })
  );

  server.tool(
    "read_file",
    "Baca file teks (path relatif ke /home/agent atau absolut).",
    { path: z.string() },
    safe(async ({ path: p }) => ok(truncate(await fs.readFile(resolvePath(p), "utf8"))))
  );

  server.tool(
    "write_file",
    "Tulis file teks (folder dibuat otomatis). Timpa kalau sudah ada.",
    { path: z.string(), content: z.string() },
    safe(async ({ path: p, content }) => {
      const full = resolvePath(p);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, content, "utf8");
      return ok(`Tersimpan: ${full} (${Buffer.byteLength(content)} byte)`);
    })
  );

  server.tool(
    "list_dir",
    "Lihat isi folder.",
    { path: z.string().optional() },
    safe(async ({ path: p }) => {
      const full = resolvePath(p ?? "files");
      const items = await fs.readdir(full, { withFileTypes: true });
      const lines = await Promise.all(items.map(async (d) => {
        if (d.isDirectory()) return `${d.name}/`;
        const st = await fs.stat(path.join(full, d.name)).catch(() => null);
        return `${d.name}  (${st ? st.size : "?"} byte)`;
      }));
      return ok(`${full}\n${lines.join("\n") || "(kosong)"}`);
    })
  );

  server.tool(
    "browser_navigate",
    "Buka URL di Chromium (tab aktif). Login-nya tetap tersimpan antar sesi.",
    { url: z.string(), new_tab: z.boolean().optional() },
    safe(async ({ url, new_tab }) => {
      let page = await getPage();
      if (new_tab) {
        page = await page.context().newPage();
        activePage = page;
      }
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
      return ok(`Terbuka: ${await page.title()}\n${page.url()}`);
    })
  );

  server.tool(
    "browser_read",
    "Baca halaman aktif sebagai teks + daftar elemen interaktif bernomor (ref) untuk browser_click/browser_fill.",
    { max_chars: z.number().int().min(1000).max(60000).optional() },
    safe(async ({ max_chars }) => ok(await readPage(await getPage(), max_chars ?? 15000)))
  );

  server.tool(
    "browser_click",
    "Klik elemen di halaman. Pakai ref dari browser_read (paling andal), atau CSS selector, atau teks.",
    { ref: z.string().optional(), selector: z.string().optional(), text: z.string().optional() },
    safe(async (a) => {
      const page = await getPage();
      await locatorFor(page, a).click({ timeout: 15000 });
      await page.waitForLoadState("domcontentloaded", { timeout: 15000 }).catch(() => {});
      return ok(`Diklik. Sekarang di: ${await page.title()} (${page.url()})`);
    })
  );

  server.tool(
    "browser_fill",
    "Isi input/textarea. Opsional tekan Enter setelahnya.",
    {
      value: z.string(),
      ref: z.string().optional(), selector: z.string().optional(), text: z.string().optional(),
      submit: z.boolean().optional(),
    },
    safe(async ({ value, submit, ...a }) => {
      const page = await getPage();
      const loc = locatorFor(page, a);
      await loc.fill(value, { timeout: 15000 });
      if (submit) await loc.press("Enter");
      return ok(`Terisi${submit ? " + Enter" : ""}.`);
    })
  );

  server.tool(
    "browser_tabs",
    "Lihat semua tab, atau pindah ke tab tertentu (index).",
    { switch_to: z.number().int().min(0).optional() },
    safe(async ({ switch_to }) => {
      const page = await getPage();
      const pages = page.context().pages();
      if (switch_to !== undefined) {
        const target = pages[switch_to];
        if (!target) throw new Error(`Tab ${switch_to} tidak ada.`);
        await target.bringToFront();
        activePage = target;
        return ok(`Pindah ke tab ${switch_to}: ${await target.title()} (${target.url()})`);
      }
      const list = await Promise.all(pages.map(async (p, i) => `[${i}] ${await p.title()} — ${p.url()}`));
      return ok(list.join("\n"));
    })
  );

  server.tool(
    "browser_eval",
    "Jalankan JavaScript di halaman aktif dan kembalikan hasilnya (JSON).",
    { js: z.string() },
    safe(async ({ js }) => {
      const page = await getPage();
      const result = await page.evaluate(js);
      return ok(truncate(JSON.stringify(result, null, 2) ?? "undefined"));
    })
  );

  return server;
}

// ---------- HTTP ----------
const app = express();
app.use(express.json({ limit: "20mb" }));

function secretOk(s) {
  const a = Buffer.from(String(s));
  const b = Buffer.from(SECRET);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.post("/mcp/:secret", async (req, res) => {
  if (!secretOk(req.params.secret)) return res.status(404).end();
  try {
    const server = makeServer();
    // enableJsonResponse: balas JSON biasa, bukan SSE. Wajib untuk Cloudflare Quick Tunnel
    // (tidak mendukung SSE), dan lebih awet di proxy lain.
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
    }
  }
});

app.all("/mcp/:secret", (req, res) => {
  if (!secretOk(req.params.secret)) return res.status(404).end();
  res.status(405).set("Allow", "POST").end();
});

app.get("/health", (_req, res) => res.json({ ok: true }));

app.listen(PORT, "0.0.0.0", () => console.log(`kotak MCP siap di :${PORT}`));
