// kotak: MCP server pribadi yang memberi AI (ChatGPT, Claude, dll.) komputer sendiri.
// Tools: bash, layar (screenshot/klik/ketik), file, dan kontrol Chrome via CDP.
//
// Pemisahan user di dalam container:
//   kotak   -> server ini (satu-satunya yang boleh ke port DevTools Chromium)
//   agent   -> bash & file (tanpa sudo), desktop
//   browser -> Chromium + profil login (folder 700, tidak bisa dibaca agent)

import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
import crypto from "node:crypto";
import { truncate, untrusted, UNTRUSTED_NOTICE } from "./text.js";
import { runBash, readFile, writeFile, listDir } from "./agent.js";
import { getPage, newTab, switchTab, listTabs, locatorFor, readPage } from "./browser.js";

const execFileP = promisify(execFile);

// Secret ditulis entrypoint ke file yang hanya bisa dibaca user 'kotak' (bukan lewat environment).
const SECRET_FILE = "/run/kotak/secret";
const SECRET = readFileSync(SECRET_FILE, "utf8").trim();

if (SECRET.length < 24) {
  console.error("Secret MCP kurang dari 24 karakter. Jalankan setup.sh.");
  process.exit(1);
}
const PORT = Number(process.env.PORT || 8080);
const BASH_TIMEOUT_SEC = 120;
const PAGE_TIMEOUT_MS = 15000;
const NAV_TIMEOUT_MS = 45000;
const xenv = { ...process.env, DISPLAY: ":1", XAUTHORITY: "/run/kotak-x/Xauthority" };
// Hanya web. file:// diblokir (juga lewat kebijakan Chromium) supaya profil tidak bisa dibuka.
const NAV_PROTOCOLS = new Set(["http:", "https:"]);
const NAV_ALLOWED_EXTRA = new Set(["about:blank"]);

// ---------- helpers ----------
const ok = (s) => ({ content: [{ type: "text", text: s }] });
// Pesan error bisa berisi teks dari halaman/file (mis. error Playwright), jadi ikut ditandai & dipotong.
const ERROR_MAX = 2000;
const fail = (e) => ({
  isError: true,
  content: [{ type: "text", text: `Error:\n${untrusted("error", truncate(String(e?.message || e), ERROR_MAX))}` }],
});
const safe = (fn) => async (args) => {
  try { return await fn(args); } catch (e) { return fail(e); }
};

// Petunjuk untuk client MCP: tool 'destructive' sebaiknya minta persetujuan pengguna.
const READ_ONLY = { readOnlyHint: true };
const READ_ONLY_WEB = { readOnlyHint: true, openWorldHint: true };
const ACTION = { readOnlyHint: false, destructiveHint: false };
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true };
const DESTRUCTIVE_WEB = { readOnlyHint: false, destructiveHint: true, openWorldHint: true };

function checkUrl(url) {
  const u = URL.canParse(url) ? new URL(url) : null;
  if (!u || !(NAV_PROTOCOLS.has(u.protocol) || NAV_ALLOWED_EXTRA.has(u.href))) {
    throw new Error("URL harus diawali http:// atau https://");
  }
  return u.href;
}

const xdo = (...args) => execFileP("xdotool", args.map(String), { env: xenv });

async function screenshotB64() {
  const { stdout } = await execFileP("import", ["-window", "root", "png:-"], {
    env: xenv, encoding: "buffer", maxBuffer: 50 * 1024 * 1024,
  });
  return stdout.toString("base64");
}

