# Multi-arch: jalan native di Mac Apple Silicon (arm64) maupun VPS (amd64).
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    TZ=Asia/Jakarta \
    DISPLAY=:1

# Desktop virtual + VNC + alat otomasi + Chromium + Node.js
RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb fluxbox x11vnc novnc websockify supervisor \
      xdotool imagemagick xauth dbus-x11 procps attr \
      chromium \
      curl wget ca-certificates gnupg git unzip sudo tzdata openssl iptables \
      python3 python3-pip python3-venv \
      fonts-noto-core fonts-noto-color-emoji \
 && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
 && apt-get install -y --no-install-recommends nodejs \
 && rm -rf /var/lib/apt/lists/*

# Empat user, supaya bash tidak bisa menyentuh login Chromium:
#   agent   = bash & file. TANPA sudo (opsional lewat KOTAK_AGENT_SUDO=1), TANPA akses layar.
#   browser = desktop (Xvfb, fluxbox) + Chromium + profil login (home 700).
#   vnc     = x11vnc + noVNC (pakai password). Terpisah dari browser supaya halaman web tidak bisa ke VNC.
#   kotak   = server MCP. Satu-satunya yang boleh ke port DevTools; menjalankan bash sebagai agent.
# Grup xusers (browser, kotak, vnc) = yang boleh membaca cookie X (Xauthority). agent bukan anggota.
# /etc/kotak (0700 root) = tempat bind mount ./.secrets, tidak bisa ditembus user lain.
# Xvfb jalan sebagai non-root, jadi folder socket X harus disiapkan root.
RUN mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix \
 && groupadd xusers \
 && useradd -m -s /bin/bash agent \
 && useradd -m -s /usr/sbin/nologin -G xusers browser \
 && useradd -m -s /usr/sbin/nologin -G xusers kotak \
 && useradd -m -s /usr/sbin/nologin -G xusers vnc \
 && install -d -m 0700 -o root -g root /etc/kotak /etc/kotak/secrets \
 && mkdir -p /home/agent/files && chown -R agent:agent /home/agent \
 && chmod 0700 /home/browser \
 && echo 'kotak ALL=(agent) NOPASSWD: ALL' > /etc/sudoers.d/kotak \
 && chmod 0440 /etc/sudoers.d/kotak

# MCP server (milik root, read-only untuk user lain)
COPY server/package.json server/package-lock.json /opt/kotak/server/
RUN cd /opt/kotak/server && npm ci --omit=dev && npm cache clean --force
COPY server/*.js /opt/kotak/server/

COPY supervisord.conf /etc/supervisor/conf.d/kotak.conf
# Kebijakan Chromium: blokir file:// (profil & file lokal tidak bisa dibuka lewat browser).
COPY chromium-policy.json /etc/chromium/policies/managed/kotak.json
COPY novnc-index.html /usr/share/novnc/index.html
COPY --chmod=0755 entrypoint.sh /usr/local/bin/kotak-entrypoint

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/health >/dev/null || exit 1

EXPOSE 8080 6080
CMD ["/usr/local/bin/kotak-entrypoint"]
