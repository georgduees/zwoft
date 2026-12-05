// Site metadata: rendered into index.html as meta, OpenGraph (ogp.me) and
// Twitter card tags at build time (see vite.config.ts).

export const site = {
  name: 'Zwoft',
  title: 'Zwoft – pixel indoor cycling with friends',
  description:
    'Ride your smart trainer through a PICO-8 world: group rides and arcade crit races '
    + 'with friends and bots, right in the browser via Web Bluetooth.',
  /** canonical URL, must end with a slash */
  url: 'https://www.duees.de/zwoft/',
  /** zwoft-api on Uberspace (server/zwoft-api.mjs): Strava upload, later rooms */
  api: 'https://andor.uber.space/zwoft-api',
  /** relative to `url` */
  image: 'og/zwoft.png',
  imageWidth: 1200,
  imageHeight: 630,
  imageAlt: 'Zwoft logo above a pixel-art road leading into a sunset',
  locale: 'en_US',
  themeColor: '#1d2b53',
} as const;

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string
));

/** The <head> tags for index.html. */
export function headTags(version: string): string {
  const image = new URL(site.image, site.url).href;
  const meta: [string, string, string][] = [
    ['name', 'description', site.description],
    ['name', 'theme-color', site.themeColor],
    ['name', 'generator', `zwoft ${version}`],
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', site.name],
    ['property', 'og:title', site.title],
    ['property', 'og:description', site.description],
    ['property', 'og:url', site.url],
    ['property', 'og:locale', site.locale],
    ['property', 'og:image', image],
    ['property', 'og:image:type', 'image/png'],
    ['property', 'og:image:width', String(site.imageWidth)],
    ['property', 'og:image:height', String(site.imageHeight)],
    ['property', 'og:image:alt', site.imageAlt],
    ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'twitter:title', site.title],
    ['name', 'twitter:description', site.description],
    ['name', 'twitter:image', image],
    ['name', 'twitter:image:alt', site.imageAlt],
  ];
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'VideoGame',
    name: site.name,
    description: site.description,
    url: site.url,
    image,
    genre: ['Sports', 'Racing', 'Fitness'],
    gamePlatform: 'Web browser',
    applicationCategory: 'Game',
    softwareVersion: version,
  };
  return [
    `<link rel="canonical" href="${site.url}">`,
    '<link rel="icon" type="image/png" href="label.png">',
    '<link rel="apple-touch-icon" href="icon-192.png">',
    '<link rel="manifest" href="manifest.webmanifest">',
    '<meta name="theme-color" content="#111d35">',
    '<meta name="mobile-web-app-capable" content="yes">',
    ...meta.map(([attr, key, value]) => `<meta ${attr}="${key}" content="${escapeHtml(value)}">`),
    `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`,
  ].join('\n');
}
