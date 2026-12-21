// Builds the site into _site/: the app files as they are, the service worker stamped with a
// version, and aap-insight-offline.html — the whole app in one file that opens from a USB stick
// or Google Drive with no internet and no website (the last fallback if every host is gone).
// Usage: node tools/build.mjs [version]
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '_site');
const version = (process.argv[2] || new Date().toISOString().replace(/\D/g, '').slice(0, 12)).slice(0, 40);
const read = p => readFileSync(join(root, p), 'utf8');

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const p of ['index.html', 'app.css', 'manifest.webmanifest', '.nojekyll', 'js', 'vendor', 'fonts', 'icons']) cpSync(join(root, p), join(out, p), { recursive: true });
writeFileSync(join(out, 'sw.js'), read('sw.js').replace("const VERSION = 'dev';", 'const VERSION = ' + JSON.stringify(version) + ';'));

const b64 = p => readFileSync(join(root, p)).toString('base64');
const css = read('app.css').replace(/url\((fonts\/[\w.-]+\.woff2)\)/g, (_, p) => 'url(data:font/woff2;base64,' + b64(p) + ')');
const script = p => '<script>' + read(p).replace(/<\/script/gi, '<\\/script') + '</script>';
let html = read('index.html')
  .replace(/<link rel="manifest"[^>]*>\n?/, '')
  .replace(/<link rel="apple-touch-icon"[^>]*>\n?/, '')
  .replace('href="icons/icon.svg"', 'href="data:image/svg+xml;base64,' + b64('icons/icon.svg') + '"')
  .replace('<link rel="stylesheet" href="app.css">', () => '<style>' + css + '</style>')
  .replace(/<script src="([\w/.-]+)"><\/script>/g, (_, p) => script(p));
if (/(?:src|href)="(?!data:|https?:|#)[^"]+"/.test(html.replace(/<script>[\s\S]*?<\/script>|<style>[\s\S]*?<\/style>/g, ''))) {
  throw new Error('offline build still links a local file');
}
html = html.replace('<title>AAP Insight</title>', '<title>AAP Insight (ออฟไลน์)</title>');
writeFileSync(join(out, 'aap-insight-offline.html'), html);
console.log('built _site/ (version ' + version + '), offline file ' + Math.round(html.length / 1024) + ' KB');
