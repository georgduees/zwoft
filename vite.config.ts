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

export default defineConfig({
  // relative asset URLs work both on localhost and under /zwoft/ on GitHub Pages
  base: './',
  plugins: [zwoftHtml()],
  define: { __ZWOFT_VERSION__: JSON.stringify(pkg.version) },
  build: {
    target: 'es2022',
    // the game and the hardware debug page (debug.html)
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        debug: fileURLToPath(new URL('./debug.html', import.meta.url)),
      },
    },
  },
});
