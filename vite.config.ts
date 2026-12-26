import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { headTags, site } from './site.config.ts';

const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

const CART = 'cart/zwoft.js';
const cart = fs.readFileSync(new URL(`./public/${CART}`, import.meta.url));
/**
 * The built page loads the cart under a name of its content: the service
 * worker serves files cache-first, so under a fixed name the first visit
 * after a release ran the new host with the old cart.
 */
const cartFile = `cart/zwoft.${createHash('sha256').update(cart).digest('hex').slice(0, 10)}.js`;

/** Fills the placeholders the cart export leaves in index.html. */
function zwoftHtml(): Plugin {
  return {
    name: 'zwoft-html',
    transformIndexHtml(html, ctx) {
      if (!ctx.filename.endsWith('/index.html') && !ctx.filename.endsWith('\\index.html')) return html;
      const start = fs.readFileSync(new URL('./src/start/start.html', import.meta.url), 'utf8');
      const fill = (marker: string, content: string) => {
        if (!html.includes(marker)) throw new Error(`index.html lacks ${marker}; re-run npm run carts`);
        html = html.replace(marker, () => content);
      };
      fill('<!--zwoft:head-->', headTags(pkg.version));
      fill('<!--zwoft:start-->', start.replace('%VERSION%', pkg.version));
      html = html.replace('<title>Zwoft</title>', `<title>${site.title}</title>`);
      if (!ctx.server) {
        const src = `e.src = "${CART}"`;
        if (!html.includes(src)) throw new Error(`index.html does not load ${CART}`);
        html = html.replace(src, `e.src = "${cartFile}"`);
      }
      return html;
    },
  };
}

/** Lists every file under a public folder, relative to it. */
function publicFiles(dir: string, prefix = ''): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory()
    ? publicFiles(`${dir}/${entry.name}`, `${prefix}${entry.name}/`)
    : [`${prefix}${entry.name}`]));
}

/** Emits sw.js with the version and every built and public file to precache. */
function serviceWorker(): Plugin {
  return {
    name: 'zwoft-sw',
    apply: 'build',
    // after the HTML pages are emitted
    enforce: 'post',
    generateBundle(_options, bundle) {
      this.emitFile({ type: 'asset', fileName: cartFile, source: cart });
      // (the plain cart file stays in dist for pages opened before the release)
      const skip = (f: string) => f.startsWith('og/') || f.endsWith('.map') || f === CART || f === 'cart/source.sha';
      const files = ['./', cartFile, ...Object.keys(bundle), ...publicFiles(fileURLToPath(new URL('./public', import.meta.url)))]
        .filter((f) => !skip(f));
      const source = fs.readFileSync(new URL('./src/pwa/sw.js', import.meta.url), 'utf8')
        .replace('__VERSION__', pkg.version)
        .replace('__FILES__', JSON.stringify([...new Set(files)].sort()));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  // relative asset URLs work on localhost and at any path
  base: './',
  plugins: [zwoftHtml(), serviceWorker()],
  define: { __ZWOFT_VERSION__: JSON.stringify(pkg.version) },
  build: {
    target: 'es2022',
    // the game, the hardware debug page, the ride page and the spectator page
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        debug: fileURLToPath(new URL('./debug.html', import.meta.url)),
        ride: fileURLToPath(new URL('./ride.html', import.meta.url)),
        watch: fileURLToPath(new URL('./watch.html', import.meta.url)),
        events: fileURLToPath(new URL('./events.html', import.meta.url)),
      },
    },
  },
});
