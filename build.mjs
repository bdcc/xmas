// Bundles src/ into self-contained pages.
//   node build.mjs         index.html (also works offline by double-click) and draw.html (served by party.mjs)
//   node build.mjs --site  docs/ for GitHub Pages, from site.config.json. With a relay address set,
//                          the site also gets online parties and the tv/ and draw/ pages.
import { build } from 'esbuild';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const forSite = process.argv.includes('--site');
const config = forSite ? JSON.parse(await readFile(process.env.CONFIG ?? 'site.config.json', 'utf8')) : { site: '', relay: '' };

// What social apps show for a link. They never see the part after "#", so it is the same for every drawing.
const meta = site => {
  const title = 'Light Pegs: make a glowing Christmas picture', about = 'Draw with glowing pegs, write a message in lights, and send it to a friend.';
  return `<meta name="description" content="${about}">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${about}">
<meta property="og:url" content="${site}">
<meta property="og:image" content="${site}preview.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Santa made of glowing pegs on a red-framed peg board">
<meta name="twitter:card" content="summary_large_image">
`;
};

async function page(name, target, out) {
  const { outputFiles } = await build({
    entryPoints: [`src/${name}.js`],
    bundle: true,
    minify: true,
    format: 'esm',
    target,
    write: false,
    loader: { '.woff2': 'dataurl' },
    define: {
      // TEST=1 exposes internals on window.__test; the normal build strips it.
      TEST_HOOK: String(process.env.TEST === '1'),
      RELAY: JSON.stringify(config.relay),
      SITE: JSON.stringify(config.site),
    },
  });
  const css = await readFile(`src/${name === 'main' ? 'style' : name}.css`, 'utf8');
  const html = (await readFile(`src/${name === 'main' ? 'template' : name}.html`, 'utf8'))
    .replace('<!--META-->\n', () => (forSite ? meta(config.site) : ''))
    .replace('/*CSS*/', () => css)
    .replace('/*JS*/', () => outputFiles[0].text.replaceAll('</script', '<\\/script'));
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, html);
  console.log(`${out}: ${(html.length / 1024).toFixed(0)} KB`);
}

if (forSite) {
  const dir = process.env.OUT ?? 'docs';
  await mkdir(dir, { recursive: true });
  // Pages left from a build with a relay would be dead ends without one.
  if (!config.relay) await Promise.all(['draw', 'tv'].map(p => rm(join(dir, p, 'index.html'), { force: true })));
  await Promise.all([
    page('main', 'es2022', join(dir, 'index.html')),
    ...(config.relay ? [page('draw', 'es2020', join(dir, 'draw/index.html')), page('tv', 'chrome68', join(dir, 'tv/index.html'))] : []),
    copyFile('src/preview.png', join(dir, 'preview.png')),
    writeFile(join(dir, '.nojekyll'), ''),
  ]);
} else {
  const out = process.env.OUT ?? 'index.html';
  await Promise.all([page('main', 'es2022', out), page('draw', 'es2020', join(dirname(out), 'draw.html'))]);
}
