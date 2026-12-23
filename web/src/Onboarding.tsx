import "./onboarding.css";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Camera, Check, Copy, Mic, RotateCw, X } from "lucide-react";
import { call, isNative } from "./bridge";
import { useAgentStatus } from "./ai";
import { composing } from "./keys";
import { courseIcon, dismissChecklist, STEPS, SUGGESTED_COURSES, useOnboarding } from "./onboardingStore";

const Keys = ({ keys }: { keys: string[] }) => (
  <span className="ob-keys">
    {keys.map((k, i) => (
      <kbd key={i}>{k}</kbd>
    ))}
  </span>
);

// ---------------------------------------------------------------------------
// Accueil du premier lancement : cinq écrans courts, tout au clavier (↵ pour continuer, Échap pour passer).

export function Welcome({ onDone }: { onDone(courses: { title: string; icon: string }[]): void }) {
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [courses, setCourses] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const total = 5;
  const clean = (name: string) => name.trim().replace(/\s+/g, " ");
  const has = (title: string) => courses.some((c) => c.toLowerCase() === title.toLowerCase());

  // Cours tapé mais pas validé avec ↵ : « Continuer » le garde.
  const named = () => {
    const title = clean(draft);
    return title && !has(title) ? [...courses, title] : courses;
  };
  const go = (next: number) => {
    setCourses(named());
    setDraft("");
    setDirection(next > step ? 1 : -1);
    setStep(Math.max(0, Math.min(total - 1, next)));
  };
  // Une seule fois : un double clic ou un double ↵ créait les pages en double.
  const finished = useRef(false);
  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    onDone(named().map((title) => ({ title, icon: courseIcon(title) })));
  };

  const addCourse = (name: string) => {
    const title = clean(name);
    if (!title || has(title)) return;
    setCourses((list) => [...list, title]);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Déjà traitée par un champ (ajout d'un cours avec ↵) : on ne passe pas à l'étape suivante.
      if (e.defaultPrevented || composing(e)) return;
      const typing = e.target instanceof HTMLInputElement && (e.target as HTMLInputElement).value.trim() !== "";
      if (e.key === "Enter" && !typing) {
        e.preventDefault();
        if (step === total - 1) finish();
        else go(step + 1);
      } else if (e.key === "Escape") {
        e.preventDefault();
        finish();
      } else if (e.key === "ArrowLeft" && !(e.target instanceof HTMLInputElement) && step > 0) {
        go(step - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="ob" role="dialog" aria-label="Bienvenue dans Amphi">
      <div className="ob-progress" aria-hidden>
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={i === step ? "on" : i < step ? "done" : ""} />
        ))}
      </div>
      <button className="ob-skip" onClick={finish}>
        Passer <kbd>esc</kbd>
      </button>

      <div className="ob-stage">
        <section key={step} className={`ob-step ${direction > 0 ? "from-right" : "from-left"}`}>
          {step === 0 && <Intro />}
          {step === 1 && (
            <Courses
              courses={courses}
              draft={draft}
              setDraft={setDraft}
              onAdd={addCourse}
              onRemove={(c) => setCourses((list) => list.filter((x) => x !== c))}
            />
          )}
          {step === 2 && <Agents />}
          {step === 3 && <InClass />}
          {step === 4 && <Ready courses={courses} />}
        </section>
      </div>

      <footer className="ob-foot">
        <button className={`ob-back${step === 0 ? " hidden" : ""}`} onClick={() => go(step - 1)} tabIndex={step === 0 ? -1 : 0}>
          <ArrowLeft size={15} /> Retour
        </button>
        <button className="ob-next" onClick={() => (step === total - 1 ? finish() : go(step + 1))}>
          {step === 0 ? "Commencer" : step === total - 1 ? "Ouvrir Amphi" : "Continuer"} <ArrowRight size={15} />
          <kbd>↵</kbd>
        </button>
      </footer>
    </div>
  );
}

function Intro() {
  return (
    <div className="ob-intro">
      <h1 className="ob-mark" aria-label="Amphi">
        {"Amphi".split("").map((l, i) => (
          <span key={i} style={{ animationDelay: `${80 + i * 55}ms` }}>
            {l}
          </span>
        ))}
      </h1>
      <p className="ob-lead">Tes cours, au clavier.</p>
      <p className="ob-sub">Prendre des notes en amphi, photographier les diapos, enregistrer le prof, puis réviser avec l'IA. Tout reste sur ton Mac.</p>
    </div>
  );
}

