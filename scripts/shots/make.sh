#!/bin/zsh
# Captures du README : moteur WebKit de l'app, données de démo. Usage : scripts/shots/make.sh <url du serveur vite>
set -e
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
URL="${1:-http://localhost:5173}"
SNAP="$ROOT/build/snap"
[ -x "$SNAP" ] || { sed 's/now() + 30) { print("délai dépassé")/now() + 120) { print("délai dépassé")/' "$ROOT/scripts/snap.swift" > "$ROOT/build/snap.swift"; swiftc -O "$ROOT/build/snap.swift" -o "$SNAP"; }
shot() {
  local name="$1" body="$2" w="${3:-1440}" h="${4:-900}"
  "$SNAP" "$URL/?demo" "$ROOT/docs/shots/$name.png" "$w" "$h" dark "$(cat "$ROOT/scripts/shots/seed.js")
$body
return '$name';" | tail -1
  sips --resampleWidth 1600 "$ROOT/docs/shots/$name.png" >/dev/null
}
for only in ${=SHOTS:-home editor sheet agents board picker tasks ink}; do
  case $only in
  home) shot home 'const ids = await call("listPages"); window.amphiNative({ type: "openPage", id: ids[0].id }); await wait(900); window.amphiNative({ type: "command", name: "home" }); await wait(1500);' ;;
  editor) shot editor '
    const p = (await call("listPages")).find((x) => x.title.startsWith("Stratégie"));
    window.amphiNative({ type: "openPage", id: p.id }); await wait(1500);
    const ai = await import("/src/ai.ts");
    const block = document.querySelectorAll(".bn-editor > .bn-block-group > .bn-block-outer")[3];
    ai.startJob({ pageId: p.id, kind: "block", blockIds: [block.getAttribute("data-id")], excerpt: "Apprentissage — Mintzberg : stratégie émergente", mode: "answer", action: { id: "explain", label: "Expliquer", icon: "?", instruction: "" }, custom: "", label: "C'\''est quoi la stratégie émergente ?", engine: "claude", request: { system: "Tu es le tuteur", prompt: "x", images: [], attachImages: false } });
    await wait(6000);' ;;
  sheet) shot sheet '
    const p = (await call("listPages")).find((x) => x.title.startsWith("Stratégie"));
    window.amphiNative({ type: "openPage", id: p.id }); await wait(1200);
    window.amphiNative({ type: "command", name: "toggleSheet" }); await wait(2000);' ;;
  agents) shot agents '
    const finPage = (await call("listPages")).find((x) => x.title.startsWith("Finance"));
    window.amphiNative({ type: "openPage", id: finPage.id }); await wait(1000);
    window.amphiNative({ type: "command", name: "agents" }); await wait(1200);
    const ta = document.querySelector(".ax-composer textarea"); ta.focus();
    document.execCommand("insertText", false, "Fais-moi une fiche de révision sur le BFR et la VAN");
    ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await until(() => document.body.innerText.includes("taux exigé") && !document.querySelector(".ax-thinking"), 40000); await wait(800);' ;;
  board) shot board '
    const p = (await call("listPages")).find((x) => x.title.startsWith("Carte mentale"));
    window.amphiNative({ type: "openPage", id: p.id }); await wait(6000);' ;;
  picker) shot picker 'const ids = await call("listPages"); window.amphiNative({ type: "openPage", id: ids[0].id }); await wait(900); window.amphiNative({ type: "command", name: "home" }); await wait(900); window.amphiNative({ type: "command", name: "newPage" }); await wait(1200);' ;;
  tasks) shot tasks 'const ids = await call("listPages"); window.amphiNative({ type: "openPage", id: ids[0].id }); await wait(900); window.amphiNative({ type: "command", name: "tasks" }); await wait(2000);' ;;
  ink) shot ink '
    const p = (await call("listPages")).find((x) => x.title.startsWith("Finance"));
    window.amphiNative({ type: "openPage", id: p.id }); await wait(1300);
    await until(() => document.querySelector(".bn-editor"));
    window.amphiNative({ type: "command", name: "drawMath" });
    await until(() => document.querySelector(".mink-panel canvas")); await wait(300);
    const pad = document.querySelector(".mink-panel canvas"); const r = pad.getBoundingClientRect();
    const ev = (type, x, y) => pad.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: "mouse", clientX: r.left + x, clientY: r.top + y, buttons: type === "pointerup" ? 0 : 1, pressure: 0.5 }));
    const stroke = (pts) => { ev("pointerdown", ...pts[0]); pts.slice(1).forEach((q) => ev("pointermove", ...q)); ev("pointerup", ...pts.at(-1)); };
    const curve = (fx, a, b, n = 24) => Array.from({ length: n + 1 }, (_, i) => fx(a + ((b - a) * i) / n));
    // x² + y² = 1
    stroke([[150, 120], [205, 195]]); stroke([[205, 120], [150, 195]]);
    stroke(curve((u) => [222 + 12 * Math.cos(u), 92 + 10 * Math.sin(u)], -2.8, 0.4, 10).concat([[218, 120], [240, 120]]));
    stroke([[275, 158], [325, 158]]); stroke([[300, 133], [300, 183]]);
    stroke([[355, 120], [380, 160]]); stroke([[405, 120], [372, 210]]);
    stroke(curve((u) => [422 + 12 * Math.cos(u), 92 + 10 * Math.sin(u)], -2.8, 0.4, 10).concat([[418, 120], [440, 120]]));
    stroke([[480, 145], [535, 145]]); stroke([[480, 172], [535, 172]]);
    stroke([[575, 135], [595, 118], [595, 195]]);
    await wait(500);' ;;
  esac
done
