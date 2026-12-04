// Semua aksi shell & file dari AI dijalankan sebagai user 'agent' lewat sudo.
// Server MCP sendiri jalan sebagai user 'kotak' (satu-satunya yang boleh ke port DevTools),
// jadi bash tidak bisa membaca profil Chromium (milik user 'browser') maupun memakai CDP.

import { spawn } from "node:child_process";
import path from "node:path";
import { MAX_OUT } from "./text.js";

export const AGENT_HOME = "/home/agent";

// Tanpa DISPLAY: agent tidak punya akses layar (cookie X hanya untuk browser & kotak).
const AGENT_ENV = ["LANG=C.UTF-8", `TZ=${process.env.TZ || "UTC"}`];
const SUDO_AGENT = ["-n", "-u", "agent", "-H", "--", "/usr/bin/env", ...AGENT_ENV];
const FILE_TIMEOUT_SEC = 30;
// 'exit' (bukan 'close') supaya proses background (nohup ... &) tidak bikin tool nyangkut;
// jeda singkat memberi waktu sisa stdout ter-flush.
const FLUSH_MS = 150;
// Cadangan kalau `timeout` di dalam container gagal membunuh proses.
const HARD_STOP_GRACE_MS = 10000;
const KILLED_EXIT = 128 + 9;
// list_dir: nama dipisah NUL (aman untuk nama berisi tab/baris baru); error per-entri (mis. symlink loop)
// diabaikan, tapi folder yang tidak ada tetap error.
const LIST_SCRIPT = 'cd -- "$1" || exit 1; find -L . -mindepth 1 -maxdepth 1 -printf "%f\\0%y\\0%s\\0" 2>/dev/null; exit 0';
const LIST_FIELDS = 3;

export const resolvePath = (p) => path.resolve(AGENT_HOME, p);

// Jalankan argv sebagai 'agent'. `timeout -s KILL` membunuh seluruh process group-nya saat waktu habis.
function runAsAgent(argv, { timeoutSec, input = "", limit = MAX_OUT * 2 }) {
  return new Promise((resolve) => {
    const child = spawn("sudo", [...SUDO_AGENT, "timeout", "-s", "KILL", String(timeoutSec), ...argv], { cwd: "/" });
    const chunks = [];
    let kept = 0;
    let total = 0;
    const collect = (d) => {
      total += d.length;
      if (kept < limit) { chunks.push(d); kept += d.length; }
    };
    // timedOut: `timeout -s KILL` membunuh prosesnya (sudo ikut mati karena sinyal, atau exit 128+9).
    const finish = (code, signal = null, timedOut = false) => {
      clearTimeout(hardStop);
      // dropped = byte yang tidak ditampung sama sekali (di atas `limit`).
      resolve({ code: code ?? signal, out: Buffer.concat(chunks).toString("utf8"), dropped: total - kept, timedOut });
    };
    const hardStop = setTimeout(() => finish(-1, null, true), timeoutSec * 1000 + HARD_STOP_GRACE_MS);
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("exit", (code, signal) =>
      setTimeout(() => finish(code, signal, signal === "SIGKILL" || code === KILLED_EXIT), FLUSH_MS));
    child.on("error", (e) => { chunks.push(Buffer.from(String(e))); finish(-1); });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

async function fileOp(argv, input) {
  const r = await runAsAgent(argv, { timeoutSec: FILE_TIMEOUT_SEC, input });
  if (r.code !== 0) throw new Error(r.out.trim() || `exit ${r.code}`);
  return r;
}

export function runBash(command, timeoutSec) {
  // cd ~ dulu (sudo dijalankan dari /), lalu eval perintah apa adanya di login shell.
  return runAsAgent(["bash", "-lc", 'cd ~ && eval "$1"', "kotak", command], { timeoutSec });
}

export async function readFile(p) {
  return fileOp(["cat", "--", resolvePath(p)]);
}

export async function writeFile(p, content) {
  const full = resolvePath(p);
  await fileOp(["sh", "-c", 'mkdir -p -- "$(dirname -- "$1")" && cat > "$1"', "sh", full], content);
  return full;
}

export async function listDir(p) {
  const full = resolvePath(p);
  // -L: ikuti symlink (folder yang di-link tampil sebagai folder, ukuran = ukuran target).
  const { out } = await fileOp(["sh", "-c", LIST_SCRIPT, "sh", full]);
  const fields = out.split("\0");
  const entries = [];
  for (let i = 0; i + LIST_FIELDS <= fields.length; i += LIST_FIELDS) {
    const [name, type, size] = fields.slice(i, i + LIST_FIELDS);
    entries.push(type === "d" ? `${name}/` : `${name}  (${size} byte)`);
  }
  return { full, lines: entries.sort() };
}
