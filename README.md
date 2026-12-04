# kotak: komputer pribadi untuk AI kamu

Satu desktop Linux di dalam Docker, dengan Chromium yang tetap login, terminal, dan folder file yang persisten. ChatGPT, Claude, Claude Code, dan aplikasi lain yang mendukung MCP bisa nyambung ke box yang sama.

Jalan native di **Mac Apple Silicon** (tanpa emulasi), dan bisa dipindah ke VPS kapan aja.

```
ChatGPT / Claude app ──► Cloudflare Tunnel ──► MCP server ─┐
Claude Code (lokal) ───► localhost:8080 ─────► MCP server ─┤
Kamu (nonton) ─────────► localhost:6080 (noVNC) ───────────┤
                                                           ▼
                Desktop 1280x800 + fluxbox + Chromium (CDP) + bash
```

---

## Bisa apa aja?

Intinya, kotak bikin ChatGPT/Claude **ngerjain sesuatu**, bukan cuma ngejawab. AI-nya punya browser, terminal, dan folder sendiri.

**Riset & kerja di web**
- "Buka 10 toko plugin audio, catat harga dan model diskon kompetitor De-4, simpan jadi CSV." AI-nya beneran browsing, klik, baca, lalu menyimpan file.
- Cek tiap link di halaman link-in-bio masih hidup dan mengarah ke tempat yang benar.
- Pantau halaman tertentu (rilis plugin baru, harga, forum KVR/Gearspace) dan rangkum.

**Kerjaan yang butuh login**
- Login sekali di Chromium-nya (lynk.id, GitHub, dll.), lalu suruh AI: "ambil data penjualan minggu ini dari dashboard, bikin ringkasan."
- Update deskripsi atau README rilis LUFSBar di GitHub, upload file rilis.

**Terminal & file**
- Jalankan script Python: olah data penjualan, bikin grafik, konversi atau batch-rename file, analisis audio pakai ffmpeg/librosa (LUFS, spektrum).
- Clone repo, build, dan tes kode yang jalan di Linux, misalnya web tool atau script.
- Hasilnya tersimpan di `~/files`, nggak hilang walau chat-nya ditutup.

**Estafet antar AI**
- Mulai riset di ChatGPT, lanjutkan di Claude Code dengan file yang sama. Kalau limit satu AI habis, pindah ke AI lain tanpa upload ulang.

### Yang nggak bisa (atau jangan)
- **Bukan macOS.** Isinya Linux, jadi nggak bisa menjalankan DAW, plugin AU/VST, Xcode, atau build LUFSBar. Itu tetap di Mac langsung.
- **Nggak ada GPU**, jadi render video berat dan AI lokal bakal lambat.
- **Captcha dan 2FA** tetap diselesaikan sendiri lewat layar live.
- **Otomasi IG/Threads** (auto-post, auto-like, auto-DM) berisiko akun kena flag atau banned. Untuk posting terjadwal, lebih aman pakai tools resmi.
- **Nggak secepat manusia.** Untuk klik-klik di layar, AI butuh beberapa detik per langkah. Paling cocok buat kerjaan membosankan dan berulang yang bisa ditinggal.

### Tes pertama
Setelah terpasang, suruh AI: *"pakai kotak, buka situs X, rangkum isinya, simpan ke ~/files/ringkasan.md"*, sambil nonton di layar live. Dari situ kelihatan seberapa berguna buat alur kerja kamu.

---

## Pasang di Mac (M1/M2/M3)

### 1. Install Docker
Pakai **OrbStack**. Lebih ringan dan hemat baterai dibanding Docker Desktop di Apple Silicon:
```bash
brew install --cask orbstack
```
(atau download dari orbstack.dev). Buka sekali sampai statusnya *running*. Docker Desktop juga bisa.

### 2. Jalankan setup
```bash
cd ~/Downloads/kotak      # sesuaikan lokasi folder
chmod +x setup.sh url.sh
./setup.sh
```

Script-nya nanya mau dipakai dari mana:

| Pilihan | Untuk | Catatan |
|---|---|---|
| **1. Cuma di Mac ini** | Claude Code, Cursor, Codex | Paling aman, nggak ada yang dibuka ke internet |
| **2. URL cepat** *(default)* | + ChatGPT & Claude app | Gratis, tanpa akun. URL **berubah tiap restart** |
| **3. URL tetap** | + ChatGPT & Claude app | Gratis, butuh akun Cloudflare + domain di Cloudflare |
| **4. VPS** | Box nyala 24 jam | Lihat bagian VPS |

