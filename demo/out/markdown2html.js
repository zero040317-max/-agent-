#!/usr/bin/env node
/**
 * markdown2html - Convert a Markdown file into a standalone HTML file.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Marked } from 'marked';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TOOL_NAME = 'markdown2html';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

function escapeAttribute(value) {
  return escapeHtml(value);
}

/** Strip a UTF-8 BOM and normalise line endings. */
function normalizeSource(text) {
  return text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
}

/**
 * Split optional YAML-ish front matter from the body.
 * Only the fields we care about are interpreted; everything else is ignored.
 */
function splitFrontMatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!match) return { data: {}, body: text };

  const data = {};
  for (const line of match[1].split('\n')) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    let value = kv[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length > 1) ||
      (value.startsWith("'") && value.endsWith("'") && value.length > 1)
    ) {
      value = value.slice(1, -1);
    }
    data[kv[1].toLowerCase()] = value;
  }
  return { data, body: text.slice(match[0].length) };
}

/** Flatten inline tokens into their plain-text content (used for slugs and TOC). */
function inlineText(tokens) {
  if (!tokens) return '';
  let out = '';
  for (const token of tokens) {
    switch (token.type) {
      case 'text':
      case 'escape':
        out += token.text;
        break;
      case 'codespan':
        out += token.text;
        break;
      case 'br':
        out += ' ';
        break;
      case 'html':
        out += token.text;
        break;
      case 'link':
      case 'strong':
      case 'em':
      case 'del':
        out += inlineText(token.tokens);
        break;
      case 'image':
        out += token.text ?? '';
        break;
      default:
        if (token.tokens) out += inlineText(token.tokens);
        else if (typeof token.text === 'string') out += token.text;
        break;
    }
  }
  return out;
}

