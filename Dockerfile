# Multi-arch: jalan native di Mac Apple Silicon (arm64) maupun VPS (amd64).
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    TZ=Asia/Jakarta \
    DISPLAY=:1

# Desktop virtual + VNC + alat otomasi + Chromium + Node.js
RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb fluxbox x11vnc novnc websockify supervisor \
      xdotool imagemagick xterm dbus-x11 procps \
      chromium \
      curl wget ca-certificates gnupg git unzip sudo tzdata openssl \
      python3 python3-pip python3-venv \
      fonts-noto-core fonts-noto-color-emoji \
 && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
 && apt-get install -y --no-install-recommends nodejs \
 && rm -rf /var/lib/apt/lists/*

# User non-root untuk AI. Punya sudo di DALAM container (biar bisa apt install).
# Xvfb jalan sebagai non-root, jadi folder socket X harus disiapkan root.
RUN mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix \
 && useradd -m -s /bin/bash agent \
 && echo 'agent ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/agent \
 && mkdir -p /home/agent/files && chown -R agent:agent /home/agent

# MCP server
COPY server /opt/kotak/server
RUN cd /opt/kotak/server && npm install --omit=dev && chown -R agent:agent /opt/kotak

COPY supervisord.conf /etc/supervisor/conf.d/kotak.conf

EXPOSE 8080 6080
CMD ["/usr/bin/supervisord", "-n", "-c", "/etc/supervisor/supervisord.conf"]
