// Rend les sources Mermaid (*.mmd) et le BPMN de docs/architecture/diagrams en SVG et PNG,
// avec le Chrome installé sur le poste (aucun conteneur, aucun téléchargement de navigateur).
// Usage : npm install && node render-diagrams.mjs   (CHROME_PATH pour un autre navigateur)
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = dirname(fileURLToPath(import.meta.url));
const diagrams = join(here, '..', 'diagrams');
const modules = join(here, 'node_modules');
const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const FONT = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';
const SHELL = `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<style>html,body{margin:0;background:#fff;font-family:${FONT}} #host{display:inline-block;padding:12px;background:#fff}
#canvas{width:2200px;height:1300px}</style></head><body><div id="host"></div><div id="canvas"></div></body></html>`;

/** Capture l'élément #host en PNG (densité 2) et renvoie le fichier écrit. */
async function snapshot(page, pngPath) {
  const host = await page.$('#host');
  await host.screenshot({ path: pngPath, omitBackground: false });
}

async function renderMermaid(page, file) {
  const source = await readFile(join(diagrams, file), 'utf8');
  const name = basename(file, '.mmd');
  const svg = await page.evaluate(async (src, font) => {
    globalThis.mermaid.initialize({
      startOnLoad: false,
      theme: 'base',
      securityLevel: 'loose',
      fontFamily: font,
      themeVariables: {
        fontFamily: font, fontSize: '15px', primaryColor: '#e8eef2', primaryBorderColor: '#5c6068',
        primaryTextColor: '#1b1f24', lineColor: '#3d4550', secondaryColor: '#f4f7f9', tertiaryColor: '#ffffff',
        clusterBkg: '#f7f9fb', clusterBorder: '#9aa3ad', actorBkg: '#1f6f8b', actorTextColor: '#ffffff',
        actorBorder: '#0b3c5d', signalColor: '#1b1f24', signalTextColor: '#1b1f24', noteBkgColor: '#fff6d6',
        noteBorderColor: '#c9a227', labelBoxBkgColor: '#e8eef2', labelBoxBorderColor: '#5c6068',
      },
      flowchart: { htmlLabels: true, curve: 'basis', nodeSpacing: 38, rankSpacing: 52, padding: 10 },
      sequence: { useMaxWidth: false, mirrorActors: false, messageMargin: 30, actorMargin: 34, wrap: false },
    });
    const { svg } = await globalThis.mermaid.render(`m${Date.now()}`, src);
    const host = document.getElementById('host');
    host.innerHTML = svg;
    const el = host.querySelector('svg');
    const box = el.viewBox.baseVal;
    el.removeAttribute('style');
    el.setAttribute('width', Math.ceil(box.width));
    el.setAttribute('height', Math.ceil(box.height));
    // Sérialisation XML (et non outerHTML) : les <br> des libellés doivent être fermés pour un SVG autonome.
    return new XMLSerializer().serializeToString(el);
  }, source, FONT);
  await writeFile(join(diagrams, `${name}.svg`), `<?xml version="1.0" encoding="UTF-8"?>\n${svg}\n`, 'utf8');
  await snapshot(page, join(diagrams, `${name}.png`));
  return name;
}

async function renderBpmn(page, file) {
  const xml = await readFile(join(diagrams, file), 'utf8');
  const name = basename(file, '.bpmn');
  await page.addScriptTag({ path: join(modules, 'bpmn-js', 'dist', 'bpmn-viewer.production.min.js') });
  const svg = await page.evaluate(async (source) => {
    const viewer = new globalThis.BpmnJS({ container: '#canvas' });
    await viewer.importXML(source);
    viewer.get('canvas').zoom('fit-viewport');
    const { svg: out } = await viewer.saveSVG();
    return out;
  }, xml);
  await writeFile(join(diagrams, `${name}.svg`), svg, 'utf8');
  await page.evaluate((markup, font) => {
    document.getElementById('canvas').remove();
    const host = document.getElementById('host');
    host.innerHTML = markup.slice(markup.indexOf('<svg'));
    const el = host.querySelector('svg');
    el.style.fontFamily = font;
    const width = Number(el.getAttribute('width'));
    const height = Number(el.getAttribute('height'));
    const scale = Math.min(1, 2400 / width);
    el.setAttribute('width', Math.ceil(width * scale));
    el.setAttribute('height', Math.ceil(height * scale));
  }, svg, FONT);
  await snapshot(page, join(diagrams, `${name}.png`));
  return name;
}

const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
try {
  const files = (await readdir(diagrams)).sort();
  for (const file of files.filter((f) => f.endsWith('.mmd'))) {
    const page = await browser.newPage();
    await page.setViewport({ width: 2400, height: 1400, deviceScaleFactor: 2 });
    await page.setContent(SHELL);
    await page.addScriptTag({ path: join(modules, 'mermaid', 'dist', 'mermaid.min.js') });
    console.log(`mermaid  ${await renderMermaid(page, file)}`);
    await page.close();
  }
  for (const file of files.filter((f) => f.endsWith('.bpmn'))) {
    const page = await browser.newPage();
    await page.setViewport({ width: 2400, height: 1400, deviceScaleFactor: 2 });
    await page.setContent(SHELL);
    console.log(`bpmn     ${await renderBpmn(page, file)}`);
    await page.close();
  }
} finally {
  await browser.close();
}