/** GitHub-style slug: lowercase, punctuation removed, spaces to dashes. */
export function slugify(text) {
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/[\u2000-\u206f\u2e00-\u2e7f\\'!"#$%&()*+,./:;<=>?@[\]^`{|}~]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/* ------------------------------------------------------------------ */
/* Table of contents                                                   */
/* ------------------------------------------------------------------ */

/** Build a nested <ul> tree from a flat heading list. */
export function buildToc(headings) {
  const renderList = (nodes) => {
    if (nodes.length === 0) return '';
    let out = '<ul>\n';
    for (const node of nodes) {
      out += `<li><a href="#${escapeAttribute(node.id)}">${escapeHtml(node.text)}</a>`;
      if (node.children.length > 0) out += '\n' + renderList(node.children);
      out += '</li>\n';
    }
    return out + '</ul>\n';
  };

  const root = { children: [] };
  const stack = [{ depth: 0, children: root.children }];

  for (const heading of headings) {
    const node = { ...heading, children: [] };
    while (stack.length > 1 && stack[stack.length - 1].depth >= heading.depth) stack.pop();
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  }

  return renderList(root.children);
}

/* ------------------------------------------------------------------ */
/* Stylesheet                                                          */
/* ------------------------------------------------------------------ */

export const DEFAULT_CSS = `:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --fg: #1f2328;
  --muted: #59636e;
  --border: #d1d9e0;
  --surface: #f6f8fa;
  --accent: #0969da;
  --code-bg: #f6f8fa;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0d1117;
    --fg: #e6edf3;
    --muted: #9198a1;
    --border: #3d444d;
    --surface: #151b23;
    --accent: #4493f8;
    --code-bg: #151b23;
  }
}

* { box-sizing: border-box; }

body {
  margin: 0;
  padding: 2rem 1rem 4rem;
  background: var(--bg);
  color: var(--fg);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif;
  font-size: 16px;
  line-height: 1.6;
}

main {
  max-width: 52rem;
  margin: 0 auto;
}

h1, h2, h3, h4, h5, h6 {
  line-height: 1.25;
  margin-top: 1.75em;
  margin-bottom: 0.75em;
  font-weight: 600;
}

h1 { font-size: 2em; }
h2 { font-size: 1.5em; padding-bottom: 0.3em; border-bottom: 1px solid var(--border); }
h3 { font-size: 1.25em; }
h4 { font-size: 1em; }
h5 { font-size: 0.875em; }
h6 { font-size: 0.85em; color: var(--muted); }

h1:first-child, h2:first-child { margin-top: 0; }

p, ul, ol, blockquote, table, pre { margin: 0 0 1rem; }

a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }

h1 a, h2 a, h3 a, h4 a, h5 a, h6 a {
  color: inherit;
  text-decoration: none;
  opacity: 0;
  padding-left: 0.35em;
}
h1:hover a, h2:hover a, h3:hover a, h4:hover a, h5:hover a, h6:hover a,
h1 a:focus, h2 a:focus, h3 a:focus, h4 a:focus, h5 a:focus, h6 a:focus {
  opacity: 1;
}

ul, ol { padding-left: 2em; }
li + li { margin-top: 0.25em; }
li > ul, li > ol { margin-bottom: 0.25em; }

blockquote {
  padding: 0 1em;
  color: var(--muted);
  border-left: 0.25em solid var(--border);
}

hr {
  height: 1px;
  border: 0;
  background: var(--border);
  margin: 2rem 0;
}

code {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 0.875em;
  background: var(--code-bg);
  padding: 0.2em 0.4em;
  border-radius: 6px;
}

pre {
  background: var(--code-bg);
  padding: 1rem;
  border-radius: 6px;
  overflow-x: auto;
  border: 1px solid var(--border);
}

pre code {
  background: none;
  padding: 0;
  font-size: 0.875em;
}

table {
  border-collapse: collapse;
  display: block;
  width: max-content;
  max-width: 100%;
  overflow-x: auto;
}

th, td {
  border: 1px solid var(--border);
  padding: 0.5em 0.85em;
}

th { background: var(--surface); font-weight: 600; }
tr:nth-child(2n) td { background: var(--surface); }

img { max-width: 100%; }

.toc {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 1rem 1.25rem;
  margin-bottom: 2rem;
}

.toc > .toc-title {
  font-weight: 600;
  margin: 0 0 0.5em;
  font-size: 1em;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--muted);
}

.toc ul { margin-bottom: 0; }
.toc > ul { margin-top: 0; }

@media print {
  body { padding: 0; }
  .toc { break-inside: avoid; }
}
`;

/* ------------------------------------------------------------------ */
/* Conversion                                                          */
/* ------------------------------------------------------------------ */

/**
 * Convert Markdown source to HTML.
 *
 * @param {string} markdown  Markdown source text.
 * @param {object} [options]
 * @param {boolean} [options.fragment=false] Return only the body fragment.
 * @param {string}  [options.title]        Override the document title.
 * @param {string}  [options.lang='en']    Language of the document.
 * @param {string}  [options.css]          CSS to embed (use '' to omit).
 * @param {string}  [options.stylesheet]   URL of an external stylesheet to link.
 * @param {boolean} [options.toc=false]    Build a table of contents.
 * @param {string}  [options.tocTitle='Table of contents'] TOC heading.
 * @param {string}  [options.bodyClass]    Extra class(es) for the <body>.
 * @param {string}  [options.sourceName]    Used to derive a default title.
 * @returns {{ html: string, title: string, headings: object[] }}
 */
export function convertMarkdown(markdown, options = {}) {
  const {
    fragment = false,
    title: titleOverride,
    lang = 'en',
    css = DEFAULT_CSS,
    stylesheet,
    toc = false,
    tocTitle = 'Table of contents',
    bodyClass,
    sourceName = '',
  } = options;

  const { data, body } = splitFrontMatter(normalizeSource(markdown));

  const headings = [];
  const usedSlugs = new Map();

  const instance = new Marked({
    gfm: true,
    breaks: false,
    pedantic: false,
    walkTokens(token) {
      if (token.type !== 'heading') return;
      const text = inlineText(token.tokens) || token.text;
      const base = slugify(text) || 'section';
      const count = usedSlugs.get(base) ?? 0;
      usedSlugs.set(base, count + 1);
      const id = count === 0 ? base : `${base}-${count}`;
      token.id = id;
      headings.push({ depth: token.depth, text, id });
    },
    renderer: {
      heading(token) {
        const text = this.parser.parseInline(token.tokens);
        const id = token.id ? ` id="${escapeAttribute(token.id)}"` : '';
        return `<h${token.depth}${id}>${text}</h${token.depth}>\n`;
      },
      code(token) {
        const lang = (token.lang || '').match(/^\S*/)?.[0] ?? '';
        const escaped = escapeHtml(token.text);
        const classAttr = lang ? ` class="language-${escapeAttribute(lang)}"` : '';
        return `<pre><code${classAttr}>${escaped}\n</code></pre>\n`;
      },
    },
  });

  const content = instance.parse(body);

  const firstHeading = headings.find((h) => h.depth === 1) ?? headings[0];
  const title =
    titleOverride ??
    data.title ??
    (firstHeading ? firstHeading.text : path.basename(sourceName).replace(/\.[^.]+$/, ''));

  const tocHtml = toc && headings.length > 0
    ? `<nav class="toc" aria-label="Table of contents">\n<p class="toc-title">${escapeHtml(tocTitle)}</p>\n${buildToc(headings)}</nav>\n`
    : '';

  const bodyInner = tocHtml + content;

  if (fragment) {
    return { html: bodyInner, title, headings };
  }

  const styleTag = css ? `<style>\n${css}\n</style>\n` : '';
  const linkTag = stylesheet
    ? `<link rel="stylesheet" href="${escapeAttribute(stylesheet)}">\n`
    : '';
  const bodyAttr = bodyClass ? ` class="${escapeAttribute(bodyClass)}"` : '';

  const html = `<!DOCTYPE html>
<html lang="${escapeAttribute(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="${TOOL_NAME}">
<title>${escapeHtml(title)}</title>
${linkTag}${styleTag}</head>
<body${bodyAttr}>
<main>
${bodyInner}</main>
</body>
</html>
`;

  return { html, title, headings };
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

const USAGE = `${TOOL_NAME} - convert a Markdown file to a standalone HTML file

Usage:
  ${TOOL_NAME} <input.md> [output.html]
  ${TOOL_NAME} <input.md> -o <output.html>
  cat input.md | ${TOOL_NAME} - --stdout

Options:
  -o, --output <file>      Write the HTML to <file>.
      --stdout             Write the HTML to stdout instead of a file.
      --fragment           Emit only the HTML fragment (no <html>/<head> wrapper).
      --title <title>      Set the document <title>.
      --lang <code>        Document language (default: en).
      --css <file>         Embed the CSS from <file> instead of the default styles.
      --stylesheet <url>   Link an external stylesheet instead of embedding CSS.
      --no-css             Do not include any CSS.
      --toc                Insert a table of contents built from the headings.
      --toc-title <text>   Title for the table of contents (default: Table of contents).
      --body-class <text>  Add a class to the <body> element.
  -h, --help              Show this help.
  -v, --version           Show the version.

If no output file is given, the input file is converted in place
(the .md extension is replaced with .html).
`;

function parseCliArgs(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      output: { type: 'string', short: 'o' },
      stdout: { type: 'boolean', default: false },
      fragment: { type: 'boolean', default: false },
      title: { type: 'string' },
      lang: { type: 'string' },
      css: { type: 'string' },
      stylesheet: { type: 'string' },
      'no-css': { type: 'boolean', default: false },
      toc: { type: 'boolean', default: false },
      'toc-title': { type: 'string' },
      'body-class': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'v', default: false },
    },
  });
  return { values, positionals };
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function main(argv) {
  const { values, positionals } = parseCliArgs(argv);

  if (values.help) {
    process.stdout.write(USAGE);
    return 0;
  }

  if (values.version) {
    const pkgPath = path.join(__dirname, 'package.json');
    const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
    process.stdout.write(`${pkg.version}\n`);
    return 0;
  }

  if (positionals.length === 0) {
    process.stderr.write(`${TOOL_NAME}: missing input file\n\n${USAGE}`);
    return 1;
  }
  if (positionals.length > 2) {
    process.stderr.write(`${TOOL_NAME}: too many arguments\n\n${USAGE}`);
    return 1;
  }

  const inputArg = positionals[0];
  const readFromStdin = inputArg === '-';

  let source;
  let sourceName;
  if (readFromStdin) {
    source = await readStdin();
    sourceName = 'stdin';
  } else {
    if (!existsSync(inputArg)) {
      process.stderr.write(`${TOOL_NAME}: input file not found: ${inputArg}\n`);
      return 1;
    }
    source = await readFile(inputArg, 'utf8');
    sourceName = inputArg;
  }

  let css = DEFAULT_CSS;
  if (values['no-css']) {
    css = '';
  } else if (values.css) {
    if (!existsSync(values.css)) {
      process.stderr.write(`${TOOL_NAME}: CSS file not found: ${values.css}\n`);
      return 1;
    }
    css = await readFile(values.css, 'utf8');
  }

  const { html, title } = convertMarkdown(source, {
    fragment: values.fragment,
    title: values.title,
    lang: values.lang,
    css,
    stylesheet: values.stylesheet,
    toc: values.toc,
    tocTitle: values['toc-title'],
    bodyClass: values['body-class'],
    sourceName,
  });

  if (values.stdout) {
    process.stdout.write(html);
    return 0;
  }

  let outputPath;
  if (values.output) {
    outputPath = values.output;
  } else if (positionals[1]) {
    outputPath = positionals[1];
  } else if (readFromStdin) {
    process.stderr.write(`${TOOL_NAME}: an output file is required when reading from stdin\n`);
    return 1;
  } else {
    outputPath = path.join(
      path.dirname(sourceName),
      path.basename(sourceName).replace(/\.[^.]+$/, '') + '.html',
    );
  }

  const outputDir = path.dirname(path.resolve(outputPath));
  if (!existsSync(outputDir)) {
    process.stderr.write(`${TOOL_NAME}: output directory does not exist: ${outputDir}\n`);
    return 1;
  }

  await writeFile(outputPath, html, 'utf8');
  process.stderr.write(`${TOOL_NAME}: wrote ${outputPath} (${title})\n`);
  return 0;
}

/**
 * True when this file is the entry point of the process.
 * `realpathSync` is used so that the check still works when the script is
 * invoked through a symlink (for example a globally installed npm bin).
 */
function isEntryPoint() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(__filename);
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      process.stderr.write(`${TOOL_NAME}: ${error?.message ?? error}\n`);
      process.exitCode = 1;
    });
}
