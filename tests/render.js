#!/usr/bin/env node
/**
 * Renders a Seeedash page with a payload from tests/out/ at the E1003's 1872x1404, reduced to 16 grays,
 * and reports the chosen text size and any word split across lines.
 *
 *   node tests/render.js seeedash/meals-this-week-upload.html tests/out/meals-this.js tests/out/meals-this.png
 */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const [pageFile, payloadFile, outPng] = process.argv.slice(2);
if (!outPng) { console.error('usage: node tests/render.js <page.html> <payload.js> <out.png>'); process.exit(2); }
const html = fs.readFileSync(pageFile, 'utf8')
  .replace(/<script src="[^"]*"\s*\n?\s*onerror="[^"]*"><\/script>/, () => '<script>' + fs.readFileSync(payloadFile, 'utf8').replace(/<\//g, '<\\/') + '</script>');
const tmp = path.join(__dirname, 'out', '_render.html');
fs.writeFileSync(tmp, html);
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1872, height: 1404 } });
  p.on('pageerror', e => console.log('PAGE ERROR', e.message));
  const t0 = Date.now();
  await p.goto('file://' + tmp, { waitUntil: 'load' });
  const loadMs = Date.now() - t0;
  const info = await p.evaluate(() => {
    const split = [];
    document.querySelectorAll('.c, .ev .n').forEach(c => {
      const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); let x;
      while ((x = w.nextNode())) { const re = /\S+/g; let m; while ((m = re.exec(x.data))) {
        const r = document.createRange(); r.setStart(x, m.index); r.setEnd(x, m.index + m[0].length);
        if (new Set([...r.getClientRects()].filter(q => q.width > 0).map(q => Math.round(q.top))).size > 1) split.push(m[0]); } }
    });
    const box = document.getElementById('box');
    return { font: box ? box.style.fontSize : 'n/a', splitWords: split };
  });
  await p.screenshot({ path: outPng });
  await b.close();
  console.log(JSON.stringify({ loadMs, ...info, png: outPng }));
  console.log('(Optional) 16-gray preview: python3 -c "from PIL import Image; Image.open(\'' + outPng + '\').convert(\'L\').quantize(colors=16).convert(\'L\').save(\'' + outPng + '\')"');
})();
