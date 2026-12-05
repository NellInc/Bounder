import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {mkdir, stat, writeFile} from 'node:fs/promises';
import {createServer} from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const requireRoot = createRequire(path.join(repo, 'package.json'));
const {chromium} = requireRoot('playwright');
let server;
let browser;
let timeout;
try {
  server = await createServer({root: here, configFile: path.join(here, 'vite.config.ts')});
  await server.listen();
  const address = server.httpServer.address();
  if (!address || typeof address === 'string') throw new Error('No Vite TCP listener.');
  browser = await chromium.launch({headless: true});
  const page = await browser.newPage({viewport: {width: 1920, height: 1080}});
  page.on('pageerror', error => console.error('Browser error:', error.message));
  await page.goto(`http://127.0.0.1:${address.port}/render.html`);
  await page.waitForFunction(() => typeof window.renderGuardian === 'function', null, {timeout: 60000});
  const result = await Promise.race([
    page.evaluate(() => window.renderGuardian()),
    new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Guardian render exceeded 10 minutes.')), 600000);
    }),
  ]);
  const output = path.join(here, 'output/guardian-local.mp4');
  const file = await stat(output);
  if (file.size === 0) throw new Error('FFmpeg produced an empty output.');
  await mkdir(path.join(here, 'output'), {recursive: true});
  const receipt = {...result, output, bytes: file.size, completedAt: new Date().toISOString()};
  await writeFile(path.join(here, 'output/render-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify(receipt, null, 2));
} finally {
  clearTimeout(timeout);
  try {if (browser) await browser.close();}
  finally {if (server) await server.close();}
}
