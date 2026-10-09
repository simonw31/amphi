import { useEffect, useState } from "react";
import "./screens-base.css";
import "./screens-settings.css";
import { Check, Copy, Eye, ExternalLink, FileDown, FileText, FileType2, Globe, Hash, Info, Share2, X } from "lucide-react";
import { PreviewSurface } from "./FileView";
import { call, type PageMeta } from "./bridge";
import { buildDocx, buildMarkdown, buildPrintHTML, collectPages } from "./exportDoc";

export type ExportFormat = "pdf" | "docx" | "onedrive" | "google" | "md" | "html";

type GoogleStatus = { configured: boolean; connected: boolean; email: string | null };
type DocLink = { id: string; url: string; at: number; shared: boolean };

async function readLinks(): Promise<Record<string, DocLink>> {
  try {
    return JSON.parse((await call<string | null>("getPref", { key: "google.docs" })) ?? "{}");
  } catch {
    return {};
  }
}

/** Exporte une page ou un cours entier (la page et ses sous-pages). */
export function ExportDialog({
  page,
  pages,
  initial,
  live,
  onClose,
  onToast,
  onOpenSettings,
}: {
  page: PageMeta;
  pages: PageMeta[];
  initial?: ExportFormat;
  /** Blocs à jour de la page ouverte (sinon on lit ce qui est enregistré). */
  live?: () => Promise<any[] | null>;
  onClose(): void;
  onToast(message: string): void;
  onOpenSettings(): void;
}) {
  const hasChildren = pages.some((p) => p.parentId === page.id);
  const [format, setFormat] = useState<ExportFormat>(initial ?? "google");
  const [withChildren, setWithChildren] = useState(hasChildren && page.view === "folder");
  const [share, setShare] = useState(false);
  const [google, setGoogle] = useState<GoogleStatus | null>(null);
  const [oneDrive, setOneDrive] = useState(false);
  const [link, setLink] = useState<DocLink | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ message: string; url?: string } | null>(null);
  // Aperçu : fichier temporaire (PDF ou Word) affiché tel qu'il sera enregistré ou envoyé.
  const [preview, setPreview] = useState<{ path: string; format: ExportFormat; docx?: string; key: string } | null>(null);

  const key = `${page.id}${withChildren ? ":all" : ""}`;
  const previewKey = `${key}|${format}`;
  const canPreview = format === "pdf" || format === "docx" || format === "onedrive" || (format === "google" && google?.connected);

  const gather = async () => {
    const blocks = live ? await live() : null;
    return collectPages(page.id, withChildren, pages, blocks ? { id: page.id, blocks } : undefined);
  };

  const makePreview = async () => {
    setBusy("Préparation de l'aperçu…");
    setResult(null);
    try {
      const exportPages = await gather();
      if (format === "pdf") {
        const path = await call<string | null>("exportDocument", { format: "pdf", title: page.title || "Sans titre", html: await buildPrintHTML(exportPages), destination: "temp" });
        if (path) setPreview({ path, format, key: previewKey });
      } else {
        const docx = await buildDocx(exportPages);
        const path = await call<string | null>("exportDocument", { format: "docx", title: page.title || "Sans titre", html: docx, destination: "temp" });
        if (path) setPreview({ path, format, docx, key: previewKey });
      }
    } catch (error) {
      setResult({ message: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(null);
    }
  };

  // L'aperçu ne correspond plus si on change de format ou de périmètre.
  useEffect(() => {
    if (preview && preview.key !== previewKey) setPreview(null);
  }, [previewKey, preview]);

  useEffect(() => {
    call<GoogleStatus>("googleStatus").then(setGoogle);
    call<boolean>("hasOneDrive").then(setOneDrive);
    call<string | null>("getPref", { key: "export.share" }).then((v) => setShare(v === "1"));
  }, []);

  useEffect(() => {
    readLinks().then((links) => setLink(links[key] ?? null));
  }, [key]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const run = async () => {
    setBusy("Préparation…");
    setResult(null);
    try {
      const name = page.title || "Sans titre";
      // Déjà construit pour l'aperçu : on enregistre ou on envoie exactement ce fichier.
      if (preview && preview.key === previewKey && (format === "pdf" || format === "docx")) {
        const saved = await call<string | null>("saveFileAs", { path: preview.path, name: `${name}.${format}` });
        if (saved) setResult({ message: format === "pdf" ? "PDF enregistré." : "Document Word enregistré." });
        return;
      }
      const exportPages = preview?.docx && preview.key === previewKey ? [] : await gather();
      if (format === "google" && google?.connected) {
        setBusy("Construction du document…");
        const data = preview?.docx && preview.key === previewKey ? preview.docx : await buildDocx(exportPages);
        setBusy(link ? "Mise à jour du Google Doc…" : "Création du Google Doc…");
        const uploaded = await call<{ id: string; url: string; shared: boolean }>("googleUpload", { data, name, fileId: link?.id, share });
        const links = await readLinks();
        const next: DocLink = { id: uploaded.id, url: uploaded.url, at: Date.now(), shared: uploaded.shared || Boolean(link?.shared) };
        links[key] = next;
        await call("setPref", { key: "google.docs", value: JSON.stringify(links) });
        setLink(next);
        if (next.shared) await call("copyText", { text: uploaded.url });
        setResult({
          message: next.shared ? "Google Doc prêt, lien de partage copié : colle-le à tes amis." : "Google Doc prêt, il s'ouvre dans ton navigateur.",
          url: uploaded.url,
        });
      } else if (format === "google") {
        // Sans compte Google connecté : on copie la page mise en forme et on ouvre un document vide.
        setBusy("Mise en forme pour Google Docs…");
        const html = await buildPrintHTML(exportPages, true);
        await call("copyRichHTML", { html, plain: buildMarkdown(exportPages) });
        await call("openURL", { url: "https://docs.new" });
        setResult({ message: "Page copiée : colle-la (⌘V) dans le document Google qui vient de s'ouvrir." });
      } else if (format === "docx" || format === "onedrive") {
        setBusy("Construction du document Word…");
        const data = preview?.docx && preview.key === previewKey ? preview.docx : await buildDocx(exportPages);
        const path = await call<string | null>("exportDocument", { format: "docx", title: name, html: data, destination: format === "onedrive" ? "onedrive" : "ask" });
        if (path) setResult({ message: format === "onedrive" ? "Enregistré dans OneDrive › Amphi." : "Document Word enregistré." });
      } else if (format === "md") {
        const path = await call<string | null>("exportDocument", { format: "md", title: name, markdown: buildMarkdown(exportPages), destination: "ask" });
        if (path) setResult({ message: "Fichier Markdown enregistré." });
      } else {
        setBusy(format === "pdf" ? "Mise en page du PDF…" : "Construction de la page HTML…");
        const html = await buildPrintHTML(exportPages);
        const path = await call<string | null>("exportDocument", { format, title: name, html, destination: "ask" });
        if (path) setResult({ message: format === "pdf" ? "PDF enregistré." : "Page HTML enregistrée." });
      }
    } catch (error) {
      setResult({ message: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(null);
    }
  };

  const formats: { id: ExportFormat; label: string; sub: string; icon: React.ReactNode; hidden?: boolean }[] = [
    {
      id: "google",
      label: "Google Docs",
      sub: google?.connected ? `Créé directement dans ton Drive${google.email ? ` (${google.email})` : ""}` : "Copier-coller (connecte Google pour l'envoi direct)",
      icon: <Globe size={18} />,
    },
    { id: "docx", label: "Word", sub: "Fichier .docx fidèle (encadrés, tableaux, images)", icon: <FileText size={18} /> },
    { id: "onedrive", label: "Word dans OneDrive", sub: "Rangé dans OneDrive › Amphi", icon: <FileText size={18} />, hidden: !oneDrive },
    { id: "pdf", label: "PDF", sub: "Format A4, prêt à imprimer", icon: <FileType2 size={18} /> },
    { id: "md", label: "Markdown", sub: "Texte portable (Obsidian, Notion, GitHub…)", icon: <Hash size={18} /> },
    { id: "html", label: "Page web", sub: "Un fichier .html autonome", icon: <FileDown size={18} /> },
  ];

  const visible = formats.filter((f) => !f.hidden);
  const childCount = pages.filter((p) => p.parentId === page.id).length;

  return (
    <div className="overlay sx-overlay sx" onMouseDown={() => !busy && onClose()}>
      <div className={`sx-dialog ex${preview ? " with-preview" : ""}`} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Exporter">
        <div className="ex-main">
          <div className="sx-dialog-head">
            <h2 className="sx-dialog-title">
              Exporter
              <small className="ellipsis">{page.title || "Sans titre"}</small>
            </h2>
            <button className="sx-icon" onClick={onClose} disabled={Boolean(busy)} aria-label="Fermer">
              <X size={16} />
            </button>
          </div>

          <div className="sx-dialog-body ex-body">
            {hasChildren && (
              <div className="sx-seg ex-scope" style={{ "--i": withChildren ? 1 : 0, "--n": 2 } as React.CSSProperties}>
                <button className={!withChildren ? "on" : ""} onClick={() => setWithChildren(false)}>
                  Cette page
                </button>
                <button className={withChildren ? "on" : ""} onClick={() => setWithChildren(true)}>
                  Tout le cours ({childCount} sous-page{childCount > 1 ? "s" : ""})
                </button>
              </div>
            )}

            <div className="ex-formats" role="radiogroup" aria-label="Format">
              {visible.map((f, i) => (
                <button
                  key={f.id}
                  role="radio"
                  aria-checked={format === f.id}
                  className={`ex-format${format === f.id ? " on" : ""}`}
                  style={{ animationDelay: `${40 + i * 25}ms` }}
                  onClick={() => setFormat(f.id)}
                >
                  <span className="ex-format-icon">{f.icon}</span>
                  <span className="ex-format-text">
                    {f.label}
                    <small>{f.sub}</small>
                  </span>
                  <span className="ex-radio" aria-hidden />
                </button>
              ))}
            </div>

            {format === "google" && google?.connected && (
              <div className="sx-group ex-google">
                <label className="sx-row">
                  <span className="sx-row-text">
                    <span className="ex-inline">
                      <Share2 size={14} /> Lien de partage pour tes amis
                    </span>
                    <small>Toute personne qui a le lien peut lire et commenter. Le lien est copié automatiquement.</small>
                  </span>
                  <input
                    className="sx-switch"
                    type="checkbox"
                    checked={share}
                    onChange={(e) => {
                      setShare(e.target.checked);
                      call("setPref", { key: "export.share", value: e.target.checked ? "1" : "0" });
                    }}
                  />
                </label>
                {link && (
                  <div className="sx-row ex-link-row">
                    <span className="sx-row-text">
                      <small>
                        Déjà envoyé le {new Date(link.at).toLocaleDateString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })} : ce
                        document sera <b>mis à jour</b>, le lien reste le même.
                      </small>
                    </span>
                    <button className="sx-btn small" onClick={() => call("openURL", { url: link.url })}>
                      Ouvrir <ExternalLink size={12} />
                    </button>
                  </div>
                )}
              </div>
            )}
            {format === "google" && google && !google.connected && (
              <div className="sx-note">
                <Info size={14} />
                <span>
                  Pour créer le Google Doc directement (et un lien à partager), connecte ton compte une fois dans{" "}
                  <button className="sx-link" onClick={onOpenSettings}>
                    Réglages › Google Docs
                  </button>
                  . En attendant, la page est copiée avec sa mise en forme et tu la colles dans un document vide.
                </span>
              </div>
            )}

            {result && (
              <div className="sx-note ok ex-result" key={result.message}>
                <Check size={14} />
                <span>
                  {result.message}
                  {result.url && (
                    <span className="ex-result-actions">
                      <button className="sx-link" onClick={() => call("copyText", { text: result.url })}>
                        <Copy size={12} /> Copier le lien
                      </button>
                      <button className="sx-link" onClick={() => call("openURL", { url: result.url })}>
                        <ExternalLink size={12} /> Ouvrir
                      </button>
                    </span>
                  )}
                </span>
              </div>
            )}
          </div>

          <div className="sx-dialog-foot">
            {canPreview && (
              <button className="sx-btn quiet ex-preview-btn" onClick={() => void makePreview()} disabled={Boolean(busy)}>
                <Eye size={15} /> {preview ? "Actualiser l'aperçu" : "Aperçu"}
              </button>
            )}
            <span className="sx-gap" />
            <button className="sx-btn" onClick={onClose} disabled={Boolean(busy)}>
              Fermer
            </button>
            <button
              className="sx-btn primary"
              disabled={Boolean(busy)}
              onClick={() => {
                void run();
                if (format !== "google" || !google?.connected) onToast("Export en cours…");
              }}
            >
              {busy ? <span className="sx-spin" /> : <FileDown size={15} />}{" "}
              {busy ?? (format === "google" && link && google?.connected ? "Mettre à jour" : preview && (format === "pdf" || format === "docx") ? "Enregistrer…" : "Exporter")}
            </button>
          </div>
        </div>
        {preview && (
          <div className="export-preview-pane ex-preview">
            <div className="ex-preview-head">
              <span>Aperçu fidèle · {preview.format === "pdf" ? "PDF" : "document Word"}</span>
              <button className="sx-icon" onClick={() => setPreview(null)} aria-label="Fermer l'aperçu">
                <X size={14} />
              </button>
            </div>
            <PreviewSurface path={preview.path} covered={false} />
          </div>
        )}
      </div>
    </div>
  );
}

/** Réglages › Google Docs : identifiant client et connexion du compte. */
export function GoogleSettings() {
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [guide, setGuide] = useState(false);

  useEffect(() => {
    call<GoogleStatus>("googleStatus").then((s) => {
      setStatus(s);
      setGuide(!s?.configured);
    });
  }, []);

  const connect = async () => {
    setError("");
    setBusy(true);
    try {
      if (clientId.trim()) setStatus(await call<GoogleStatus>("googleConfigure", { clientId, clientSecret: secret }));
      setStatus(await call<GoogleStatus>("googleConnect"));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!status) return null;
  return status.connected ? (
    <div className="sx-row">
      <span className="sx-row-text">
        Connecté{status.email ? ` : ${status.email}` : ""}
        <small>Amphi ne voit que les documents qu'il crée (dossier « Amphi » de ton Drive).</small>
      </span>
      <button className="sx-btn small" onClick={async () => setStatus(await call<GoogleStatus>("googleDisconnect"))}>
        Se déconnecter
      </button>
    </div>
  ) : (
    <>
      <div className="sx-row">
        <span className="sx-row-text">
          Envoi direct vers Google Docs
          <small>Une seule fois : crée un identifiant client Google (gratuit, 5 minutes), colle-le ici, puis connecte-toi.</small>
        </span>
        <button className="sx-btn small quiet" onClick={() => setGuide((g) => !g)} aria-expanded={guide}>
          {guide ? "Masquer le guide" : "Voir le guide"}
        </button>
      </div>
      {guide && (
        <ol className="gs-guide">
          <li>
            Ouvre{" "}
            <button className="sx-link" onClick={() => call("openURL", { url: "https://console.cloud.google.com/projectcreate" })}>
              console.cloud.google.com
            </button>{" "}
            et crée un projet « Amphi ».
          </li>
          <li>
            Active l'API{" "}
            <button className="sx-link" onClick={() => call("openURL", { url: "https://console.cloud.google.com/apis/library/drive.googleapis.com" })}>
              Google Drive
            </button>
            .
          </li>
          <li>
            <button className="sx-link" onClick={() => call("openURL", { url: "https://console.cloud.google.com/auth/overview" })}>
              Écran de consentement
            </button>{" "}
            : type « Externe ». Dans « Audience », laisse le mode test et ajoute ton adresse Gmail dans « Utilisateurs test ». Google redemande la connexion tous les
            7 jours : Amphi rouvre alors la page Google tout seul.
          </li>
          <li>
            <button className="sx-link" onClick={() => call("openURL", { url: "https://console.cloud.google.com/auth/clients/create" })}>
              Identifiants › Créer un ID client OAuth
            </button>{" "}
            : type « Application de bureau ». Copie l'ID et le code secret ci-dessous.
          </li>
        </ol>
      )}
      <div className="gs-fields">
        <input
          className="sx-field"
          placeholder={status.configured ? "ID client (déjà enregistré)" : "ID client (…apps.googleusercontent.com)"}
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          aria-label="ID client"
        />
        <input className="sx-field" placeholder="Code secret du client" value={secret} onChange={(e) => setSecret(e.target.value)} type="password" aria-label="Code secret du client" />
        <button className="sx-btn primary" onClick={() => void connect()} disabled={busy || (!status.configured && !clientId.trim())}>
          {busy ? <span className="sx-spin" /> : null} Se connecter à Google
        </button>
        {busy && <small className="gs-wait">Termine la connexion dans ton navigateur, puis reviens ici.</small>}
        {error && <div className="sx-note error gs-error">{error}</div>}
      </div>
    </>
  );
}
