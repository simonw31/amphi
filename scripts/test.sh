#!/bin/bash
# Tests d'interface d'Amphi dans le vrai moteur WebKit (WKWebView hors écran), sur l'interface web
# servie par Vite avec les données simulées du navigateur (web/src/mock.ts).
#
#   ./scripts/test.sh                      lance un serveur Vite sur un port libre, puis les tests
#   AMPHI_TEST_URL=http://localhost:5174 ./scripts/test.sh
#                                          réutilise un serveur Vite déjà lancé (dossier web/)
#   AMPHI_TEST_FILE=web/tests/smoke.js     fichier de tests (par défaut : web/tests/smoke.js)
#   AMPHI_TEST_ONLY="Agents"               ne lance que les tests dont le nom contient ce texte
#
# Le lanceur Swift (scripts/webtest.swift) est compilé dans build/ et recompilé seulement s'il a changé.
# Code de sortie : 0 si tout passe, 1 si un test échoue, 2 si la page ne répond pas ou dépasse le délai.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Shell minimal (lancé hors d'un terminal) : Node de Homebrew quand même trouvé.
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
RUNNER="$ROOT/build/webtest"
TESTS="${AMPHI_TEST_FILE:-$ROOT/web/tests/smoke.js}"

mkdir -p "$ROOT/build"
# Sans Mac (Linux) : même fichier de tests, lancé par scripts/webtest.mjs (WebKitGTK, ou Chromium avec AMPHI_ENGINE=chromium).
if ! command -v swiftc >/dev/null 2>&1; then
  RUNNER="$ROOT/scripts/webtest.mjs"
elif [ ! -x "$RUNNER" ] || [ "$ROOT/scripts/webtest.swift" -nt "$RUNNER" ]; then
  echo "→ Compilation du lanceur de tests"
  swiftc -O "$ROOT/scripts/webtest.swift" -o "$RUNNER"
fi

VITE_PID=""
LOG=""
cleanup() {
  if [ -n "$VITE_PID" ]; then
    # Vite lance des processus enfants : on arrête tout le groupe.
    kill "$VITE_PID" 2>/dev/null || true
    pkill -P "$VITE_PID" 2>/dev/null || true
    wait "$VITE_PID" 2>/dev/null || true
  fi
  [ -n "$LOG" ] && rm -f "$LOG"
  return 0
}
trap cleanup EXIT INT TERM

if [ -n "${AMPHI_TEST_URL:-}" ]; then
  BASE="${AMPHI_TEST_URL%/}"
else
  [ -d "$ROOT/web/node_modules" ] || { echo "web/node_modules manquant : lance d'abord npm install dans web/" >&2; exit 2; }
  # Port libre choisi par le système (5173 est souvent déjà pris par une autre session).
  PORT="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')"
  LOG="$(mktemp -t amphi-vite.XXXXXX)"
  echo "→ Serveur Vite sur le port $PORT"
  (cd "$ROOT/web" && exec ./node_modules/.bin/vite --port "$PORT" --strictPort --host 127.0.0.1 --clearScreen false) >"$LOG" 2>&1 &
  VITE_PID=$!
  BASE="http://127.0.0.1:$PORT"
  for _ in $(seq 1 100); do
    if curl -sf "$BASE/" >/dev/null 2>&1; then break; fi
    if ! kill -0 "$VITE_PID" 2>/dev/null; then
      echo "Vite s'est arrêté :" >&2
      cat "$LOG" >&2
      exit 2
    fi
    sleep 0.2
  done
  curl -sf "$BASE/" >/dev/null || { echo "Vite ne répond pas sur $BASE" >&2; cat "$LOG" >&2; exit 2; }
fi

# Le filtre éventuel passe par l'URL (lu par le fichier de tests).
URL="$BASE/?demo"
if [ -n "${AMPHI_TEST_ONLY:-}" ]; then
  URL="$URL&webtest-only=$(python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "$AMPHI_TEST_ONLY")"
fi

set +e
if [ "${RUNNER##*.}" = "mjs" ]; then
  node "$RUNNER" "$URL" "$TESTS" "${AMPHI_TEST_TIMEOUT:-300}"
else
  "$RUNNER" "$URL" "$TESTS" "${AMPHI_TEST_TIMEOUT:-300}"
fi
STATUS=$?
set -e
exit $STATUS
