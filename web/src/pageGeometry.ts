// Géométrie et typographie d'une feuille, partagées par la vue « Mise en page », l'export PDF et l'export Word :
// ce qu'on voit à l'écran est ce qui sort.

/** Pixels CSS par millimètre (96 ppp). */
export const MM = 96 / 25.4;

export const SHEET = {
  widthMm: 210,
  heightMm: 297,
  marginMm: 20,
};

export const PAGE_W = SHEET.widthMm * MM;
export const PAGE_H = SHEET.heightMm * MM;
export const MARGIN = SHEET.marginMm * MM;
/** Largeur utile du texte (≈ 642 px, 17 cm). */
export const BODY_W = PAGE_W - 2 * MARGIN;

/** Tailles en points : texte, titre de la page, puis titres de niveau 1 à 4. */
export const TYPE = { body: 11, title: 24, h1: 18, h2: 15, h3: 13, h4: 11.5 };

/** Marges pour Word, en vingtièmes de point. */
export const MARGIN_TWIPS = Math.round((SHEET.marginMm / 25.4) * 1440);
