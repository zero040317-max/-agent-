import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, mkdtemp, writeFile, rm, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { convertMarkdown, slugify, buildToc } from './markdown2html.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(__dirname, 'markdown2html.js');

/** Run the CLI with data piped to stdin, and collect stdout/stderr. */
function runWithStdin(args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [CLI, ...args]);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'markdown2html-test-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/* ------------------------------------------------------------------ */
/* Unit tests                                                          */
/* ------------------------------------------------------------------ */

test('slugify lowercases, strips punctuation and dashes spaces', () => {
  assert.equal(slugify('Hello, World!'), 'hello-world');
  assert.equal(slugify('  A   B  '), 'a-b');
  assert.equal(slugify('C++ & C#'), 'c-c');
  assert.equal(slugify('---'), '');
});

test('convertMarkdown produces a full HTML document', () => {
  const { html, title } = convertMarkdown('# Hello');
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>Hello<\/title>/);
  assert.match(html, /<h1 id="hello">Hello<\/h1>/);
  assert.equal(title, 'Hello');
});

test('convertMarkdown fragment mode omits the document wrapper', () => {
  const { html } = convertMarkdown('# Hello', { fragment: true });
  assert.doesNotMatch(html, /<!DOCTYPE html>/);
  assert.doesNotMatch(html, /<html/);
  assert.match(html, /<h1 id="hello">Hello<\/h1>/);
});

test('front matter title is used, and body excludes front matter', () => {
  const { html, title } = convertMarkdown('---\ntitle: From Front Matter\n---\n\n# Body\n');
  assert.equal(title, 'From Front Matter');
  assert.match(html, /<title>From Front Matter<\/title>/);
  assert.doesNotMatch(html, /From Front Matter<\/h1>/);
  assert.match(html, /<h1 id="body">Body<\/h1>/);
});

test('explicit title overrides the front matter title', () => {
  const { title } = convertMarkdown('---\ntitle: Front\n---\n\n# Body\n', { title: 'Explicit' });
  assert.equal(title, 'Explicit');
});

test('duplicate headings get unique ids', () => {
  const { html, headings } = convertMarkdown('# Same\n\n# Same\n');
  assert.equal(headings.length, 2);
  assert.match(html, /<h1 id="same">Same<\/h1>/);
  assert.match(html, /<h1 id="same-1">Same<\/h1>/);
});

test('no-css omits the style element', () => {
  const { html } = convertMarkdown('# Hi', { css: '' });
  assert.doesNotMatch(html, /<style>/);
});

test('stylesheet option links instead of embedding CSS', () => {
  const { html } = convertMarkdown('# Hi', { css: '', stylesheet: 'style.css' });
  assert.match(html, /<link rel="stylesheet" href="style\.css">/);
  assert.doesNotMatch(html, /<style>/);
});

test('code fences are escaped and get a language class', () => {
  const { html } = convertMarkdown('```js\nconst a = "<b>";\n```\n');
  assert.match(html, /<code class="language-js">/);
  assert.match(html, /&lt;b&gt;/);
  assert.doesNotMatch(html, /<b>/);
});

test('the title is HTML-escaped', () => {
  const { html } = convertMarkdown('# Hi', { title: 'A <script> & "quotes"' });
  assert.match(html, /<title>A &lt;script&gt; &amp; &quot;quotes&quot;<\/title>/);
  assert.doesNotMatch(html, /<script>/);
});

test('the title falls back to the first heading when no override is given', () => {
  const { title } = convertMarkdown('# Heading Title\n\nBody.\n');
  assert.equal(title, 'Heading Title');
});

test('the title falls back to the source file name when there is no heading', () => {
  const { title } = convertMarkdown('Just a paragraph.\n', { sourceName: 'notes.md' });
  assert.equal(title, 'notes');
});

test('toc is inserted when requested', () => {
  const { html } = convertMarkdown('# One\n\n## Two\n', { toc: true });
  assert.match(html, /<nav class="toc"/);
  assert.match(html, /<a href="#one">One<\/a>/);
  assert.match(html, /<a href="#two">Two<\/a>/);
});

test('buildToc nests headings by depth', () => {
  const toc = buildToc([
    { depth: 1, text: 'A', id: 'a', children: [] },
    { depth: 2, text: 'B', id: 'b', children: [] },
  ]);
  assert.match(toc, /<ul>[\s\S]*<a href="#a">A<\/a>[\s\S]*<ul>[\s\S]*<a href="#b">B<\/a>/);
});

