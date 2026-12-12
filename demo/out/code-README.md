# markdown2html

A small command-line tool that converts a Markdown file into a standalone, self-contained HTML file.

- Parses GitHub-Flavoured Markdown via [`marked`](https://marked.js.org)
- Writes a complete HTML document with a responsive stylesheet embedded
- Adds stable `id` attributes to headings and can build a table of contents
- Reads from a file or `stdin`, writes to a file or `stdout`

## Requirements

Node.js 20 or newer.

## Installation

Install the dependencies:

```sh
npm install
```

Run it directly from this directory:

```sh
node markdown2html.js README.md
```

Or install it globally to get the `markdown2html` command:

```sh
npm install -g .
```

## Usage

```
markdown2html <input.md> [output.html]
markdown2html <input.md> -o <output.html>
cat input.md | markdown2html - --stdout
```

If no output path is given, the input file is converted in place: the extension is
replaced with `.html`, so `notes.md` becomes `notes.html`.

### Options

| Option | Description |
| --- | --- |
| `-o, --output <file>` | Write the HTML to `<file>`. |
| `--stdout` | Write the HTML to stdout instead of a file. |
| `--fragment` | Emit only the HTML fragment, with no `<html>`/`<head>` wrapper. |
| `--title <title>` | Set the document `<title>`. |
| `--lang <code>` | Document language (default: `en`). |
| `--css <file>` | Embed the CSS from `<file>` instead of the default stylesheet. |
| `--stylesheet <url>` | Link an external stylesheet instead of embedding CSS. |
| `--no-css` | Do not include any CSS. |
| `--toc` | Insert a table of contents built from the document headings. |
| `--toc-title <text>` | Title for the table of contents (default: `Table of contents`). |
| `--body-class <text>` | Add a class to the `<body>` element. |
| `-h, --help` | Show the help text. |
| `-v, --version` | Show the version. |

## Examples

Convert a file, deriving the output name from the input:

```sh
markdown2html README.md
# => wrote README.html (markdown2html)
```

Convert to an explicit output file and set the page title:

```sh
markdown2html docs/guide.md -o build/guide.html --title "User Guide"
```

Add a table of contents:

```sh
markdown2html docs/guide.md --toc --toc-title "On this page"
```

Pipe Markdown through the tool:

```sh
cat README.md | markdown2html - --stdout > README.html
```

Emit only the body, for embedding in an existing page:

```sh
markdown2html README.md --fragment --no-css
```

Use your own stylesheet:

```sh
markdown2html README.md --css theme.css
# or link an external file
markdown2html README.md --stylesheet https://example.com/style.css
```

## Front matter

If the Markdown file starts with a YAML-style front matter block, it is removed
from the output and its `title` is used as the document title. Other keys are
ignored.

```markdown
---
title: My Page
---

# My Page

Content...
```

## Output

The generated file is a complete, standalone document:

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="markdown2html">
<title>My Page</title>
<style>
/* default stylesheet */
</style>
</head>
<body>
<main>
<h1 id="my-page">My Page</h1>
<p>Content...</p>
</main>
</body>
</html>
```

The embedded stylesheet supports light and dark colour schemes via
`prefers-color-scheme`, and the page is print-friendly.

### Heading ids and the table of contents

Headings are given GitHub-style slugs (`## Section Two` becomes
`id="section-two"`). If a slug is used more than once, a numeric suffix is
appended (`section-two-1`). With `--toc`, a nested `<nav>` listing all
headings is inserted above the content.

## API

The module can also be used programmatically:

```js
import { convertMarkdown } from './markdown2html.js';

const { html, title, headings } = convertMarkdown('# Hello\n\nWorld.\n', {
  toc: true,
});

console.log(title);    // 'Hello'
console.log(headings); // [{ depth: 1, text: 'Hello', id: 'hello' }]
console.log(html);     // full HTML document
```

### `convertMarkdown(markdown, options)`

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `fragment` | `boolean` | `false` | Return only the body fragment. |
| `title` | `string` | auto | Override the document title. |
| `lang` | `string` | `'en'` | Document language. |
| `css` | `string` | built-in | CSS to embed; `''` omits it. |
| `stylesheet` | `string` | – | URL of an external stylesheet to link. |
| `toc` | `boolean` | `false` | Build a table of contents. |
| `tocTitle` | `string` | `'Table of contents'` | Table of contents heading. |
| `bodyClass` | `string` | – | Extra class for `<body>`. |
| `sourceName` | `string` | `''` | Input name, used to derive a default title. |

Returns `{ html, title, headings }`.

Other exports: `slugify(text)`, `buildToc(headings)`, and `DEFAULT_CSS`.

## Development

Run the test suite:

```sh
npm test
```

The tests use Node's built-in test runner and cover both the conversion
functions and the command-line interface.

## Project layout

```
markdown2html.js       # CLI entry point and conversion logic
markdown2html.test.js  # test suite
package.json
README.md
```

## License

MIT
