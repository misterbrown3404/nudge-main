"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Check, CheckCheck, ChevronRight, Code2, Dumbbell, ExternalLink, FileCheck2, Info, Layers3, ListChecks, LockKeyhole, Search, Settings2, ShieldCheck, Smartphone, Sparkles, Trash2, Users, X } from "lucide-react";
import { accessLabels, INTEGRATION_STORAGE_KEY, integrations, parseIntegrationPreferences, type Integration, type IntegrationCategory, type IntegrationPreference, type IntegrationPreferences } from "@/lib/integrations";

const categoryLabels: Record<IntegrationCategory, string> = { coding: "Coding", gym: "Gym", learning: "Learning" };
const filters = ["all", "coding", "gym", "learning"] as const;
type Filter = (typeof filters)[number];
const categoryIcons = { all: Layers3, coding: Code2, gym: Dumbbell, learning: BookOpen };

function ProviderMark({ provider, large = false }: { provider: Integration; large?: boolean }) {
  return <span className={`provider-mark provider-mark-${provider.color}${large ? " provider-mark-large" : ""}`} aria-hidden="true">{provider.id === "todoist" ? <ListChecks size={large ? 38 : 26} /> : provider.mark}</span>;
}

export function IntegrationsHub() {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [savedOnly, setSavedOnly] = useState(false);
  const [preferences, setPreferences] = useState<IntegrationPreferences>({});
  const [active, setActive] = useState<Integration | null>(null);
  const [draft, setDraft] = useState<IntegrationPreference>({ category: "learning", scope: "", target: 3, friendReview: true });
  const [feedback, setFeedback] = useState("");
  const [storageError, setStorageError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const dialogTitle = useId();
  const dialogDescription = useId();
  const todoist = integrations[0];

  useEffect(() => {
    try { setPreferences(parseIntegrationPreferences(localStorage.getItem(INTEGRATION_STORAGE_KEY))); }
    catch { setStorageError("Saved settings couldn’t be loaded. You can still explore the tools and try saving again."); }
  }, []);

  function configure(provider: Integration) {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setActive(provider);
    setDraft(preferences[provider.id] || { category: provider.category, scope: "", target: provider.defaultTarget, friendReview: provider.id === "todoist" });
    setFeedback("");
    setStorageError("");
    dialog.current?.showModal();
    document.body.style.overflow = "hidden";
  }

  function close() {
    dialog.current?.close();
    document.body.style.overflow = "";
    trigger.current?.focus();
  }

  function savePreference(event: React.FormEvent) {
    event.preventDefault();
    if (!active || active.access === "mobile" || active.access === "research") return;
    const next = { ...preferences, [active.id]: { ...draft, scope: draft.scope.trim() } };
    try {
      const validated = parseIntegrationPreferences(JSON.stringify(next));
      if (!validated[active.id]) { setStorageError("Check the target and project details, then try again."); return; }
      localStorage.setItem(INTEGRATION_STORAGE_KEY, JSON.stringify(validated));
      setPreferences(validated);
      setFeedback(`${active.name} preferences saved on this device. No account has been connected.`);
      setStorageError("");
    } catch { setStorageError("Your browser couldn’t save these settings. Your changes are still here; allow site storage and try again."); }
  }

  function removePreference() {
    if (!active) return;
    const next = { ...preferences };
    delete next[active.id];
    try {
      localStorage.setItem(INTEGRATION_STORAGE_KEY, JSON.stringify(next));
      setPreferences(next);
      setFeedback(`${active.name} preferences removed from this device. No external account was changed.`);
      setStorageError("");
    } catch { setStorageError("The saved preferences couldn’t be removed. Try again when site storage is available."); }
  }

  const normalizedQuery = query.trim().toLowerCase();
  const visible = integrations.filter(provider => (filter === "all" || provider.category === filter) && (!savedOnly || preferences[provider.id]) && `${provider.name} ${provider.category} ${provider.description} ${provider.evidence}`.toLowerCase().includes(normalizedQuery));
  const savedProviders = integrations.filter(provider => preferences[provider.id]);

  return <div className="integrations-page">
    <a className="skip-link" href="#integrations-main">Skip to content</a>
    <header className="site-header"><div className="container header-inner"><a className="wordmark" href="/" aria-label="Nudge home"><span className="brand-symbol" aria-hidden="true"><i /><i /><i /></span>nudge<span className="brand-period">.</span></a><nav className="desktop-nav" aria-label="Main navigation"><a href="/#how-it-works">How it works</a><a href="/integrations/" aria-current="page">Integrations</a></nav><a href="/" className="button button-small integration-home"><ArrowLeft size={17} />Back to Nudge</a></div></header>
    <main id="integrations-main">
      <section className="container integrations-hero" aria-labelledby="integrations-title"><div><p className="eyebrow"><span className="integration-dot" /> YOUR EVERYDAY TOOLS. A LITTLE MORE PURPOSE.</p><h1 id="integrations-title">Your tools.<br />Your kind of <span>proof.</span></h1><p className="integrations-lead">Keep doing the work where you already do it.<br className="desktop-break" /> Choose what counts. Let Nudge connect the dots.</p><a className="text-link" href="#integration-directory">Find your tools<ArrowRight size={19} /></a></div><div className="integration-map" aria-label="Illustration of tools supporting your Nudge goal"><div className="map-ring map-ring-one" /><div className="map-ring map-ring-two" /><div className="map-line line-a" /><div className="map-line line-b" /><div className="map-line line-c" /><div className="map-center"><span>nudge.</span><small>YOUR NEXT SMALL WIN</small></div><div className="map-node map-todoist"><ListChecks size={25} /><span>Todoist</span></div><div className="map-node map-code"><Code2 size={24} /><span>Code</span></div><div className="map-node map-gym"><Dumbbell size={23} /><span>Move</span></div><div className="map-label"><CheckCheck size={17} />Progress with a little context.</div><span className="map-spark" aria-hidden="true">✳</span></div></section>

      <div className="container setup-preview"><span className="setup-preview-icon"><Settings2 size={21} /></span><div><strong>A little setup. No surprise connections.</strong><p>This is a configuration preview. Preferences stay on this device; live account connections aren’t active yet.</p></div><span className="preview-pill">SETUP PREVIEW</span></div>

      <section className="container todoist-feature" aria-labelledby="todoist-feature-title"><div className="todoist-feature-copy"><p className="eyebrow"><Sparkles size={15} /> A LITTLE LOVE FOR YOUR TO-DO LIST</p><div className="todoist-name"><ProviderMark provider={todoist} /><span>Todoist</span><span className="featured-pill">FEATURED</span></div><h2 id="todoist-feature-title">A checked box.<br /><span>A step you actually took.</span></h2><p>Already planning your day in Todoist? Give those finished tasks a place in your Nudge goal. Pick a project, set your pace, and bring a friend along if you want stronger proof.</p><button className="button button-dark" onClick={() => configure(todoist)}>Set up Todoist<ArrowUpRight size={19} /></button><span className="todoist-footnote">Works for study, coding, or your gym routine.</span></div><div className="todoist-example" aria-label="Illustrative Todoist task list, not live account data"><div className="todoist-example-top"><span className="sample-label">EXAMPLE / YOUR DAY ONE</span><span><ListChecks size={16} /> A little momentum</span></div><h3>Make room for learning.</h3><div className="todoist-task"><span className="illustrative-checkbox"><Check size={15} /></span><span>Finish the next lesson<small>Learning project</small></span><span className="task-state">Done</span></div><div className="todoist-task"><span className="illustrative-checkbox"><Check size={15} /></span><span>Put one idea into practice<small>Learning project</small></span><span className="task-state">Done</span></div><div className="todoist-task task-next"><span className="illustrative-checkbox" /><span>Explain it to a friend<small>Your next small step</small></span><ArrowUpRight size={17} /></div><div className="todoist-example-footer"><ShieldCheck size={18} /><span>Done in Todoist is a submission signal.<br /><strong>Friend review can add confirmation.</strong></span></div></div></section>

      <section className="container integration-workspace" id="integration-directory" aria-labelledby="directory-title"><div className="directory-heading"><div><p className="eyebrow">A TOOL FOR YOUR KIND OF FOLLOW-THROUGH</p><h2 id="directory-title">Find your everyday backup.</h2></div><span className="directory-count">{integrations.length} tools to explore · 3 categories</span></div><div className="integration-search-row"><div className="integration-filters" aria-label="Filter integrations by category">{filters.map(value => { const Icon = categoryIcons[value]; return <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}><Icon size={17} /><span>{value === "all" ? "All tools" : categoryLabels[value]}</span><small>{value === "all" ? integrations.length : integrations.filter(provider => provider.category === value).length}</small></button>; })}</div><div className="integration-search"><Search size={18} aria-hidden="true" /><label className="visually-hidden" htmlFor="integration-search">Search integrations</label><input id="integration-search" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Find a tool or activity…" autoComplete="off" /></div></div><div className="directory-subline"><p role="status">{visible.length} {visible.length === 1 ? "tool" : "tools"}{filter === "all" ? " across your goals" : ` for ${categoryLabels[filter].toLowerCase()}`}</p><label><input type="checkbox" checked={savedOnly} onChange={event => setSavedOnly(event.target.checked)} />My saved preferences</label></div>
        <div className="integration-workspace-layout"><div className="integration-results">{visible.length ? <div className="integration-grid">{visible.map((provider, index) => <article className="integration-card" key={provider.id} style={{ "--card-delay": `${Math.min(index, 8) * 30}ms` } as React.CSSProperties}><div className="integration-card-top"><ProviderMark provider={provider} /><span className={`integration-access access-${provider.access}`}>{accessLabels[provider.access]}</span></div><div className="integration-card-name"><h3>{provider.name}</h3>{provider.id === "todoist" ? <span className="tiny-star" aria-label="Featured">✦</span> : null}</div><span className="integration-category">{categoryLabels[provider.category]}</span><p>{provider.description}</p><div className="integration-card-evidence"><FileCheck2 size={16} /><span>{provider.evidence}</span></div><div className="integration-card-bottom">{preferences[provider.id] ? <span className="preference-saved"><Check size={14} />Settings saved</span> : <span>Not connected</span>}<button onClick={() => configure(provider)} aria-label={provider.access === "mobile" || provider.access === "research" ? `Details for ${provider.name}` : `Configure ${provider.name}`}>{provider.access === "mobile" || provider.access === "research" ? "Details" : "Configure"}<ArrowUpRight size={17} /></button></div></article>)}</div> : <div className="integration-empty"><Search size={30} /><h3>A different kind of search?</h3><p>{savedOnly ? "No saved preferences match this view. Explore a tool and save its setup first." : "No tools match that search. Try a category or another activity."}</p><button className="button button-dark" onClick={() => { setQuery(""); setFilter("all"); setSavedOnly(false); }}>Show all tools<ArrowRight size={18} /></button></div>}</div>
          <aside className="your-setup" aria-labelledby="your-setup-title"><div className="your-setup-top"><span><Settings2 size={18} />YOUR SETUP</span><span>{savedProviders.length}</span></div><h3 id="your-setup-title">A little more<br />your kind of thing.</h3>{savedProviders.length ? <ul className="saved-integration-list">{savedProviders.map(provider => <li key={provider.id}><button onClick={() => configure(provider)} aria-label={`Edit ${provider.name} preferences`}><ProviderMark provider={provider} /><span><strong>{provider.name}</strong><small>{categoryLabels[preferences[provider.id].category]} · Preferences saved</small></span><ChevronRight size={17} /></button></li>)}</ul> : <><p>No preferences saved yet. Start with one tool you already use.</p><button className="setup-todoist-link" onClick={() => configure(todoist)}><ListChecks size={18} />Start with Todoist<ArrowRight size={17} /></button></>}<div className="setup-local-note"><LockKeyhole size={17} /><p>Saved on this device.<br />No accounts connected.</p></div><div className="setup-principles"><span><Check size={15} />Only the evidence your goal needs.</span><span><Check size={15} />Sharing is a separate choice.</span><span><Check size={15} />An outage isn’t a missed day.</span></div><a href="/#proof" className="text-link">How proof works<ArrowUpRight size={16} /></a></aside></div>
        {storageError && !dialog.current?.open ? <p role="alert" className="integration-storage-notice">{storageError}</p> : null}
      </section>

      <section className="container integration-explainer" aria-labelledby="integration-explainer-title"><div><p className="eyebrow">CLEAR EXPECTATIONS. BETTER ACCOUNTABILITY.</p><h2 id="integration-explainer-title">Every tool tells<br />part of the story.</h2></div><div className="integration-explainer-items"><article><span>01</span><h3>Choose what counts.</h3><p>A commit, a workout, or a finished task. The evidence should match the goal you set.</p></article><article><span>02</span><h3>Know its limits.</h3><p>Tracked time isn’t a shipped feature. A checked box isn’t proof you understood the lesson.</p></article><article><span>03</span><h3>Keep a human in the loop.</h3><p>Invite a friend to review progress when a tool can only tell part of the story.</p></article></div></section>
    </main>
    <footer className="container integrations-footer"><a href="/" className="wordmark">nudge.</a><p>Your tools stay yours. Your progress gets a little backup.</p><a href="/" className="text-link">Back to the big picture<ArrowUpRight size={17} /></a></footer>

    <dialog ref={dialog} className="integration-dialog" aria-labelledby={dialogTitle} aria-describedby={dialogDescription} onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === event.currentTarget) { const box = event.currentTarget.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close(); } }}><button className="integration-dialog-close" aria-label="Close integration settings" onClick={close}><X size={22} /></button>{active ? <><div className="integration-dialog-heading"><ProviderMark provider={active} large /><p className="eyebrow">{categoryLabels[active.category]} / {accessLabels[active.access]}</p><h2 id={dialogTitle}>{active.name}</h2><p id={dialogDescription}>{active.description}</p></div><div className="integration-detail-note"><Info size={18} /><p>{active.limitation}</p></div><section className="connection-requirements"><h3>{active.access === "mobile" ? <Smartphone size={18} /> : <ShieldCheck size={18} />}What the connection needs</h3><p>{active.requirement}</p><a href={active.docs} target="_blank" rel="noopener noreferrer">{active.access === "research" ? "Visit the provider" : "Read the provider documentation"}<ExternalLink size={14} /></a></section>{active.access === "mobile" || active.access === "research" ? <div className="integration-unavailable"><h3>{active.access === "mobile" ? "One for the mobile chapter." : "A possibility, not a promise."}</h3><p>{active.access === "mobile" ? "This connection can’t be set up in the web preview. Friend-reviewed evidence can support your goal in the meantime." : "We’ll need to confirm a supported integration before offering configuration. Use friend-reviewed evidence for now."}</p><button className="button button-dark" onClick={close}>Got it<Check size={18} /></button></div> : <form className="integration-settings-form" onSubmit={savePreference}><div className="settings-section-label"><Settings2 size={17} /><h3>Your goal preferences</h3></div><p className="settings-preview-copy">Plan the setup here. Saving won’t authorize access to {active.name}.</p><label htmlFor="integration-category">Use this for</label><select id="integration-category" value={draft.category} onChange={event => setDraft(value => ({ ...value, category: event.target.value as IntegrationCategory }))}>{(active.id === "todoist" ? ["learning", "coding", "gym"] as const : [active.category]).map(value => <option key={value} value={value}>{categoryLabels[value]}</option>)}</select><label htmlFor="integration-scope">{active.scopeLabel}</label><input id="integration-scope" value={draft.scope} onChange={event => setDraft(value => ({ ...value, scope: event.target.value }))} placeholder={active.scopePlaceholder} maxLength={160} autoComplete="off" /><label htmlFor="integration-target">{active.metric}</label><input id="integration-target" type="number" min={1} max={active.maxTarget} step={1} value={Number.isNaN(draft.target) ? "" : draft.target} required onChange={event => setDraft(value => ({ ...value, target: event.target.valueAsNumber }))} /><p className="integration-field-hint">Applies to scheduled days. Rest days stay rest days.</p><label className="friend-review-option"><input type="checkbox" checked={draft.friendReview} onChange={event => setDraft(value => ({ ...value, friendReview: event.target.checked }))} /><span><strong><Users size={16} />Add friend confirmation</strong><small>Ask a friend to review the evidence before it counts as confirmed progress.</small></span></label>{feedback ? <p className="integration-save-feedback" role="status"><CheckCheck size={18} />{feedback}</p> : null}{storageError ? <p className="integration-form-error" role="alert">{storageError}</p> : null}<button className="button button-dark integration-save-button" type="submit">Save my preferences<Check size={18} /></button>{preferences[active.id] ? <button type="button" className="remove-preference" onClick={removePreference}><Trash2 size={15} />Remove saved preferences</button> : null}<p className="settings-privacy-note"><LockKeyhole size={14} />No password, API key, or payment details needed here.</p></form>}</> : <h2 id={dialogTitle}>Integration settings</h2>}</dialog>
  </div>;
}
