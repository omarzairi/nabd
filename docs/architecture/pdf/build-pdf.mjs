// Assemble nabd-architecture.md (et les sections d'arc42.md qu'il inclut) en HTML, puis en PDF avec le Chrome
// installé. Chaque chapitre est imprimé séparément : le nombre de pages de chacun donne le sommaire paginé, puis
// pdf-lib fusionne le tout et numérote les pages.
// Usage : npm install && node render-diagrams.mjs && node build-pdf.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { marked } from 'marked';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import puppeteer from 'puppeteer-core';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..', '..');
const archDir = resolve(here, '..');
const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const DOC_DATE = '22 novembre 2026';

const read = (path) => readFile(path, 'utf8');
const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---------- inclusions depuis arc42.md ----------
const arc42 = (await read(join(archDir, 'arc42.md'))).replace(/\r\n/g, '\n');

/** Corps de la section « ## N. » ou « ### N.M » d'arc42, titres remontés d'un niveau et dénumérotés. */
function arc42Section(id) {
  const isSub = id.includes('.');
  const start = new RegExp(`^${isSub ? '###' : '##'} ${id.replace('.', '\\.')}${isSub ? '' : '\\.'} .*$`, 'm');
  const match = start.exec(arc42);
  if (!match) throw new Error(`section arc42 introuvable : ${id}`);
  const rest = arc42.slice(match.index + match[0].length);
  const end = (isSub ? /^#{2,3} /m : /^## /m).exec(rest);
  let body = end ? rest.slice(0, end.index) : rest;
  body = body
    .replace(/^(#{3,4}) (?:\d+\.\d+ )?/gm, (_, hashes) => `${hashes.slice(1)} `)
    .replace(/\]\(diagrams\//g, '](../diagrams/')
    .replace(/\(\[`design-spec\.md`\]\(design-spec\.md\)\)/g, '')
    .replace(/\[(`[^`]+`)\]\((?!\.\.\/diagrams)[^)]+\)/g, '$1')
    .replace(/(?<!arc42 )(?<!spécification )§(\d+(?:\.\d+)?)/g, 'arc42 §$1')
    .replace(/\(ADR-(\d{4})/g, '(décision $1')
    .replace(/ADR-(\d{4})/g, 'décision $1');
  return body.trim();
}

// ---------- extraits de contrats ----------
async function excerpt(path, range, lang) {
  const [from, to] = range.split('-').map(Number);
  const lines = (await read(join(repo, path))).replace(/\r\n/g, '\n').split('\n').slice(from - 1, to);
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
  const code = lines.map((l) => l.slice(indent)).join('\n');
  return `<figure class="excerpt"><figcaption><code>${path}</code>, lignes ${from} à ${to}</figcaption>` +
    `<pre class="lang-${lang}"><code>${escapeHtml(code)}</code></pre></figure>`;
}

// ---------- table des décisions ----------
async function adrTable() {
  const index = (await read(join(repo, 'docs', 'adr', 'README.md'))).replace(/\r\n/g, '\n');
  const section = index.slice(index.indexOf('## Décisions de plateforme'), index.indexOf('## Décisions propres'));
  const table = section.split('\n').filter((l) => l.startsWith('|')).join('\n');
  return table.replace(/\[(\d{4})\]\([^)]+\)/g, '$1');
}

// ---------- bibliographie ----------
async function bibliography(markdown) {
  const refs = (await read(join(repo, 'docs', 'research', '04-architecture-references.md'))).replace(/\r\n/g, '\n');
  const known = new Map();
  for (const line of refs.split('\n')) {
    const m = /^- \*\*\[([A-Za-z0-9-]+)\]\*\*\s+(.*)$/.exec(line);
    if (m) known.set(m[1], m[2]);
  }
  const cited = [...new Set([...markdown.matchAll(/\[([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*)\](?!\()/g)].map((m) => m[1]))]
    .filter((key) => known.has(key))
    .sort();
  const rows = cited.map((key) => {
    const entry = known.get(key).replace(/^[†‡]\s*/, '');
    const url = /<(https?:\/\/[^>]+)>/.exec(entry)?.[1] ?? '';
    const text = entry.slice(0, entry.indexOf('<') === -1 ? undefined : entry.indexOf('<')).trim().replace(/[.·\s]+$/, '');
    return `<tr><td class="key">[${key}]</td><td>${marked.parseInline(text)}${url ? `<br><span class="url">${escapeHtml(url)}</span>` : ''}</td></tr>`;
  });
  return { html: `<table class="biblio"><tbody>${rows.join('\n')}</tbody></table>`, count: cited.length };
}

// ---------- assemblage ----------
let source = (await read(join(here, 'nabd-architecture.md'))).replace(/\r\n/g, '\n');
source = source.slice(source.indexOf('\n# 1. ') + 1);

for (const m of [...source.matchAll(/<!-- include arc42 ([\d.]+) -->/g)]) {
  source = source.replace(m[0], arc42Section(m[1]));
}
source = source.replace('<!-- adr-table -->', await adrTable());
const biblio = await bibliography(source);
const excerpts = [];
for (const m of [...source.matchAll(/<!-- excerpt (\S+) (\d+-\d+) (\w+) -->/g)]) {
  excerpts.push(await excerpt(m[1], m[2], m[3]));
  source = source.replace(m[0], `<!--EXCERPT${excerpts.length - 1}-->`);
}

// Diagrammes larges : imprimés seuls sur une page A4 en paysage pour rester lisibles.
const WIDE = /(c4-conteneurs|c4-composants-[a-z-]+|emergency-care|deploiement)\.svg$/;
// Le PDF embarque les PNG (densité 2) : rendu identique quel que soit le lecteur PDF.
// Chemin relatif au dossier html/ : les sources HTML conservées restent lisibles sur un autre poste.
const toFileUrl = (rel) => `../${rel.replace(/\.svg$/, '.png')}`;
function renderChapter(markdown) {
  let html = marked.parse(markdown, { gfm: true });
  html = html
    .replace(/<!--EXCERPT(\d+)-->/g, (_, i) => excerpts[Number(i)])
    .replace('<!-- bibliography -->', biblio.html)
    .replace(/<p><img src="([^"]+)" alt="([^"]*)"><\/p>/g, (_, src, alt) =>
      `<figure class="diagram${WIDE.test(src) ? ' wide' : ''}"><img src="${toFileUrl(src)}" alt="${alt}"><figcaption>${alt}</figcaption></figure>`)
    .replace(/<table>/g, '<table class="grid">');
  return html;
}

const chapters = source.split(/^(?=# )/m).filter((c) => c.trim()).map((markdown) => {
  const title = /^# (.+)$/m.exec(markdown)[1];
  const sections = [...markdown.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  return { title, sections, html: renderChapter(markdown) };
});

const css = await read(join(here, 'style.css'));
const page = (body, cls = '') => `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<title>Nabd — Dossier d'architecture</title><style>${css}</style></head><body class="${cls}">${body}</body></html>`;

const cover = page(`
<div class="cover">
  <div class="cover-top">ENICAR · 3ᵉ année ING GINF · Service Oriented Computing · 2026-2027</div>
  <div class="cover-main">
    <div class="cover-ar">نبض</div>
    <h1>Nabd</h1>
    <p class="cover-sub">Plateforme intelligente d'hôpital connecté<br>et de suivi de santé à domicile</p>
    <p class="cover-doc">Dossier d'architecture</p>
    <ul class="cover-facts">
      <li>4 protocoles : SOAP · REST · GraphQL · gRPC</li>
      <li>9 services en 7 langages, 1 client Web, 1 passerelle</li>
      <li>Saga d'urgence durable · médiation FHIR R5 · IA et serveur MCP</li>
    </ul>
  </div>
  <div class="cover-bottom">Version du ${DOC_DATE} · données de patients entièrement fictives</div>
</div>`, 'cover-page');

const pdfOptions = {
  format: 'A4', printBackground: true, preferCSSPageSize: true,
  margin: { top: '17mm', bottom: '19mm', left: '16mm', right: '16mm' },
};

const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--allow-file-access-from-files'] });
async function print(html, name, options = pdfOptions) {
  const file = join(here, 'html', `${name}.html`);
  await writeFile(file, html, 'utf8');
  const tab = await browser.newPage();
  await tab.goto(pathToFileURL(file).href, { waitUntil: 'load' });
  const broken = await tab.evaluate(() => [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src));
  if (broken.length) throw new Error(`images non chargées dans ${name} : ${broken.join(', ')}`);
  const images = await tab.evaluate(() => document.images.length);
  const bytes = await tab.pdf(options);
  await tab.close();
  return { bytes, images };
}

try {
  const { mkdir } = await import('node:fs/promises');
  await mkdir(join(here, 'html'), { recursive: true });

  const coverPdf = await print(cover, '00-couverture', { ...pdfOptions, margin: { top: 0, bottom: 0, left: 0, right: 0 } });
  const parts = [];
  let images = 0;
  for (const [i, chapter] of chapters.entries()) {
    const out = await print(page(chapter.html), `${String(i + 1).padStart(2, '0')}-chapitre`);
    const doc = await PDFDocument.load(out.bytes);
    parts.push({ ...chapter, doc, pages: doc.getPageCount() });
    images += out.images;
  }

  // Sommaire : couverture = page 1, sommaire = page 2, premier chapitre = page 3.
  let cursor = 3;
  const rows = parts.map((p) => {
    const row = `<tr class="toc-chapter"><td>${p.title}</td><td class="num">${cursor}</td></tr>` +
      p.sections.map((s) => `<tr class="toc-section"><td>${marked.parseInline(s)}</td><td></td></tr>`).join('');
    p.start = cursor;
    cursor += p.pages;
    return row;
  });
  const tocPdf = await print(page(`<h1 class="toc-title">Sommaire</h1><table class="toc">${rows.join('')}</table>`, 'toc-page'), '00-sommaire');
  const tocDoc = await PDFDocument.load(tocPdf.bytes);
  if (tocDoc.getPageCount() !== 1) throw new Error(`le sommaire doit tenir sur une page (${tocDoc.getPageCount()})`);

  const final = await PDFDocument.create();
  final.setTitle("Nabd — Dossier d'architecture");
  final.setSubject("Plateforme d'hôpital connecté et de suivi de santé à domicile — Service Oriented Computing, ENICAR");
  final.setLanguage('fr-FR');
  for (const doc of [await PDFDocument.load(coverPdf.bytes), tocDoc, ...parts.map((p) => p.doc)]) {
    for (const copied of await final.copyPages(doc, doc.getPageIndices())) final.addPage(copied);
  }
  const font = await final.embedFont(StandardFonts.Helvetica);
  const total = final.getPageCount();
  final.getPages().forEach((sheet, index) => {
    if (index === 0) return;
    const { width } = sheet.getSize();
    const label = `${index + 1} / ${total}`;
    sheet.drawText("Nabd — Dossier d'architecture", { x: 45, y: 26, size: 8, font, color: rgb(0.42, 0.45, 0.5) });
    sheet.drawText(label, { x: width - 45 - font.widthOfTextAtSize(label, 8), y: 26, size: 8, font, color: rgb(0.42, 0.45, 0.5) });
  });

  const target = join(archDir, 'nabd-architecture.pdf');
  await writeFile(target, await final.save());
  console.log(`pages=${total} chapitres=${parts.length} images=${images} references=${biblio.count}`);
  for (const p of parts) console.log(`  p.${String(p.start).padStart(2)} (${p.pages} p.)  ${p.title}`);
  console.log(target);
} finally {
  await browser.close();
}
