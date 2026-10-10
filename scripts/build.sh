#!/bin/bash
# Construit Amphi.app (interface web + app Swift), puis la déplace dans ~/Applications.
# Une seule copie reste sur le disque, pour que Spotlight et le Launchpad n'en montrent qu'une.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/build/Amphi.app"

echo "→ Interface"
(cd "$ROOT/web" && { [ -d node_modules ] || npm install --no-audit --no-fund; } && npm run build --silent)

echo "→ App Swift"
(cd "$ROOT" && swift build -c release)

echo "→ Icône"
if [ ! -f "$ROOT/build/AppIcon.icns" ]; then
  ICONSET="$ROOT/build/AppIcon.iconset"
  mkdir -p "$ICONSET"
  swift "$ROOT/scripts/make-icon.swift" "$ROOT/build/icon-1024.png"
  for s in 16 32 128 256 512; do
    sips -z $s $s "$ROOT/build/icon-1024.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
    sips -z $((s * 2)) $((s * 2)) "$ROOT/build/icon-1024.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o "$ROOT/build/AppIcon.icns"
fi

echo "→ Paquet .app"
if [ -d "$APP" ]; then rm -r "$APP"; fi
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$ROOT/.build/release/Amphi" "$APP/Contents/MacOS/Amphi"
cp "$ROOT/Resources/Info.plist" "$APP/Contents/Info.plist"
cp "$ROOT/build/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"
cp -R "$ROOT/Resources/sounds" "$APP/Contents/Resources/sounds"
cp -R "$ROOT/web/dist" "$APP/Contents/Resources/web"
# Garde les fichiers d'interface de la version installée (moins d'un jour) : une Amphi déjà ouverte
# peut encore charger ses écrans à la demande pendant la mise à jour.
OLD_ASSETS="$HOME/Applications/Amphi.app/Contents/Resources/web/assets"
if [ -d "$OLD_ASSETS" ]; then
  find "$OLD_ASSETS" -type f -mtime -1 -exec cp -np {} "$APP/Contents/Resources/web/assets/" \;
fi
# Signature stable : macOS garde les autorisations (micro, Téléchargements) d'une version à l'autre.
# Le certificat « Apple Development » du Mac est utilisé s'il existe, sinon une signature locale (ad hoc).
IDENTITY="${AMPHI_SIGN_IDENTITY:-$(security find-identity -v -p codesigning 2>/dev/null | grep -m1 '"Apple Development' | awk '{print $2}')}"
if [ -n "$IDENTITY" ]; then
  codesign --force --sign "$IDENTITY" --timestamp=none "$APP"
else
  codesign --force --sign - "$APP"
fi

if [ "${1:-}" != "--no-install" ]; then
  mkdir -p "$HOME/Applications"
  if [ -d "$HOME/Applications/Amphi.app" ]; then rm -r "$HOME/Applications/Amphi.app"; fi
  mv "$APP" "$HOME/Applications/Amphi.app"
  echo "✓ Installée : ~/Applications/Amphi.app"
else
  echo "✓ Construite : $APP"
fi
