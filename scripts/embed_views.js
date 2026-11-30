/**
 * Embed every EJS template into a JS module.
 *
 * On a serverless host the app is bundled into a single file and the template
 * files are shipped as separate "included files". If that layout does not match
 * what __dirname resolves to at runtime, res.render throws
 * "Failed to lookup view" and every page 500s.
 *
 * Embedding removes the filesystem from the equation: server.js can write the
 * templates to a temp directory at cold start and render from there, which works
 * whatever the bundler does with paths.
 *
 * Run automatically by the Netlify build command.
 */

const fs = require('fs');
const path = require('path');

const VIEWS_DIR = path.join(__dirname, '..', 'views');
const OUT = path.join(__dirname, '..', 'src', 'views-embedded.js');

function walk(dir, base = '') {
  const out = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + '/' + entry.name : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      Object.assign(out, walk(full, rel));
    } else if (entry.name.endsWith('.ejs')) {
      out[rel] = fs.readFileSync(full, 'utf8');
    }
  }
  return out;
}

if (!fs.existsSync(VIEWS_DIR)) {
  console.error('No views directory at', VIEWS_DIR);
  process.exit(1);
}

const files = walk(VIEWS_DIR);
const names = Object.keys(files).sort();

const body = names
  .map((name) => `  ${JSON.stringify(name)}: ${JSON.stringify(files[name])}`)
  .join(',\n');

const content = `// GENERATED FILE - do not edit by hand.
// Regenerate with: node scripts/embed_views.js
// Source of truth is the views/ directory.

module.exports = {
${body}
};
`;

fs.writeFileSync(OUT, content, 'utf8');

const bytes = Buffer.byteLength(content, 'utf8');
console.log(`Embedded ${names.length} templates into src/views-embedded.js (${Math.round(bytes / 1024)} KB)`);
names.forEach((n) => console.log('  ' + n));
