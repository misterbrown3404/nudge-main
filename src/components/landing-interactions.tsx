"use client";

import { BookOpen, Check, CheckCheck, Code2, Download, Dumbbell, Menu, Sparkles, X } from "lucide-react";
import { createContext, useContext, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { categories, goals, type Category } from "@/lib/goals";

const StartContext = createContext<(category?: Category) => void>(() => {});
const DRAFT_KEY = "nudge.goal-draft.v1";
const categoryIcons = { coding: Code2, gym: Dumbbell, learning: BookOpen };
type Draft = { category: Category; title: string; visibility: "private" | "squad" | "public" };

const mobileLayoutQuery = "(max-width: 900px)";
function subscribeToLayout(onChange: () => void) {
  const query = window.matchMedia(mobileLayoutQuery);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
function useMobileLayout() {
  return useSyncExternalStore(subscribeToLayout, () => window.matchMedia(mobileLayoutQuery).matches, () => false);
}

function readDraft(): Draft | null {
  try {
    const value = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
    if (value && categories.includes(value.category) && typeof value.title === "string" && value.title.length <= 100 && ["private", "squad", "public"].includes(value.visibility)) return value;
  } catch { /* Storage may be disabled; the starter remains usable. */ }
  return null;
}

export function LandingExperience({ children }: { children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [category, setCategory] = useState<Category>("coding");
  const [title, setTitle] = useState("");
  const [visibility, setVisibility] = useState<Draft["visibility"]>("squad");
  const [saved, setSaved] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [titleError, setTitleError] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousOverflow = useRef<string | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (!dialog.current?.open) return;
    dialog.current.querySelector(".dialog-content")?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [saved]);

  useEffect(() => () => {
    if (previousOverflow.current !== null) document.body.style.overflow = previousOverflow.current;
  }, []);

  function open(selectedCategory?: Category) {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const draft = readDraft();
    const nextCategory = selectedCategory || draft?.category || "coding";
    setCategory(nextCategory);
    setTitle(draft && (!selectedCategory || draft.category === selectedCategory) ? draft.title : "");
    setVisibility(draft?.visibility || "squad");
    setSaved(false);
    setStorageError(false);
    setTitleError(false);
    dialog.current?.showModal();
    dialog.current?.querySelector<HTMLElement>(".dialog-content")?.scrollTo(0, 0);
    previousOverflow.current ??= document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }

  function close() {
    dialog.current?.close();
    document.body.style.overflow = previousOverflow.current ?? "";
    previousOverflow.current = null;
    trigger.current?.focus();
  }

  function downloadCard() {
    const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[char]!));
    const words = title.trim().split(/\s+/);
    const lines: string[] = [];
    for (const word of words) {
      const last = lines.length - 1;
      if (last < 0 || `${lines[last]} ${word}`.length > 27) lines.push(word);
      else lines[last] += ` ${word}`;
    }
    const renderedLines = lines.slice(0, 5).map((line, index) => `<text x="64" y="${200 + index * 62}" font-family="sans-serif" font-weight="700" font-size="48" fill="#ffffff">${escape(line)}</text>`).join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="720" viewBox="0 0 1080 720"><rect width="1080" height="720" rx="40" fill="#152034"/><text x="64" y="86" font-family="sans-serif" font-weight="700" font-size="42" fill="#cff240">nudge.</text><text x="64" y="132" font-family="sans-serif" font-size="16" letter-spacing="3" fill="#d3dae3">MY DAY ONE / ${goals[category].label.toUpperCase()}</text>${renderedLines}<path d="M64 556h950" stroke="#384b65"/><text x="64" y="606" font-family="sans-serif" font-size="23" fill="#cff240">${escape(goals[category].schedule)}. One step at a time.</text><text x="64" y="662" font-family="sans-serif" font-size="18" fill="#d3dae3">A goal I’m choosing to show up for. This is my starting point.</text></svg>`;
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "my-nudge-day-one.svg";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <StartContext.Provider value={open}>{children}<dialog ref={dialog} className="starter-dialog" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === event.currentTarget) { const rect = event.currentTarget.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close(); } }}><div className="dialog-toolbar"><button className="dialog-close" aria-label="Close goal starter" onClick={close}><X size={22} /></button></div><div className="dialog-content">{saved ? <div className="starter-success"><span className="success-mark"><CheckCheck size={28} /></span><p className="eyebrow">THERE’S YOUR DAY ONE.</p><h2 id={titleId} ref={heading} tabIndex={-1}>A small start.<br />A real intention.</h2><div className="saved-goal"><span>{goals[category].label} / {goals[category].schedule}</span><h3>{title}</h3><p>{visibility === "private" ? "Just for you, for now." : visibility === "squad" ? "A goal to bring your people into." : "A goal you’re ready to share."}</p></div><p role="status">Your draft is saved on this device. Nudge accounts and live tracking are coming next. Nothing has been published.</p><button className="button button-dark" onClick={downloadCard}>Download my goal card<Download size={18} /></button><button className="text-button edit-draft" onClick={() => setSaved(false)}>Edit my draft</button></div> : <form onSubmit={event => { event.preventDefault(); const nextTitle = title.trim(); if (!nextTitle) { setTitleError(true); dialog.current?.querySelector<HTMLInputElement>("#starter-title")?.focus(); return; } try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ category, title: nextTitle, visibility })); setTitle(nextTitle); setSaved(true); setStorageError(false); } catch { setStorageError(true); } }}><p className="eyebrow">LET’S MAKE IT A LITTLE MORE REAL</p><h2 id={titleId} ref={heading} tabIndex={-1}>What’s your<br />day one?</h2><p className="starter-intro">Try the goal starter. Save a draft here, then take your first step.</p><label className="field-label" htmlFor="starter-category">Pick your lane</label><select id="starter-category" value={category} onChange={event => setCategory(event.target.value as Category)}>{categories.map(value => <option key={value} value={value}>{goals[value].label}</option>)}</select><label className="field-label" htmlFor="starter-title">Something you want to follow through on</label><input id="starter-title" value={title} onChange={event => { setTitle(event.target.value); setTitleError(false); }} aria-invalid={titleError || undefined} aria-describedby={titleError ? "starter-title-error" : "starter-title-hint"} placeholder={goals[category].title} maxLength={100} required autoComplete="off" />{titleError ? <p className="form-error" id="starter-title-error" role="alert">Give your goal a name so you can find it later.</p> : null}<p className="field-hint" id="starter-title-hint">Keep it specific. You can change your mind later.</p><label className="field-label" htmlFor="starter-visibility">Who would you bring along?</label><select id="starter-visibility" value={visibility} onChange={event => setVisibility(event.target.value as Draft["visibility"])}><option value="private">Private</option><option value="squad">Friends</option><option value="public">Public</option></select>{storageError ? <p className="form-error" role="alert">Your browser couldn’t save the draft. Allow site storage and try again. Your text is still here.</p> : null}<button className="button button-dark starter-submit" type="submit">Save my starting point</button><p className="starter-disclosure">Saved only on this device. No account, payment, or public post is created.</p></form>}</div></dialog></StartContext.Provider>;
}

export function StartButton({ children, className = "", category }: { children: React.ReactNode; className?: string; category?: Category }) {
  const start = useContext(StartContext);
  return <button className={className} onClick={() => start(category)}>{children}</button>;
}

export function MobileMenu() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const mobile = useMobileLayout();

  useEffect(() => {
    if (!open) return;
    function closeFromOutside(event: PointerEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeFromOutside);
    return () => document.removeEventListener("pointerdown", closeFromOutside);
  }, [open]);

  useEffect(() => { if (!mobile) setOpen(false); }, [mobile]);

  return <div ref={menu} className="mobile-menu" onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); setOpen(false); toggle.current?.focus(); } }} onBlur={event => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}><button ref={toggle} className="menu-toggle" aria-expanded={open} aria-controls={id} aria-label={open ? "Close navigation" : "Open navigation"} onClick={() => setOpen(value => !value)}>{open ? <X size={23} /> : <Menu size={23} />}</button><nav hidden={!open} id={id} className="mobile-nav" aria-label="Mobile navigation"><a href="#how-it-works" onClick={() => setOpen(false)}>How it works</a><a href="#find-your-goal" onClick={() => setOpen(false)}>Find your goal</a><a href="#your-people" onClick={() => setOpen(false)}>Your people</a><a href="/community/" onClick={() => setOpen(false)}>Community</a><a href="/integrations/" onClick={() => setOpen(false)}>Integrations</a><a href="#questions" onClick={() => setOpen(false)}>Questions</a></nav></div>;
}

export function GoalExplorer() {
  const [category, setCategory] = useState<Category>("coding");
  const mobile = useMobileLayout();
  const goal = goals[category];
  const Icon = categoryIcons[category];
  const id = useId();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  return <section className="explore-section" id="find-your-goal" aria-labelledby="explore-title"><div className="container"><div className="explore-heading reveal"><div><p className="eyebrow">02 / ONE PLATFORM. YOUR KIND OF PROGRESS.</p><h2 id="explore-title">What’s your<br /><span>“I’m finally doing it”?</span></h2></div><p>Three ways in. A thousand reasons to start.<br />Pick your lane and picture your day one.</p></div><div className="explorer-layout"><div className="explore-tabs" role="tablist" aria-label="Explore goal categories" aria-orientation={mobile ? "horizontal" : "vertical"}>{categories.map((value, index) => { const TabIcon = categoryIcons[value]; return <button key={value} ref={element => { tabs.current[index] = element; }} role="tab" id={`${id}-${value}-tab`} aria-controls={`${id}-panel`} aria-selected={category === value} tabIndex={category === value ? 0 : -1} className={`category-tab${category === value ? " active" : ""}`} onClick={() => setCategory(value)} onKeyDown={event => { let next = index; if (event.key === "ArrowDown" || event.key === "ArrowRight") next = (index + 1) % categories.length; else if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = (index + categories.length - 1) % categories.length; else if (event.key === "Home") next = 0; else if (event.key === "End") next = categories.length - 1; else return; event.preventDefault(); setCategory(categories[next]); tabs.current[next]?.focus(); }}><span className="category-tab-icon"><TabIcon size={24} /></span><span>{goals[value].label}<small>{value === "coding" ? "From idea to shipped." : value === "gym" ? "Build your kind of strong." : "Make curiosity a habit."}</small></span></button>; })}<div className="explore-little-note"><Sparkles size={17} /><p>Start with a template.<br />Make every step your own.</p></div></div><div className={`goal-example goal-example-${category}`} role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${category}-tab`} tabIndex={0}><div className="example-topline"><span><Icon size={16} /> {goal.tag}</span><span className="example-tag">EXAMPLE PLAN</span></div><h3>{goal.title}</h3><p className="example-description">{goal.description}</p><div className="goal-facts"><span>{goal.duration}</span><span>{goal.schedule}</span></div><ol className="example-roadmap">{goal.tasks.map((task, index) => <li key={`${category}-${task}`}><span>{String(index + 1).padStart(2, "0")}</span>{task}</li>)}</ol><div className="example-proof"><Check size={15} /><span>Proof: {goal.proof}</span></div><div className="example-bottom"><StartButton className="button button-dark" category={category}>Make this my starting point</StartButton><span>{goal.note}</span></div></div></div></div></section>;
}

export function MotionObserver() {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) { entry.target.classList.add("is-visible"); observer.unobserve(entry.target); }
    }, { threshold: 0.12 });
    document.querySelectorAll(".reveal").forEach(element => observer.observe(element));
    return () => observer.disconnect();
  }, []);
  return null;
}
