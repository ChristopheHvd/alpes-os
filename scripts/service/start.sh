#!/bin/bash
# Started by launchd (fr.alpesia.alpes-os), at login and again after any exit.
# Brings AlpesOS up to date first; whatever happens there, the server starts.
cd "$(dirname "$0")/../.." || exit 1
NODE="${ALPES_OS_NODE:-node}"

# one log, kept under 5 MB
mkdir -p output
if [ -f output/service.log ] && [ "$(wc -c < output/service.log)" -gt 5000000 ]; then
  mv -f output/service.log output/service.log.1
fi

echo "--- $(date '+%Y-%m-%d %H:%M:%S') démarrage"
"$NODE" scripts/maj.js || echo "mise à jour : échec, démarrage sur la version actuelle"
exec "$NODE" server.js
