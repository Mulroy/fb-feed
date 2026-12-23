// Shared top-level site switcher bar across all tool pages (Pipes Suite, 3D Blueprint Builder, Alpha Model Studio).

import { consumeGitHubSetupHash } from "./bp_github.js?v=20261223_1128";

const SITE_PAGES = [
  { id: "pipes", label: "📘 Pipes & Fluid Suite", href: "./index.html" },
  { id: "blueprint", label: "🏗️ 3D Blueprint Builder", href: "./blueprint-builder.html" },
  { id: "director", label: "🎬 Director Studio", href: "./director-studio.html" },
  { id: "alpha", label: "🧱 Alpha Model Studio", href: "./alpha-studio.html" },
  { id: "mashup", label: "🎵 Mashup Studio", href: "./mashup-studio.html" },
  { id: "snap-atlas", label: "📐 Snap Atlas", href: "./snap-atlas.html" },
];

export function mountSiteNav(activePageId, mountBeforeEl = null) {
  if (activePageId !== "director" && activePageId !== "blueprint") {
    consumeGitHubSetupHash();
  }
  if (document.getElementById("site-nav-bar")) return;
  const bar = document.createElement("nav");
  bar.id = "site-nav-bar";
  bar.className = "site-nav-bar";
  bar.setAttribute("aria-label", "Tool Suite Navigation");

  const brand = document.createElement("div");
  brand.className = "site-nav-brand";
  brand.innerHTML = `<span class="brand-dot"></span><span>FactorySim Tools</span>`;
  bar.appendChild(brand);

  const links = document.createElement("div");
  links.className = "site-nav-links";
  for (const page of SITE_PAGES) {
    const a = document.createElement("a");
    a.href = page.href;
    a.className = "site-nav-link" + (page.id === activePageId ? " active" : "");
    a.textContent = page.label;
    links.appendChild(a);
  }
  bar.appendChild(links);

  const parent = mountBeforeEl ? mountBeforeEl.parentNode : document.body;
  if (mountBeforeEl) {
    parent.insertBefore(bar, mountBeforeEl);
  } else {
    document.body.prepend(bar);
  }
}
