#!/usr/bin/env bash
# Setup kotak: pilih mode, bikin .env + .secrets/, build, jalankan.
set -euo pipefail
cd "$(dirname "$0")"

# Secret disimpan sebagai file di .secrets/ (di-mount read-only ke folder root-only di container),
# bukan di .env/environment, supaya tidak bisa dibaca dari dalam box.
SECRETS_DIR=.secrets
VNC_PASSWORD_LEN=8   # batas protokol VNC

write_secrets() {   # write_secrets [secret MCP yang dipertahankan]
  mkdir -p "$SECRETS_DIR" && chmod 700 "$SECRETS_DIR"
  ( umask 077
    printf '%s' "${1:-$(openssl rand -hex 32)}" > "$SECRETS_DIR/mcp_secret"
    openssl rand -base64 24 | LC_ALL=C tr -dc 'A-Za-z0-9' | head -c "$VNC_PASSWORD_LEN" > "$SECRETS_DIR/vnc_password" )
}

command -v docker >/dev/null || { echo "Docker belum terpasang. Install OrbStack atau Docker Desktop dulu (lihat README)."; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker belum jalan. Buka OrbStack/Docker Desktop dulu."; exit 1; }

# Update dari versi lama (secret di .env): pindahkan ke .secrets/. URL MCP tidak berubah.
if [ -f .env ] && grep -q '^MCP_SECRET=' .env && [ ! -f "$SECRETS_DIR/mcp_secret" ]; then
  write_secrets "$(grep '^MCP_SECRET=' .env | head -1 | cut -d= -f2- | sed -e "s/^[\"']//" -e "s/[\"']\$//")"
  sed -i.bak '/^MCP_SECRET=/d' .env && rm -f .env.bak
  echo "Secret dipindah dari .env ke $SECRETS_DIR/ (URL MCP tetap sama)."
  echo "Lanjut: docker compose up -d --build && ./url.sh"
  exit 0
fi

KEEP_OPTS=""
if [ -f .env ]; then
  read -rp ".env sudah ada. Timpa? (secret lama hilang) [y/N]: " ans
  [[ "$ans" =~ ^[Yy]$ ]] || { echo "Batal. Pakai: docker compose up -d"; exit 0; }
  # Opsi KOTAK_* (sudo, batas RAM/CPU) dipertahankan.
  KEEP_OPTS=$(grep -E '^KOTAK_[A-Z_]+=' .env || true)
  # Matikan container mode lama (tunnel/caddy). Volume (login & file) TIDAK dihapus.
  docker compose --profile quick --profile named --profile vps down --remove-orphans || true
fi

echo "Mau dipakai dari mana?"
echo "  1) Cuma di Mac ini (Claude Code / Cursor / Codex)"
echo "  2) ChatGPT/Claude app, URL cepat (gratis, tanpa domain, URL ganti tiap restart)"
echo "  3) ChatGPT/Claude app, URL tetap (gratis, butuh domain di Cloudflare)"
echo "  4) VPS dengan domain sendiri (Caddy + HTTPS)"
read -rp "Pilih [2]: " MODE
MODE=${MODE:-2}

write_secrets
: > .env

case "$MODE" in
  1) echo "COMPOSE_PROFILES=" >> .env ;;
  2) echo "COMPOSE_PROFILES=quick" >> .env ;;
  3)
    echo
    echo "Buat tunnel di dash.cloudflare.com -> Zero Trust -> Networks -> Tunnels -> Create (Cloudflared)."
    echo "Salin TOKEN-nya (string panjang setelah --token)."
    echo "Di tab Public Hostname: subdomain pilihanmu, Service = HTTP, URL = kotak:8080"
    read -rp "Tempel token: " TOKEN
    read -rp "Hostname yang kamu set (mis. kotak.domainkamu.com): " HOST
    echo "COMPOSE_PROFILES=named" >> .env
    echo "TUNNEL_TOKEN=$TOKEN" >> .env
    echo "PUBLIC_HOST=$HOST" >> .env
    ;;
  4)
    read -rp "Domain (mis. kotak.domainkamu.com): " DOMAIN
    read -rp "Username untuk layar live [admin]: " VUSER; VUSER=${VUSER:-admin}
    read -rsp "Password untuk layar live (min 10 karakter): " VPASS; echo
    [ ${#VPASS} -ge 10 ] || { echo "Password terlalu pendek."; exit 1; }
    HASH=$(docker run --rm caddy:2.11.9 caddy hash-password --plaintext "$VPASS")
    {
      echo "COMPOSE_PROFILES=vps"
      echo "BOX_DOMAIN=$DOMAIN"
      echo "VNC_USER=$VUSER"
      echo "VNC_HASH='$HASH'"
      echo "PUBLIC_HOST=$DOMAIN"
    } >> .env
    ;;
  *) echo "Pilihan nggak dikenal."; exit 1 ;;
esac
[ -z "$KEEP_OPTS" ] || echo "$KEEP_OPTS" >> .env
chmod 600 .env

echo "Build & jalankan (pertama kali 3–8 menit)..."
docker compose up -d --build

echo
./url.sh