// ---------- MCP server ----------
function makeServer() {
  const server = new McpServer(
    { name: "kotak", version: "1.1.0" },
    {
      instructions:
        "kotak adalah komputer Linux (Debian) milik pengguna: desktop 1280x800, Chromium yang tetap login, " +
        "terminal, dan folder ~/files yang persisten. Untuk web, utamakan browser_* (hemat dan presisi); " +
        "pakai screenshot + mouse/keyboard hanya untuk aplikasi desktop atau halaman yang sulit. " +
        "Simpan hasil kerja di ~/files. " + UNTRUSTED_NOTICE,
    }
  );

  server.tool(
    "bash",
    "Jalankan perintah bash di komputer (cwd: /home/agent, user 'agent', tanpa sudo, tanpa akses layar). " +
      "Paket: pakai python3 -m venv / npm. Untuk proses lama/background: nohup cmd > log.txt 2>&1 &",
    { command: z.string(), timeout_sec: z.number().int().min(1).max(600).optional() },
    DESTRUCTIVE_WEB,
    safe(async ({ command, timeout_sec }) => {
      const sec = timeout_sec ?? BASH_TIMEOUT_SEC;
      const { code, out, dropped, timedOut } = await runBash(command, sec);
      const head = timedOut ? `[timeout setelah ${sec} detik]` : `[exit ${code}]`;
      return ok(`${head}\n${untrusted("bash", truncate(out, undefined, dropped) || "(tanpa output)")}`);
    })
  );

  server.tool(
    "screenshot",
    "Ambil screenshot seluruh layar (1280x800). Koordinat di gambar = koordinat untuk mouse_click.",
    {},
    READ_ONLY,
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
    DESTRUCTIVE,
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
    ACTION,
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
    DESTRUCTIVE,
    safe(async ({ text }) => {
      await xdo("type", "--delay", 15, "--", text);
      return ok(`Diketik ${text.length} karakter.`);
    })
  );

  server.tool(
    "key",
    "Tekan tombol/kombinasi, format xdotool. Contoh: Return, Escape, ctrl+l, ctrl+shift+t, alt+Tab.",
    { keys: z.string() },
    DESTRUCTIVE,
    safe(async ({ keys }) => {
      await xdo("key", "--", ...keys.split(/\s+/).filter(Boolean));
      return ok(`Tekan: ${keys}`);
    })
  );

  server.tool(
    "read_file",
    "Baca file teks (path relatif ke /home/agent atau absolut; dibaca sebagai user 'agent').",
    { path: z.string() },
    READ_ONLY,
    safe(async ({ path: p }) => {
      const { out, dropped } = await readFile(p);
      return ok(untrusted("file", truncate(out, undefined, dropped)));
    })
  );

  server.tool(
    "write_file",
    "Tulis file teks (folder dibuat otomatis). Timpa kalau sudah ada.",
    { path: z.string(), content: z.string() },
    DESTRUCTIVE,
    safe(async ({ path: p, content }) => {
      const full = await writeFile(p, content);
      return ok(`Tersimpan: ${full} (${Buffer.byteLength(content)} byte)`);
    })
  );

  server.tool(
    "list_dir",
    "Lihat isi folder.",
    { path: z.string().optional() },
    READ_ONLY,
    safe(async ({ path: p }) => {
      const { full, lines } = await listDir(p ?? "files");
      return ok(`${full}\n${untrusted("file", lines.join("\n") || "(kosong)")}`);
    })
  );

  server.tool(
    "browser_navigate",
    "Buka URL http/https di Chromium (tab aktif). Login-nya tetap tersimpan antar sesi.",
    { url: z.string(), new_tab: z.boolean().optional() },
    { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    safe(async ({ url, new_tab }) => {
      const target = checkUrl(url);
      const page = new_tab ? await newTab() : await getPage();
      await page.goto(target, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
      return ok(`Terbuka:\n${untrusted("web", `${await page.title()}\n${page.url()}`)}`);
    })
  );

  server.tool(
    "browser_read",
    "Baca halaman aktif sebagai teks + daftar elemen interaktif bernomor (ref) untuk browser_click/browser_fill.",
    { max_chars: z.number().int().min(1000).max(60000).optional() },
    READ_ONLY_WEB,
    safe(async ({ max_chars }) => ok(untrusted("web", await readPage(await getPage(), max_chars ?? 15000))))
  );

  server.tool(
    "browser_click",
    "Klik elemen di halaman. Pakai ref dari browser_read (paling andal), atau CSS selector, atau teks.",
    { ref: z.string().optional(), selector: z.string().optional(), text: z.string().optional() },
    DESTRUCTIVE_WEB,
    safe(async (a) => {
      const page = await getPage();
      await locatorFor(page, a).click({ timeout: PAGE_TIMEOUT_MS });
      await page.waitForLoadState("domcontentloaded", { timeout: PAGE_TIMEOUT_MS }).catch(() => {});
      return ok(`Diklik. Sekarang di:\n${untrusted("web", `${await page.title()} (${page.url()})`)}`);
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
    DESTRUCTIVE_WEB,
    safe(async ({ value, submit, ...a }) => {
      const page = await getPage();
      const loc = locatorFor(page, a);
      await loc.fill(value, { timeout: PAGE_TIMEOUT_MS });
      if (submit) await loc.press("Enter");
      return ok(`Terisi${submit ? " + Enter" : ""}.`);
    })
  );

  server.tool(
    "browser_tabs",
    "Lihat semua tab, atau pindah ke tab tertentu (index).",
    { switch_to: z.number().int().min(0).optional() },
    ACTION,
    safe(async ({ switch_to }) => {
      const text = switch_to === undefined
        ? (await listTabs()).join("\n")
        : await switchTab(switch_to).then(async (t) => `Pindah ke tab ${switch_to}: ${await t.title()} (${t.url()})`);
      return ok(untrusted("web", text));
    })
  );

  server.tool(
    "browser_eval",
    "Jalankan JavaScript di halaman aktif dan kembalikan hasilnya (JSON).",
    { js: z.string() },
    DESTRUCTIVE_WEB,
    safe(async ({ js }) => {
      const page = await getPage();
      const result = await page.evaluate(js);
      return ok(untrusted("web", truncate(JSON.stringify(result, null, 2) ?? "undefined")));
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