function Courses(props: { courses: string[]; draft: string; setDraft(v: string): void; onAdd(c: string): void; onRemove(c: string): void }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const suggestions = SUGGESTED_COURSES.filter((s) => !props.courses.some((c) => c.toLowerCase() === s.toLowerCase()));
  return (
    <div>
      <h2 className="ob-title">Quels cours suis-tu ce semestre ?</h2>
      <p className="ob-sub">Chacun aura sa page dans le dossier « Cours ». Tu pourras en ajouter plus tard.</p>
      <div className="ob-field" onClick={() => input.current?.focus()}>
        {props.courses.map((c) => (
          <span key={c} className="ob-chip">
            <span aria-hidden>{courseIcon(c)}</span> {c}
            <button onClick={() => props.onRemove(c)} aria-label={`Retirer ${c}`}>
              <X size={11} strokeWidth={2.5} />
            </button>
          </span>
        ))}
        <input
          ref={input}
          value={props.draft}
          placeholder={props.courses.length ? "Un autre…" : "Ex. : Stratégie, puis ↵"}
          onChange={(e) => props.setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if ((e.key === "Enter" || e.key === ",") && props.draft.trim()) {
              e.preventDefault();
              props.onAdd(props.draft);
              props.setDraft("");
            } else if (e.key === "Backspace" && !props.draft && props.courses.length) {
              props.onRemove(props.courses[props.courses.length - 1]);
            }
          }}
        />
      </div>
      <div className="ob-suggest">
        {suggestions.slice(0, 6).map((s, i) => (
          <button key={s} style={{ animationDelay: `${i * 35}ms` }} onClick={() => props.onAdd(s)}>
            + {s}
          </button>
        ))}
      </div>
    </div>
  );
}

function Agents() {
  const status = useAgentStatus();
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    if (isNative) void call("detectAgents");
  }, []);
  const row = (name: "claude" | "codex", label: string, fix: string) => {
    const s = status?.[name];
    const state = !status ? "wait" : !s?.installed ? "missing" : s.loggedIn ? "ok" : "off";
    return (
      <div className={`ob-agent ${state}`}>
        <span className="ob-agent-dot" aria-hidden>
          {state === "ok" ? <Check size={12} strokeWidth={3} /> : null}
        </span>
        <span className="ob-agent-name">{label}</span>
        <span className="ob-agent-state">{state === "ok" ? "Prêt" : state === "off" ? "Pas connecté" : state === "missing" ? "Pas installé" : "Vérification…"}</span>
        {state === "off" && <span className="ob-agent-fix">{fix}</span>}
      </div>
    );
  };
  return (
    <div>
      <h2 className="ob-title">Tes agents IA</h2>
      <p className="ob-sub">Amphi utilise Claude et Codex déjà installés sur ton Mac, avec tes abonnements. Rien à payer en plus.</p>
      <div className="ob-agents">
        {row("claude", "Claude", "Dans le Terminal : claude puis /login")}
        {row("codex", "Codex", "Ouvre ChatGPT et connecte-toi")}
      </div>
      <div className="ob-row">
        <button
          className="ob-ghost"
          onClick={async () => {
            await navigator.clipboard?.writeText("claude").catch(() => call("copyText", { text: "claude" }));
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1400);
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />} Copier « claude »
        </button>
        <button
          className="ob-ghost"
          onClick={async () => {
            setChecking(true);
            await call("detectAgents").catch(() => undefined);
            window.setTimeout(() => setChecking(false), 1200);
          }}
        >
          <RotateCw size={14} className={checking ? "ob-spin" : ""} /> Vérifier à nouveau
        </button>
      </div>
      <p className="ob-note">Un seul suffit pour commencer. Tu changes d'agent d'un clic en bas de la barre latérale.</p>
    </div>
  );
}

