#!/usr/bin/env bash
# Jalan sebagai root sekali saat container start, lalu menyerahkan ke supervisord.
# Catatan: tidak ada proses agent yang jalan saat script ini berjalan, tapi isi /home/agent
# (volume) dianggap tidak tepercaya: jangan pernah menyalin/mengeksekusi dari sana sebagai root.
set -euo pipefail

SECRETS_SRC=/etc/kotak/secrets                 # bind mount ./.secrets (folder induk 0700 root)
SECRET_DIR=/run/kotak                          # secret MCP: hanya user kotak
VNC_DIR=/run/kotak-vnc                         # password VNC: hanya user vnc
XAUTH_DIR=/run/kotak-x                         # cookie X: hanya grup xusers (browser, kotak, vnc)
OLD_PROFILE=/home/agent/.config/kotak-chrome   # lokasi profil Chromium di versi 1.0
CDP_PORT=9222
VNC_PORT=5900
NOVNC_PORT=6080
MIN_SECRET_LEN=24

die() { echo "kotak: $*" >&2; exit 1; }

# 0. Secret dibaca dari file (bukan environment, supaya tidak terlihat di `docker compose exec`).
[ -f "$SECRETS_SRC/mcp_secret" ] && [ -f "$SECRETS_SRC/vnc_password" ] \
  || die "secret belum ada di ./.secrets/. Jalankan ./setup.sh."
MCP_SECRET=$(tr -d '[:space:]' < "$SECRETS_SRC/mcp_secret")
VNC_PASSWORD=$(tr -d '[:space:]' < "$SECRETS_SRC/vnc_password")
[ "${#MCP_SECRET}" -ge "$MIN_SECRET_LEN" ] || die "mcp_secret minimal $MIN_SECRET_LEN karakter. Jalankan ./setup.sh."
[ -n "$VNC_PASSWORD" ] || die "vnc_password kosong. Jalankan ./setup.sh."

# 1. Secret MCP hanya bisa dibaca server MCP (user kotak).
install -d -m 0750 -o kotak -g kotak "$SECRET_DIR"
( umask 077; printf '%s' "$MCP_SECRET" > "$SECRET_DIR/secret" )
chown kotak:kotak "$SECRET_DIR/secret"
unset MCP_SECRET

# 1b. Password VNC hanya untuk x11vnc (user vnc). Chromium dan bash tidak bisa membuka layar lewat VNC.
install -d -m 0700 -o vnc -g vnc "$VNC_DIR"
rm -f "$VNC_DIR/passwd"
x11vnc -storepasswd "$VNC_PASSWORD" "$VNC_DIR/passwd" >/dev/null 2>&1
chown vnc:vnc "$VNC_DIR/passwd" && chmod 0400 "$VNC_DIR/passwd"
unset VNC_PASSWORD

# 1c. Cookie X baru tiap start. Tanpa cookie, bash tidak bisa melihat/mengendalikan layar (dan Chromium).
install -d -m 0750 -o root -g xusers "$XAUTH_DIR"
: > "$XAUTH_DIR/Xauthority"
xauth -q -f "$XAUTH_DIR/Xauthority" add :1 MIT-MAGIC-COOKIE-1 "$(openssl rand -hex 16)"
chown root:xusers "$XAUTH_DIR/Xauthority" && chmod 0640 "$XAUTH_DIR/Xauthority"

# 2. Profil Chromium versi 1.0 di home agent dihapus (tidak dimigrasi: isinya bisa dimanipulasi bash).
#    Path yang berupa symlink ditolak supaya rm milik root tidak bisa diarahkan ke folder lain.
if [ ! -L /home/agent/.config ] && [ ! -L "$OLD_PROFILE" ] && [ -d "$OLD_PROFILE" ]; then
  echo "kotak: menghapus profil Chromium lama di home agent. Login ulang sekali lewat layar live."
  rm -rf --one-file-system "$OLD_PROFILE"
fi
chown browser:browser /home/browser && chmod 0700 /home/browser
chown agent:agent /home/agent

# 2b. Buang hak istimewa yang bisa ditanam di volume (sisa versi 1.0 atau KOTAK_AGENT_SUDO=1):
#     bit setuid/setgid dan file capabilities (xattr security.capability, mis. cap_setuid).
find /home/agent /home/browser -xdev -type f -perm /6000 -exec chmod ug-s {} + 2>/dev/null || true
find /home/agent /home/browser -xdev -type f -exec setfattr -x security.capability {} + 2>/dev/null || true

# 3. Port lokal yang bisa mengendalikan Chromium/layar dikunci per user, untuk IPv4 dan IPv6.
#    Tanpa ini, bash bisa mengambil cookie lewat CDP atau mengendalikan layar lewat VNC/noVNC.
#    Gagal di sini = container tidak jalan (fail closed).
lock_port() {   # lock_port <port> <satu-satunya user yang boleh>
  local rule=(OUTPUT -p tcp --dport "$1" -m addrtype --dst-type LOCAL -m owner ! --uid-owner "$2" -j REJECT)
  local tool
  for tool in iptables ip6tables; do
    "$tool" -C "${rule[@]}" 2>/dev/null || "$tool" -A "${rule[@]}" \
      || die "gagal memasang aturan $tool. Pastikan docker-compose.yml punya cap_add: [NET_ADMIN]."
  done
}
lock_port "$CDP_PORT" kotak    # DevTools Chromium: hanya server MCP
lock_port "$VNC_PORT" vnc      # x11vnc: hanya websockify
lock_port "$NOVNC_PORT" vnc    # noVNC dari dalam container (akses dari Mac tetap jalan, pakai password)

# 4. sudo untuk agent: mati secara default. KOTAK_AGENT_SUDO=1 = agent jadi root di container
#    (bisa apt install, tapi pemisahan user batal, dan volume bisa "tercemar" sampai dibersihkan).
if [ "${KOTAK_AGENT_SUDO:-0}" = "1" ]; then
  echo 'agent ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/agent-root
  chmod 0440 /etc/sudoers.d/agent-root
  echo "kotak: PERINGATAN: KOTAK_AGENT_SUDO=1, bash punya akses root di container." >&2
else
  rm -f /etc/sudoers.d/agent-root
fi

# NET_ADMIN dibuang dari semua proses berikutnya, jadi aturan iptables tidak bisa diubah lagi.
exec setpriv --bounding-set -net_admin /usr/bin/supervisord -n -c /etc/supervisor/supervisord.conf