Build pertama makan sekitar 3–8 menit. Setelah selesai, URL-nya langsung ditampilkan. Mau lihat lagi kapan aja:
```bash
./url.sh
```

### 3. Lihat layarnya
Buka **http://localhost:6080/vnc.html?autoconnect=1&resize=scale**. Layar ini cuma bisa dibuka dari Mac kamu sendiri; tunnel cuma membuka endpoint MCP, bukan layarnya.

---

## Sambungkan ke aplikasi AI

**Claude (web/desktop/mobile):** Settings → Connectors → *Add custom connector* → tempel URL publik. Autentikasi dikosongkan.

**ChatGPT:** konektor MCP custom ada di pengaturan Apps/Connectors (biasanya perlu *Developer mode* diaktifkan dulu; ketersediaannya tergantung paket ChatGPT kamu). Buat konektor baru, tempel URL publik, pilih **No authentication**.

**Claude Code** (di Mac yang sama, pakai URL lokal):
```bash
claude mcp add --scope user --transport http kotak "http://localhost:8080/mcp/<secret>"
```

**Cursor / Codex:** tambahkan server MCP tipe HTTP dengan URL lokal yang sama.

---

## Pakai dengan Claude Code CLI

Ini cara paling simpel karena nggak perlu tunnel (mode 1 sudah cukup).

### Pasang
```bash
./setup.sh      # pilih 1
./url.sh        # salin URL lokal
claude mcp add --scope user --transport http kotak "http://localhost:8080/mcp/<secret>"
```
`--scope user` artinya kotak tersedia di semua project. Buka `claude`, lalu ketik `/mcp`: status `kotak` harus **connected**.

Kalau secret diganti (setup ulang):
```bash
claude mcp remove kotak --scope user
claude mcp add --scope user --transport http kotak "http://localhost:8080/mcp/<secret-baru>"
```

### Contoh perintah
Sebut "pakai kotak" supaya Claude memakai box, bukan Mac kamu:

- *"Pakai kotak: buka gearspace.com, cari thread soal plugin anti-feedback, rangkum poin pentingnya ke ~/files/riset.md."*
- *"Pakai kotak: cek semua link di [URL halaman], laporkan mana yang error atau redirect aneh."*
- *"Pakai kotak: install ffmpeg dan pyloudnorm, lalu ukur LUFS semua file di ~/files/audio."*
- *"Pakai kotak: clone repo [URL], jalankan tesnya, dan laporkan yang gagal."*
- *"Ambil ~/files/riset.md dari kotak dan simpan ke folder project ini."* (Claude membaca lewat `read_file`, lalu menulis ke Mac)

Tonton prosesnya di layar live: http://localhost:6080/vnc.html?autoconnect=1&resize=scale

### Kapan pakai kotak, kapan nggak

Claude Code sudah bisa memakai terminal, file, dan Chrome di Mac kamu langsung. Jadi kotak **nggak wajib**. Pakai kotak kalau:

| Situasi | Pakai |
|---|---|
| Ngoding project di Mac (plugin, app macOS, build Xcode) | Claude Code langsung di Mac |
| AI perlu `sudo`, install macam-macam, atau eksperimen yang bisa merusak | **kotak** (Mac tetap bersih) |
| Kerjaan web yang ditinggal lama, kamu tetap pakai Mac sambil nunggu | **kotak** |
| Browser dengan login terpisah dari Chrome pribadi | **kotak** |
| Tes script/tool yang nantinya jalan di server Linux | **kotak** |
| Mau lanjut di ChatGPT/Claude app dengan file yang sama | **kotak** (mode 2/3) |

### Tips
- Box ini Linux, jadi DAW, plugin AU/VST, dan Xcode nggak bisa jalan di dalamnya.
- File di kotak dan file di Mac itu terpisah. Pindahkan lewat Claude (`read_file` → tulis ke Mac), atau:
  `docker compose cp kotak:/home/agent/files/nama-file ./`
- Untuk tugas web, Claude otomatis pakai tool `browser_*` yang hemat token. Screenshot dan klik koordinat dipakai cuma kalau perlu.

---

## Tools yang didapat AI

| Tool | Fungsi |
|---|---|
| `bash` | Jalankan perintah (user `agent`, ada sudo di dalam container) |
| `screenshot` | Lihat layar 1280x800 |
| `mouse_click`, `scroll`, `type_text`, `key` | Kontrol mouse & keyboard (untuk aplikasi desktop) |
| `read_file`, `write_file`, `list_dir` | File di `/home/agent` (hasil kerja di `~/files`) |
| `browser_navigate`, `browser_read`, `browser_click`, `browser_fill`, `browser_tabs`, `browser_eval` | Kontrol Chromium langsung lewat DevTools Protocol: lebih cepat dan hemat token dibanding klik dari screenshot |

