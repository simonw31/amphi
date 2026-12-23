// Nettoyage du HTML collé depuis Word, OneNote, Pages, Google Docs… : on garde la structure et la mise en forme
// utiles (titres, listes, tableaux, gras, italique, souligné, liens, images) et on jette le reste.

const DROP = "style, script, meta, link, title, xml, o\\:p, w\\:sdt[showingplchdr], w\\:sdtpr, [data-amphi-missing], colgroup";

function styleOf(el: Element) {
  return (el.getAttribute("style") ?? "").toLowerCase();
}

function wrap(el: Element, tag: string) {
  const outer = el.ownerDocument.createElement(tag);
  while (el.firstChild) outer.appendChild(el.firstChild);
  el.appendChild(outer);
}

/** Taille de police en points d'un élément (style en ligne), ou 0. */
function fontSize(el: Element): number {
  const match = styleOf(el).match(/font-size\s*:\s*([\d.]+)\s*(pt|px)/);
  if (!match) return 0;
  return match[2] === "px" ? Number(match[1]) * 0.75 : Number(match[1]);
}

/** Les listes de Word et OneNote sont des paragraphes « mso-list » avec une puce dessinée : on en refait de vraies listes. */
function rebuildOfficeLists(doc: Document) {
  const items = [...doc.querySelectorAll("p")].filter((p) => /mso-list\s*:\s*l\d+ level\d+/i.test(styleOf(p)) || /MsoList/i.test(p.className));
  let currentList: HTMLElement | null = null;
  let previous: Element | null = null;
  for (const p of items) {
    const level = Number(styleOf(p).match(/level(\d+)/)?.[1] ?? 1);
    const marker = p.querySelector("span[style*='mso-list'][style*='Ignore' i]")?.textContent?.trim() ?? "";
    p.querySelectorAll("span[style*='mso-list'][style*='Ignore' i]").forEach((s) => s.remove());
    const ordered = /^(\d+|[a-z]|[ivx]+)[.)]/i.test(marker);
    const li = doc.createElement("li");
    while (p.firstChild) li.appendChild(p.firstChild);
    // Nouvelle liste si ce paragraphe ne suit pas directement le précédent.
    const contiguous = previous && previous.nextElementSibling === p;
    if (!currentList || !contiguous) {
      currentList = doc.createElement(ordered ? "ol" : "ul");
      currentList.dataset.level = "1";
      p.before(currentList);
    }
    let target: HTMLElement = currentList;
    for (let l = 1; l < level; l++) {
      const last = target.lastElementChild as HTMLElement | null;
      let nested = last?.querySelector(":scope > ul, :scope > ol") as HTMLElement | null;
      if (!nested) {
        nested = doc.createElement(ordered ? "ol" : "ul");
        (last ?? target).appendChild(nested);
      }
      target = nested;
    }
    target.appendChild(li);
    previous = p;
    // On garde un repère à la place du paragraphe pour tester la contiguïté du suivant.
    const marker2 = doc.createElement("span");
    marker2.hidden = true;
    p.replaceWith(marker2);
    previous = marker2;
  }
  doc.querySelectorAll("span[hidden]").forEach((s) => {
    if (!s.textContent) s.remove();
  });
}

export function cleanPastedHTML(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll(DROP).forEach((el) => el.remove());
  // Champs de Word (citation, sommaire) : on garde leur texte, sans le cadre.
  doc.querySelectorAll("w\\:sdt").forEach((el) => el.replaceWith(...el.childNodes));
  // Commentaires conditionnels d'Office.
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_COMMENT);
  const comments: Node[] = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach((c) => c.parentNode?.removeChild(c));

  rebuildOfficeLists(doc);

  // Titres : classes Office, ou paragraphes courts écrits en grand.
  doc.querySelectorAll("p").forEach((p) => {
    const text = p.textContent?.trim() ?? "";
    if (!text || text.length > 140 || p.querySelector("img")) return;
    const cls = p.className;
    const size = Math.max(fontSize(p), ...[...p.querySelectorAll("span, font")].map(fontSize));
    let level = 0;
    if (/MsoTitle|Heading1|Titre1/i.test(cls) || size >= 20) level = 1;
    else if (/Heading2|Titre2|MsoSubtitle/i.test(cls) || size >= 15) level = 2;
    else if (/Heading3|Titre3/i.test(cls) || size >= 13.5) level = 3;
    if (!level) return;
    const h = doc.createElement(`h${level}`);
    h.innerHTML = p.innerHTML;
    p.replaceWith(h);
  });

  // Google Docs entoure tout d'un <b style="font-weight:normal">.
  doc.querySelectorAll("b[style*='font-weight:normal'], b[style*='font-weight: normal']").forEach((b) => b.replaceWith(...b.childNodes));

  // Mise en forme exprimée en CSS (Word, OneNote, Google Docs) → balises.
  doc.querySelectorAll("span, font, a, td, p, li").forEach((el) => {
    const style = styleOf(el);
    if (!style) return;
    if (/font-weight\s*:\s*(bold|[6-9]00)/.test(style) && !el.closest("b, strong, h1, h2, h3")) wrap(el, "b");
    if (/font-style\s*:\s*italic/.test(style) && !el.closest("i, em")) wrap(el, "i");
    if (/text-decoration[^;]*underline/.test(style) && el.tagName !== "A") wrap(el, "u");
    if (/text-decoration[^;]*line-through/.test(style)) wrap(el, "s");
  });


  // Paragraphes vides en série et attributs inutiles.
  doc.querySelectorAll("p").forEach((p) => {
    if (!p.textContent?.replace(/ /g, "").trim() && !p.querySelector("img, br")) p.remove();
  });
  doc.querySelectorAll("*").forEach((el) => {
    for (const attr of [...el.attributes]) {
      if (!["href", "src", "colspan", "rowspan", "alt", "start"].includes(attr.name)) el.removeAttribute(attr.name);
    }
  });
  return doc.body.innerHTML;
}

/** Texte d'une page de PDF → blocs (paragraphes recollés, puces reconnues). */
export function textToBlocks(text: string): any[] {
  // Certains PDF répètent chaque ligne (texte dessiné deux fois) : on ignore les doublons consécutifs.
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((line, i, all) => !line || line !== all[i - 1]);
  const blocks: any[] = [];
  let paragraph = "";
  const flush = () => {
    if (paragraph.trim()) blocks.push({ type: "paragraph", content: paragraph.trim() });
    paragraph = "";
  };
  for (const line of lines) {
    if (!line) {
      flush();
      continue;
    }
    const bullet = line.match(/^([•●○▪■◦‣\-–*]|\d+[.)])\s+(.*)/);
    if (bullet) {
      flush();
      blocks.push({ type: /\d/.test(bullet[1]) ? "numberedListItem" : "bulletListItem", content: bullet[2] });
      continue;
    }
    // Ligne coupée au milieu d'une phrase : on la recolle à la précédente.
    const last = blocks[blocks.length - 1];
    if (!paragraph && last?.type?.endsWith("ListItem") && /^[a-zà-ÿ(]/.test(line)) {
      last.content += ` ${line}`;
      continue;
    }
    paragraph = paragraph ? (/[.!?:;]$/.test(paragraph) ? `${paragraph}\n${line}` : `${paragraph} ${line}`) : line;
    if (/[.!?]$/.test(line) && paragraph.length > 280) flush();
  }
  flush();
  return blocks.flatMap((b) =>
    b.type === "paragraph" && b.content.includes("\n")
      ? b.content.split("\n").map((c: string) => ({ type: "paragraph", content: c }))
      : [b],
  );
}
