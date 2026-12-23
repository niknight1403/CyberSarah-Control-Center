#!/usr/bin/env node
/**
 * Injiziert den SEO-Kopf in die exportierte Web-index.html.
 *
 * Grund: Expo exportiert mit output:"single" eine generische
 * react-native-web-Vorlage. app/+html.tsx wird dabei NICHT verwendet, die
 * produktive index.html hatte deshalb weder Beschreibung noch Open-Graph-
 * Tags noch canonical, und sie stand auf lang="en". Genau wie die
 * Startup-Shell wird der Kopf darum deterministisch nach dem Export gesetzt.
 *
 * Idempotent: ein zweiter Lauf findet die Markierung und aendert nichts.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";

const MARKER = "<!-- cs-web-head -->";
const BASE_URL = "https://cybersarah-control-center-hmlc.onrender.com";
const TITLE = "CyberSarah Control Center — KI-Agenten für Umsatz und Reichweite";
const DESCRIPTION =
  "CyberSarah Control Center: KI-Agenten bauen, betreiben und überwachen Apps und Umsatz-Automatisierungen. Live-Kennzahlen, Freigaben für alles, was nach außen geht.";

export const HEAD_TAGS = [
  { tag: "meta", name: "description", content: DESCRIPTION },
  {
    tag: "meta",
    name: "robots",
    content: "index, follow, max-image-preview:large",
  },
  { tag: "meta", name: "theme-color", content: "#0A0D12" },
  { tag: "meta", name: "color-scheme", content: "dark light" },
  { tag: "link", rel: "canonical", href: `${BASE_URL}/` },
  { tag: "meta", property: "og:type", content: "website" },
  { tag: "meta", property: "og:site_name", content: "CyberSarah Control Center" },
  { tag: "meta", property: "og:locale", content: "de_DE" },
  { tag: "meta", property: "og:url", content: `${BASE_URL}/` },
  { tag: "meta", property: "og:title", content: TITLE },
  { tag: "meta", property: "og:description", content: DESCRIPTION },
  { tag: "meta", property: "og:image", content: `${BASE_URL}/og-image.png` },
  { tag: "meta", property: "og:image:type", content: "image/png" },
  { tag: "meta", property: "og:image:width", content: "1200" },
  { tag: "meta", property: "og:image:height", content: "630" },
  {
    tag: "meta",
    property: "og:image:alt",
    content: "CyberSarah Control Center — KI-Agenten für Umsatz und Reichweite",
  },
  { tag: "meta", name: "twitter:card", content: "summary_large_image" },
  { tag: "meta", name: "twitter:title", content: TITLE },
  {
    tag: "meta",
    name: "twitter:description",
    content: "KI-Agenten bauen, betreiben und überwachen Apps und Umsatz-Automatisierungen.",
  },
  { tag: "meta", name: "twitter:image", content: `${BASE_URL}/og-image.png` },
  {
    tag: "meta",
    name: "twitter:image:alt",
    content: "CyberSarah Control Center — KI-Agenten für Umsatz und Reichweite",
  },
  { tag: "link", rel: "icon", href: "/favicon.ico", sizes: "any" },
  { tag: "link", rel: "icon", type: "image/png", sizes: "512x512", href: "/icon-512.png" },
  { tag: "link", rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" },
];

export const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "CyberSarah Control Center",
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web, Android",
  url: `${BASE_URL}/`,
  inLanguage: "de-DE",
  description: DESCRIPTION,
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "EUR",
    description: "Kostenloser Einstieg mit Tageslimit; Upgrade und Token-Pakete im Abo.",
  },
};

export function renderHeadTags(tags = HEAD_TAGS, structuredData = STRUCTURED_DATA) {
  const attributes = (tag) => {
    const pairs = [];
    if (tag.property) pairs.push(`property="${tag.property}"`);
    if (tag.name) pairs.push(`name="${tag.name}"`);
    if (tag.content) pairs.push(`content="${tag.content}"`);
    if (tag.rel) pairs.push(`rel="${tag.rel}"`);
    if (tag.href) pairs.push(`href="${tag.href}"`);
    if (tag.type) pairs.push(`type="${tag.type}"`);
    if (tag.sizes) pairs.push(`sizes="${tag.sizes}"`);
    return pairs.join(" ");
  };
  const lines = tags.map((tag) => `    <${tag.tag} ${attributes(tag)} />`);
  lines.push(
    `    <script type="application/ld+json">${JSON.stringify(structuredData)}</script>`,
  );
  return `${MARKER}\n${lines.join("\n")}`;
}

/**
 * Setzt Titel, Sprache und Kopf-Tags in einen index.html-Text.
 * Reine Funktion, damit sie ohne Dateisystem testbar ist.
 */