## Login ke situs (Gmail, IG, dll.)
Buka layar live dan login sendiri di Chromium-nya. Profilnya tersimpan di volume Docker, jadi tetap login walau container atau Mac restart. Jangan kirim password lewat chat AI.

---

## Hal-hal khusus Mac

- **Mac sleep = box mati.** Selama ChatGPT/Claude lagi kerja, cegah sleep pakai
  `caffeinate -dis` di Terminal (Ctrl+C untuk berhenti), atau app **Amphetamine**. Kalau tutup lid tanpa monitor eksternal, Mac tetap sleep.
- **RAM:** box pakai sekitar 1,5–3 GB tergantung jumlah tab. Di Mac 16 GB aman. Di Docker Desktop, set Resources → Memory minimal 4 GB (OrbStack mengatur sendiri).
- **Habis restart Mac:** buka OrbStack, container otomatis jalan lagi. Untuk mode URL cepat, jalankan `./url.sh` lalu update URL di konektor.
- **Capek ganti URL?** Pakai mode 3 (URL tetap). Domain murah (.my.id, .xyz) bisa dipindah nameserver-nya ke Cloudflare, gratis.

### Cara bikin URL tetap (mode 3)
1. Domain kamu sudah aktif di Cloudflare.
2. dash.cloudflare.com → **Zero Trust** → Networks → **Tunnels** → *Create a tunnel* → Cloudflared.
3. Salin token-nya (string panjang setelah `--token`). Nggak perlu install apa-apa, container yang menjalankan cloudflared.
4. Tab **Public Hostname**: subdomain misalnya `kotak`, Service type **HTTP**, URL **`kotak:8080`**.
5. Jalankan `./setup.sh`, pilih 3, tempel token + hostname.

Jangan arahkan tunnel ke `kotak:6080` (layar) kecuali kamu pasang Cloudflare Access di depannya.

---

## Pindah ke VPS (opsional)
VPS minimal 2 vCPU / 4 GB, domain dengan A record ke IP VPS, port 80/443 terbuka. Install Docker (`curl -fsSL https://get.docker.com | sh`), upload folder, `./setup.sh`, pilih 4. Layar live jadi `https://domainkamu` dengan username/password.

---

## Keamanan: baca ini

- **URL MCP = kunci penuh.** Siapa pun yang tahu URL itu bisa menjalankan perintah apa pun di box kamu dan memakai akun yang sedang login di Chromium-nya. Jangan di-screenshot, jangan di-commit ke GitHub.
- Box ini terisolasi dari Mac kamu: AI **nggak** bisa membaca file Mac, cuma isi container.
- Ganti secret kalau bocor: jalankan ulang `./setup.sh`, lalu update URL di semua aplikasi.
- Batasan versi ini: auth pakai secret di URL, bukan OAuth. Sebaiknya jangan login akun bank/keuangan di box ini, dan pakai akun sekunder selama masih eksperimen.

## Perintah berguna
```bash
./url.sh                               # lihat URL aktif
docker compose logs -f kotak           # log
docker compose restart kotak           # restart (login & file aman)
docker compose stop                    # matikan sementara
docker compose up -d                   # nyalakan lagi
docker compose up -d --build           # setelah update kode
docker compose exec -u agent kotak bash    # masuk ke box
docker compose cp kotak:/home/agent/files ./backup-files   # backup hasil kerja
docker compose down -v                 # HAPUS SEMUA (termasuk login & file)
```

## Troubleshooting
- **Konektor gagal connect:** buka URL MCP di browser. Hasil *405 Method Not Allowed* artinya server hidup dan secret benar. *404* artinya secret salah. Kalau halaman nggak kebuka sama sekali, tunnel-nya mati: `docker compose logs cloudflared-quick` (atau `cloudflared`).
- **Layar hitam / Chromium nggak muncul:** `docker compose exec kotak supervisorctl status`, lalu `docker compose exec kotak supervisorctl restart chrome`.
- **Tool browser error "ECONNREFUSED 9222":** Chromium masih booting atau crash. Tunggu sebentar atau restart seperti di atas.
- **Build gagal di `npm install` atau `apt-get`:** biasanya koneksi internet. Jalankan ulang `docker compose up -d --build`.
