#!/usr/bin/env bash
# Tampilkan URL MCP yang sedang aktif. Jalankan lagi setiap habis restart (mode tunnel cepat).
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] || { echo "Belum ada .env. Jalankan ./setup.sh dulu."; exit 1; }
[ -f .secrets/mcp_secret ] || { echo "Belum ada .secrets/. Jalankan ./setup.sh dulu."; exit 1; }
set -a; . ./.env; set +a
MCP_SECRET=$(cat .secrets/mcp_secret)
VNC_PASSWORD=$(cat .secrets/vnc_password)

PROFILE=${COMPOSE_PROFILES:-}
URL=""

case "$PROFILE" in
  quick)
    echo -n "Menunggu URL tunnel"
    for _ in $(seq 1 30); do
      URL=$(docker compose logs cloudflared-quick 2>/dev/null \
        | grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -1 || true)
      [ -n "$URL" ] && break
      echo -n "."; sleep 2
    done
    echo
    [ -n "$URL" ] || { echo "URL belum muncul. Cek: docker compose logs cloudflared-quick"; exit 1; }
    URL="$URL/mcp/$MCP_SECRET"
    ;;
  named|vps) URL="https://$PUBLIC_HOST/mcp/$MCP_SECRET" ;;
  *) URL="" ;;
esac

echo "=============================================="
echo " URL lokal (Claude Code / Cursor / Codex di Mac ini):"
echo "   http://localhost:8080/mcp/$MCP_SECRET"
if [ -n "$URL" ]; then
  echo " URL publik (ChatGPT / Claude app). RAHASIA:"
  echo "   $URL"
fi
if [ "$PROFILE" = "vps" ]; then
  echo " Layar live: https://$PUBLIC_HOST"
else
  echo " Layar live: http://localhost:6080/vnc.html?autoconnect=1&resize=scale"
fi
echo " Password layar live (VNC): $VNC_PASSWORD"
echo "=============================================="
if [ "$PROFILE" = "quick" ]; then
  echo "Catatan: URL tunnel cepat berubah tiap container/Mac restart. Update di konektor ChatGPT/Claude."
fi
