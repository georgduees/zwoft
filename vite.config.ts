import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { headTags, site } from './site.config.ts';

const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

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
      const skip = (f: string) => f.startsWith('og/') || f.endsWith('.map');
      const files = ['./', ...Object.keys(bundle), ...publicFiles(fileURLToPath(new URL('./public', import.meta.url)))]
        .filter((f) => !skip(f));
      const source = fs.readFileSync(new URL('./src/pwa/sw.js', import.meta.url), 'utf8')
        .replace('__VERSION__', pkg.version)
        .replace('__FILES__', JSON.stringify([...new Set(files)].sort()));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  // relative asset URLs work both on localhost and under /zwoft/ on GitHub Pages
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