test('bodyClass is applied to the body element', () => {
  const { html } = convertMarkdown('# Hi', { bodyClass: 'custom' });
  assert.match(html, /<body class="custom">/);
});

/* ------------------------------------------------------------------ */
/* CLI tests                                                           */
/* ------------------------------------------------------------------ */

test('CLI converts a file and writes the output', async () => {
  await withTempDir(async (dir) => {
    const input = path.join(dir, 'doc.md');
    const output = path.join(dir, 'doc.html');
    await writeFile(input, '# CLI Doc\n\nHello.\n');

    const { stderr } = await execFileAsync('node', [CLI, input, output]);
    assert.match(stderr, /wrote/);
    assert.ok(existsSync(output));

    const html = await readFile(output, 'utf8');
    assert.match(html, /<!DOCTYPE html>/);
    assert.match(html, /<h1 id="cli-doc">CLI Doc<\/h1>/);
  });
});

test('CLI --title sets the page title', async () => {
  await withTempDir(async (dir) => {
    const input = path.join(dir, 'titled.md');
    await writeFile(input, '# Heading\n\nHello.\n');

    const { stdout } = await execFileAsync('node', [CLI, input, '--stdout', '--title', 'Custom Title']);
    assert.match(stdout, /<title>Custom Title<\/title>/);
    assert.doesNotMatch(stdout, /<title>Heading<\/title>/);
  });
});

test('CLI --title overrides the front matter title', async () => {
  await withTempDir(async (dir) => {
    const input = path.join(dir, 'fm.md');
    await writeFile(input, '---\ntitle: Front Matter\n---\n\n# Heading\n');

    const { stdout } = await execFileAsync('node', [CLI, input, '--stdout', '--title', 'From CLI']);
    assert.match(stdout, /<title>From CLI<\/title>/);
  });
});

test('CLI --title is escaped in the output', async () => {
  await withTempDir(async (dir) => {
    const input = path.join(dir, 'esc.md');
    await writeFile(input, '# Heading\n');

    const { stdout } = await execFileAsync('node', [CLI, input, '--stdout', '--title', 'A <b> & "q"']);
    assert.match(stdout, /<title>A &lt;b&gt; &amp; &quot;q&quot;<\/title>/);
    assert.doesNotMatch(stdout, /<title>[^<]*<b>/);
  });
});

test('CLI defaults the output path to the input path with a .html extension', async () => {
  await withTempDir(async (dir) => {
    const input = path.join(dir, 'auto.md');
    await writeFile(input, '# Auto\n');

    await execFileAsync('node', [CLI, input]);
    assert.ok(existsSync(path.join(dir, 'auto.html')));
  });
});

test('CLI --stdout writes the document to stdout', async () => {
  await withTempDir(async (dir) => {
    const input = path.join(dir, 'pipe.md');
    await writeFile(input, '# Piped\n');

    const { stdout } = await execFileAsync('node', [CLI, input, '--stdout']);
    assert.match(stdout, /<h1 id="piped">Piped<\/h1>/);
  });
});

test('CLI reads from stdin when the input is "-"', async () => {
  const { code, stdout } = await runWithStdin(['-', '--stdout'], '# From Stdin\n');
  assert.equal(code, 0);
  assert.match(stdout, /<h1 id="from-stdin">From Stdin<\/h1>/);
});

test('CLI fails with a non-zero exit code for a missing input file', async () => {
  await assert.rejects(
    execFileAsync('node', [CLI, '/definitely/not/here.md']),
    (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /input file not found/);
      return true;
    },
  );
});

test('CLI works when invoked through a symlink', async () => {
  await withTempDir(async (dir) => {
    const input = path.join(dir, 'link.md');
    await writeFile(input, '# Linked\n');

    const link = path.join(dir, 'm2h');
    await symlink(CLI, link);

    const { stdout } = await execFileAsync('node', [link, input, '--stdout']);
    assert.match(stdout, /<h1 id="linked">Linked<\/h1>/);
  });
});

test('CLI --help and --version succeed', async () => {
  const help = await execFileAsync('node', [CLI, '--help']);
  assert.match(help.stdout, /Usage:/);

  const version = await execFileAsync('node', [CLI, '--version']);
  assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+$/);
});
