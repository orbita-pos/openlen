#!/usr/bin/env bash
# Publica sites/assistant/site en /var/www/assistant-site. SÓLO con un «despliega» de Jesús.
# Uso: bash scripts/deploy.sh [--dry-run]
#
# Copia de sites/len/scripts/deploy.sh sin el build (el sitio ya es HTML estático):
# release nueva en la caja, `current` cambia de golpe con `mv -Tf` (atómico),
# purga de Cloudflare en la zona openlen.com y el smoke en vivo al final.
# Rollback: apuntar `current` a la release anterior.
#
# 🔴 La primera vez, ANTES de esto, el Caddyfile del repo tiene que estar en la caja
# con el bloque assistant.openlen.com y Caddy recargado; si no, el comodín
# *.openlen.com contesta con un 308 hacia assistant.openlen.app.
set -euo pipefail
cd "$(dirname "$0")/.."
HOST="${OPENLEN_HOST:-openlen}"
DRY="${1:-}"
run() { if [ "$DRY" = "--dry-run" ]; then printf '[dry]'; printf ' %q' "$@"; echo; else "$@"; fi; }

# La puerta local: el sitio que se sube tiene que pasar el mismo smoke que el vivo.
PORT=4399 node scripts/serve.mjs >/dev/null 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null || true' EXIT
for _ in 1 2 3 4 5 6 7 8 9 10; do node -e 'fetch("http://127.0.0.1:4399/").then(()=>process.exit(0),()=>process.exit(1))' && break; sleep 0.3; done
BASE=http://127.0.0.1:4399 node scripts/smoke.mjs
kill $SRV 2>/dev/null || true

REL="$(date -u +%Y%m%d-%H%M%S)-$(git rev-parse --short HEAD)"
# Los nombres de styles.css y js/*.js no cambian entre versiones y Cloudflare le dice al
# navegador que los guarde horas: el HTML nuevo llegaba con el CSS viejo (visto el 03/12, el
# navbar salía sin estilos). Por eso la copia que se sube los pide con ?v=<huella del fichero>.
STAGE="$(mktemp -d)"
cp -r site/. "$STAGE/"
node scripts/version-assets.mjs "$STAGE"

TGZ="$(mktemp -d)/assistant-$REL.tgz"
tar -C "$STAGE" -czf "$TGZ" .

PURGE='{"files":["https://assistant.openlen.com/","https://assistant.openlen.com/index.html","https://assistant.openlen.com/styles.css","https://assistant.openlen.com/js/app.js","https://assistant.openlen.com/js/figure-kit.js","https://assistant.openlen.com/robots.txt","https://assistant.openlen.com/sitemap.xml","https://assistant.openlen.com/404.html"]}'

run scp "$TGZ" "$HOST:/tmp/assistant-$REL.tgz"
run ssh "$HOST" "set -e
  mkdir -p /var/www/assistant-site/releases/$REL
  tar -xzf /tmp/assistant-$REL.tgz -C /var/www/assistant-site/releases/$REL
  find /var/www/assistant-site/releases/$REL -type d -exec chmod 755 {} +
  find /var/www/assistant-site/releases/$REL -type f -exec chmod 644 {} +
  cd /var/www/assistant-site && ln -sfn releases/$REL current.tmp && mv -Tf current.tmp current
  ls -1dt releases/* | tail -n +6 | xargs -r rm -rf
  rm -f /tmp/assistant-$REL.tgz
  # Zona openlen.com (NO CLOUDFLARE_ZONE_ID, que es la de openlen.app): ver sites/len/scripts/deploy.sh.
  T=\$(grep -m1 '^CLOUDFLARE_API_TOKEN=' /etc/openlen/openlen.env | cut -d= -f2-)
  Z=\$(curl -sS \"https://api.cloudflare.com/client/v4/zones?name=openlen.com\" -H \"Authorization: Bearer \$T\" | node -e 'let s=\"\";process.stdin.on(\"data\",(d)=>(s+=d)).on(\"end\",()=>{const z=(JSON.parse(s).result||[]).find((x)=>x.name===\"openlen.com\");process.stdout.write(z?z.id:\"\")})')
  if [ -n \"\$Z\" ]; then
    curl -sS -X POST \"https://api.cloudflare.com/client/v4/zones/\$Z/purge_cache\" -H \"Authorization: Bearer \$T\" -H 'Content-Type: application/json' --data '$PURGE' | grep -o '\"success\":[a-z]*'
  else
    echo '✘ purga: no encuentro la zona openlen.com en Cloudflare; el borde sirve la versión anterior hasta una hora'
  fi
  echo \"current -> \$(readlink current)\""
echo "✔ publicado $REL"

# Verificación en vivo DESPUÉS del ✔: si falla, la release YA está publicada (ver sites/len).
if [ "$DRY" != "--dry-run" ]; then
  if node scripts/smoke.mjs; then
    echo "✔ verificado en vivo"
  else
    ANT="$(ssh "$HOST" 'cd /var/www/assistant-site && ls -1dt releases/* | sed -n 2p' 2>/dev/null || true)"
    echo "✘ EL SMOKE NO PASA. La release $REL SÍ está publicada y 'current' ya apunta a ella."
    echo "  Rollback: ssh $HOST \"cd /var/www/assistant-site && ln -sfn ${ANT:-releases/<anterior>} current.tmp && mv -Tf current.tmp current\""
    exit 1
  fi
fi
