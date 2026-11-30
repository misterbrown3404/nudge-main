"use client";

import { useEffect, useState } from "react";
import { BookOpen, CheckCheck, Code2, Dumbbell, FileCheck2, Info, Layers3, Search, Users } from "lucide-react";
import { integrations, type Integration, type IntegrationCategory } from "@/lib/integrations";
import { ProviderLogo } from "@/components/provider-logo";
import { accountRequest } from "@/lib/account";

const categoryLabels: Record<IntegrationCategory, string> = { coding: "Coding", gym: "Gym", learning: "Learning" };
const filters = ["all", "coding", "gym", "learning"] as const;
type Filter = (typeof filters)[number];
const categoryIcons = { all: Layers3, coding: Code2, gym: Dumbbell, learning: BookOpen };
const goalSetupUrl = "/login/?next=%2Fdashboard%2F%3FcreateGoal%3D1";

function ProviderMark({ provider }: { provider: Integration }) {
  return <span className={`provider-mark provider-mark-${provider.id}`} aria-hidden="true"><ProviderLogo provider={provider.id} size={30} /></span>;
}

export function IntegrationsHub() {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [githubAvailable, setGithubAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    accountRequest<{ available: boolean }>("/api/integrations/github/config")
      .then(result => { if (active) setGithubAvailable(result.available); })
      .catch(() => { if (active) setGithubAvailable(false); });
    return () => { active = false; };
  }, []);

  const normalizedQuery = query.trim().toLowerCase();
  const visible = integrations.filter(provider =>
    (filter === "all" || provider.categories.includes(filter))
    && `${provider.name} ${provider.categories.join(" ")} ${provider.description} ${provider.evidence}`.toLowerCase().includes(normalizedQuery),
  );

  return <div className="integrations-page">
    <a className="skip-link" href="#integrations-main">Skip to content</a>
    <header className="site-header"><div className="container header-inner">
      <a className="wordmark" href="/" aria-label="Nudge home"><span className="brand-symbol" aria-hidden="true"><i /><i /><i /></span>nudge<span className="brand-period">.</span></a>
      <nav className="desktop-nav" aria-label="Main navigation"><a href="/#how-it-works">How it works</a><a href="/integrations/" aria-current="page">Integrations</a></nav>
      <a href="/" className="button button-small integration-home">Back to Nudge</a>
    </div></header>
    <main id="integrations-main">
      <section className="container integrations-hero" aria-labelledby="integrations-title">
        <div>
          <p className="eyebrow"><span className="integration-dot" /> YOUR EVERYDAY TOOLS. A LITTLE MORE PURPOSE.</p>
          <h1 id="integrations-title">Your tools.<br />Your kind of <span>proof.</span></h1>
          <p className="integrations-lead">Choose a proof source when you make a goal. Nudge only connects an account when that goal needs it.</p>
          <a className="text-link" href="#integration-directory">Browse the catalog</a>
        </div>
        <div className="integration-map" aria-label="Illustration of tools supporting your Nudge goal">
          <div className="map-ring map-ring-one" /><div className="map-ring map-ring-two" /><div className="map-line line-a" /><div className="map-line line-b" /><div className="map-line line-c" />
          <div className="map-center"><span>nudge.</span><small>YOUR NEXT SMALL WIN</small></div>
          <div className="map-node map-todoist"><ProviderLogo provider="todoist" size={25} /><span>Todoist</span></div>
          <div className="map-node map-code"><ProviderLogo provider="github" size={25} /><span>GitHub</span></div>
          <div className="map-node map-gym"><Users size={23} /><span>Friend review</span></div>
          <div className="map-label"><CheckCheck size={17} />Progress with a little context.</div>
        </div>
      </section>

      <section className="container integration-workspace" id="integration-directory" aria-labelledby="directory-title">
        <div className="directory-heading">
          <div><p className="eyebrow">A TOOL FOR YOUR KIND OF FOLLOW-THROUGH</p><h2 id="directory-title">Available and planned</h2></div>
          <span className="directory-count">{integrations.length} provider options</span>
        </div>
        <div className="integration-search-row">
          <div className="integration-filters" aria-label="Filter integrations by category">
            {filters.map(value => {
              const Icon = categoryIcons[value];
              return <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
                <Icon size={17} /><span>{value === "all" ? "All tools" : categoryLabels[value]}</span>
                <small>{value === "all" ? integrations.length : integrations.filter(provider => provider.categories.includes(value)).length}</small>
              </button>;
            })}
          </div>
          <div className="integration-search"><Search size={18} aria-hidden="true" /><label className="visually-hidden" htmlFor="integration-search">Search integrations</label><input id="integration-search" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Find a tool or activity…" autoComplete="off" /></div>
        </div>
        <div className="directory-subline"><p role="status">{visible.length} {visible.length === 1 ? "option" : "options"}{filter === "all" ? "" : ` for ${categoryLabels[filter].toLowerCase()}`}</p></div>
        <div className="integration-launch-note"><Users size={20} /><div><strong>Human review stays part of the loop.</strong><p>A provider can show activity; an authorized friend can review submitted evidence. Neither outages nor pending reviews create penalties.</p></div></div>
        {visible.length ? <div className="integration-grid">{visible.map(provider => {
          const hasGoalSetup = provider.status === "goal_setup";
          const status = hasGoalSetup
            ? githubAvailable === null ? "Checking setup…" : githubAvailable ? "Available in coding-goal setup" : "GitHub App setup pending"
            : "Planned · not connected";
          return <article className="integration-card" key={provider.id}>
            <div className="integration-card-top"><ProviderMark provider={provider} /><span className={`integration-access${hasGoalSetup && githubAvailable ? "" : " access-research"}`}>{status}</span></div>
            <div className="integration-card-name"><h3>{provider.name}</h3></div>
            <span className="integration-category">{provider.categories.map(category => categoryLabels[category]).join(" · ")}</span>
            <p>{provider.description}</p>
            <div className="integration-card-evidence"><FileCheck2 size={16} /><span>{provider.evidence}</span></div>
            <p className="integration-card-limitation"><Info size={15} />{provider.limitation}</p>
            {hasGoalSetup ? <a className="button button-dark integration-card-action" href={goalSetupUrl}>Choose for a coding goal</a> : <span className="integration-planned-note">We’ll list this as available when its connection is implemented.</span>}
          </article>;
        })}</div> : <div className="integration-empty"><Search size={30} /><h3>No matching tools</h3><p>Try a different search or category.</p><button className="button button-dark" onClick={() => { setQuery(""); setFilter("all"); }}>Show all tools</button></div>}
      </section>

      <section className="container integration-explainer" aria-labelledby="integration-explainer-title">
        <div><p className="eyebrow">CLEAR EXPECTATIONS. BETTER ACCOUNTABILITY.</p><h2 id="integration-explainer-title">Every tool tells<br />part of the story.</h2></div>
        <div className="integration-explainer-items">
          <article><span><FileCheck2 size={19} /></span><h3>Choose per goal.</h3><p>Connect a provider only when it supports the goal you’re creating.</p></article>
          <article><span><Info size={19} /></span><h3>Know its limits.</h3><p>Tracked activity is a signal, not automatic proof of understanding or achievement.</p></article>
          <article><span><Users size={19} /></span><h3>Keep a human in the loop.</h3><p>Invite a friend to review progress when a tool can only tell part of the story.</p></article>
        </div>
      </section>
    </main>
    <footer className="container integrations-footer"><a href="/" className="wordmark">nudge.</a><p>Your tools stay yours. Your progress gets a little backup.</p><a href="/" className="text-link">Back to the big picture</a></footer>
  </div>;
}