function InClass() {
  const [mic, setMic] = useState<"unknown" | "granted" | "denied">("unknown");
  useEffect(() => {
    if (isNative) void call<"unknown" | "granted" | "denied">("micStatus").then((s) => s && setMic(s));
  }, []);
  return (
    <div>
      <h2 className="ob-title">En amphi</h2>
      <p className="ob-sub">Les deux gestes qui changent tout.</p>
      <div className="ob-cards">
        <div className="ob-card" style={{ animationDelay: "60ms" }}>
          <Camera size={18} />
          <div>
            <strong>La diapo en photo</strong>
            <p>L'appareil de ton iPhone s'ouvre, la photo arrive à ton curseur, redressée et lisible. Si la connexion coince : envoie-la par AirDrop, elle s'insère pareil.</p>
          </div>
          <Keys keys={["⇧", "⌘", "P"]} />
        </div>
        <div className="ob-card" style={{ animationDelay: "120ms" }}>
          <Mic size={18} />
          <div>
            <strong>Le cours enregistré</strong>
            <p>Transcrit en direct sur ton Mac. Chaque note est reliée au moment où le prof parlait, et l'IA complète ce que tu as raté.</p>
            {isNative && (
              <button
                className={`ob-ghost small${mic === "granted" ? " done" : ""}`}
                disabled={mic === "granted"}
                onClick={async () => setMic((await call<boolean>("requestMic")) ? "granted" : "denied")}
              >
                {mic === "granted" ? (
                  <>
                    <Check size={13} /> Micro autorisé
                  </>
                ) : mic === "denied" ? (
                  "Micro refusé : Réglages Système › Confidentialité › Micro"
                ) : (
                  "Autoriser le micro maintenant"
                )}
              </button>
            )}
          </div>
          <Keys keys={["⌥", "⌘", "R"]} />
        </div>
      </div>
    </div>
  );
}

function Ready({ courses }: { courses: string[] }) {
  return (
    <div>
      <h2 className="ob-title">C'est prêt.</h2>
      <p className="ob-sub">
        {courses.length
          ? `${courses.length} cours rangé${courses.length > 1 ? "s" : ""} dans « Cours », et une page pour prendre la main.`
          : "Une page pour prendre la main t'attend."}{" "}
        Le reste s'apprend en faisant : la carte « Prise en main », en bas à gauche, se coche toute seule.
      </p>
      <div className="ob-essentials">
        {STEPS.slice(0, 4).map((s, i) => (
          <div key={s.id} className="ob-essential" style={{ animationDelay: `${60 + i * 50}ms` }}>
            <Keys keys={s.keys} />
            <span>{s.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Carte « Prise en main », en bas de la barre latérale.

export function Checklist() {
  const ob = useOnboarding();
  const [open, setOpen] = useState(false);
  const [just, setJust] = useState<string | null>(null);
  const seen = useRef<number | null>(null);
  const box = useRef<HTMLDivElement>(null);

  // Un clic ailleurs referme la liste.
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);

  // Un geste coché : la carte le montre un instant.
  useEffect(() => {
    if (!ob.loaded) return;
    if (seen.current !== null && ob.done.length > seen.current) {
      const last = STEPS.find((s) => s.id === ob.done[ob.done.length - 1]);
      setJust(last?.label ?? null);
      const t = window.setTimeout(() => setJust(null), 2600);
      seen.current = ob.done.length;
      return () => window.clearTimeout(t);
    }
    seen.current = ob.done.length;
  }, [ob.done.length, ob.loaded]);

  if (!ob.loaded || ob.dismissed || !ob.welcomed) return null;
  const count = ob.done.length;
  const all = count >= STEPS.length;
  const ratio = count / STEPS.length;

  return (
    <div className={`ob-check${open ? " open" : ""}${all ? " all" : ""}`} ref={box}>
      {open && (
        <div className="ob-check-list" role="list">
          {STEPS.map((s, i) => {
            const done = ob.done.includes(s.id);
            return (
              <div key={s.id} role="listitem" className={`ob-check-item${done ? " done" : ""}`} title={s.hint} style={{ animationDelay: `${i * 25}ms` }}>
                <span className="ob-tick" aria-hidden>
                  <Check size={10} strokeWidth={3.5} />
                </span>
                <span className="ob-check-label">{s.label}</span>
                <Keys keys={s.keys} />
              </div>
            );
          })}
          <button className="ob-check-hide" onClick={dismissChecklist}>
            Masquer la prise en main
          </button>
        </div>
      )}
      <button className="ob-check-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <svg className="ob-ring" viewBox="0 0 20 20" aria-hidden>
          <circle cx="10" cy="10" r="8" className="track" />
          <circle cx="10" cy="10" r="8" className="bar" style={{ strokeDashoffset: 50.27 * (1 - ratio) }} />
        </svg>
        <span className="ob-check-title" key={just ?? "title"}>
          {just ? (
            <>
              <Check size={12} strokeWidth={3} /> {just}
            </>
          ) : all ? (
            "Tu connais l'essentiel"
          ) : (
            "Prise en main"
          )}
        </span>
        <span className="ob-check-count">
          {count}/{STEPS.length}
        </span>
      </button>
      {all && !open && (
        <button className="ob-check-x" onClick={dismissChecklist} aria-label="Masquer">
          <X size={12} />
        </button>
      )}
    </div>
  );
}