export function injectWebHead(html, tags = HEAD_TAGS, structuredData = STRUCTURED_DATA) {
  if (html.includes(MARKER)) return { html, changed: false, reason: "bereits injiziert" };
  if (!html.includes("</head>")) return { html, changed: false, reason: "kein </head> gefunden" };

  let next = html
    .replace(/<html\s+lang="[^"]*"/i, '<html lang="de"')
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${TITLE}</title>`)
    .replace("</head>", `${renderHeadTags(tags, structuredData)}\n  </head>`);
  return { html: next, changed: next !== html, reason: "Kopf ersetzt" };
}

export function injectOffersHead(html) {
  const title = "Social-Media-Pakete für Unternehmen | CyberSarah";
  const description = "Vergleiche das monatliche Starter-Abo und den einmaligen Growth-Piloten für 30 Tage. Schau dir den kostenlosen Café-Wochenplan an oder frage ein Gespräch an.";
  const url = `${BASE_URL}/ai-influenza`;
  const tags = HEAD_TAGS.map((tag) => {
    if (tag.rel === "canonical") return { ...tag, href: url };
    const key = tag.property ?? tag.name;
    if (key === "og:url") return { ...tag, content: url };
    if (["og:title", "twitter:title"].includes(key)) return { ...tag, content: title };
    if (["description", "og:description", "twitter:description"].includes(key)) return { ...tag, content: description };
    return tag;
  });
  const result = injectWebHead(html, tags, {
    "@context": "https://schema.org", "@type": "Service",
    name: title, description, url, inLanguage: "de-DE",
    provider: { "@type": "Organization", name: "CyberSarah" },
  });
  return result.html.replace("<title>" + TITLE + "</title>", "<title>" + title + "</title>");
}

export function writeIndustryPages(target) {
  const plans = JSON.parse(readFileSync(new URL("../lib/industry-plans.json", import.meta.url), "utf8"));
  const esc = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const links = [];
  function page(slug, title, description, body) {
    const url = BASE_URL + "/" + slug;
    links.push(url);
    const head = renderHeadTags([
      {tag:"link", rel:"canonical", href:url},
      {tag:"meta", name:"description", content:esc(description)},
      {tag:"meta", property:"og:url", content:url},
      {tag:"meta", property:"og:title", content:esc(title)},
      {tag:"meta", property:"og:description", content:esc(description)},
      {tag:"meta", property:"og:image", content:BASE_URL + "/og-image.png"},
    ], {"@context":"https://schema.org","@type":"WebPage",name:title,url,inLanguage:"de-DE"});
    writeFileSync(path.join(target, slug + ".html"), `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | CyberSarah</title>${head}
<style>*{box-sizing:border-box}body{margin:0;background:#0a0d12;color:#f2f6fb;font:1.05rem/1.6 system-ui}main{max-width:60rem;margin:auto;padding:clamp(1.25rem,5vw,4rem)}h1{font-size:clamp(2rem,6vw,3.8rem);line-height:1.08;letter-spacing:-.04em}a{color:#8bf0ff}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:1rem;margin:2rem 0}article,section a{padding:1.25rem;border-radius:1rem;background:#111b26;border:1px solid #39556b}strong{display:block;color:#89f4e1}section a{text-decoration:none}.cta{display:inline-block;background:#8bf0ff;color:#081526;font-weight:700;padding:.8rem 1rem;border-radius:.6rem}footer{margin-top:3rem;display:flex;flex-wrap:wrap;gap:1rem}a:focus-visible{outline:3px solid white;outline-offset:3px}</style>
</head><body><main><a href="/angebote">CyberSarah · Angebote</a><h1>${esc(title)}</h1>${body}
<footer><a href="/branchen">Alle Branchen</a><a href="/impressum">Impressum</a><a href="/datenschutz">Datenschutz</a><a href="/agb">AGB</a></footer></main></body></html>`);
  }
  page("branchen", "Eine Woche Social Media für deine Branche", "Sieben kostenlose Wochenpläne mit Fragen, Bildideen und einem konkreten Ziel.",
    '<p>Wähle deine Branche. Jeder Plan enthält drei Beiträge und eine Idee, wie du die Resonanz im Betrieb prüfst.</p><section>' +
    plans.map(p => `<a href="/plan-${p.slug}"><strong>${esc(p.name)}</strong>${esc(p.hook)}</a>`).join("") + '</section>');
  for (const p of plans) {
    if (!/^[a-z]+$/.test(p.slug)) throw Error("Invalid industry");
    page("plan-" + p.slug, "Social-Media-Plan für " + p.name, p.hook + " " + p.ask,
      `<p>„${esc(p.hook)}“</p><section><article><strong>Montag · Umfrage</strong>${esc(p.ask)}</article><article><strong>Mittwoch · Einblick</strong>${esc(p.show)}</article><article><strong>Freitag · Einladung</strong>${esc(p.action)}</article></section>
      <h2>So prüfst du die Resonanz</h2><p>Vergleiche die Zahl für „${esc(p.metric)}“ mit der Vorwoche. Zähle getrennt, wie oft Gäste oder Kunden den Beitrag ausdrücklich erwähnen.</p>
      ${p.slug === "cafe" ? '<p><a href="/content-plan-cafe">Fertige Texte zur Frühstückswoche</a></p>' : ''}
      <a class="cta" href="/ai-influenza?topic=${p.slug}&amp;interest=starter">Monatsplan und Preise ansehen</a>`);
  }
  const sitemap = path.join(target,"sitemap.xml");
  if (existsSync(sitemap)) {
    const xml = readFileSync(sitemap,"utf8");
    writeFileSync(sitemap, xml.replace("</urlset>", links.filter(url => !xml.includes("<loc>" + url + "</loc>"))
      .map(url => "  <url><loc>" + url + "</loc></url>\n").join("") + "</urlset>"));
  }
}

function main() {
  const target = process.argv[2] ?? "web-dist";
  const file = path.join(target, "index.html");
  if (!existsSync(file)) {
    console.error(`[web-head] ${file} fehlt — nichts zu tun.`);
    process.exitCode = 1;
    return;
  }
  writeIndustryPages(target);
  const before = readFileSync(file, "utf8");
  const result = injectWebHead(before);
  if (!result.changed) {
    console.log(`[web-head] unveraendert (${result.reason}).`);
    return;
  }
  writeFileSync(path.join(target, "ai-influenza.html"), injectOffersHead(before));
  writeFileSync(file, result.html);
  console.log(`[web-head] ${file}: Titel, Sprache und ${HEAD_TAGS.length + 1} Kopf-Eintraege gesetzt.`);
}

if (process.argv[1] && process.argv[1].endsWith("inject-web-head.mjs")) main();
