// Run with Playwright available through NODE_PATH. No network or page scripts are used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const source = fs.readFileSync(path.join(__dirname, 'leciar-battle-mutation-breakdown.user.js'), 'utf8');
const skillRow = (name, count, condition, good = 0, bad = 0) => `<tr class="skill-detail-row ally-row"><td class="skill-name-cell"><details><summary>${name} (${count})</summary><dl class="battle-setup-skill-info"><dt>使用条件</dt><dd>${condition}</dd></dl></details></td><td class="val-buff">${good}</td><td class="val-debuff">${bad}</td></tr>`;

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort());
    const fixture = `<div class="battle-result"></div><div class="battle-start"><div class="wide-unit" id="index0u"><span class="unit-name-position">A</span></div></div>
      ${Array.from({length: 10}, (_, i) => `<section class="round"><script type="application/json" class="round-status-snapshot">[{"i":0,"h":${i < 8 ? 100 : 0}}]</script></section>`).join('')}
      <section class="round">${Array.from({length: 5}, (_, i) => `<span class="actor">Aの行動！</span>(${i + 1}行動目)<section class="checkactions" id="index0and${i + 1}"><section class="action"></section></section>`).join('')}<script type="application/json" class="round-status-snapshot">[{"i":0,"h":0}]</script></section>
      <div class="turn"><div class="passive-text"><span class="actor">Aの自動行動！</span></div></div>
      <table><tr class="ally-row"><td class="summary-name-cell">A</td></tr>
      ${skillRow('開始', 1, '戦闘開始時', 6)}${skillRow('ターン', 6, 'ターン開始時', 18, 3)}
      ${skillRow('行動前', 2, '自分行動前', 9)}${skillRow('未発動', 0, 'ターン開始時')}
      ${skillRow('不一致', 9, 'ターン開始時')}${skillRow('被ダメ', 2, '被ダメージ時')}
      ${skillRow('通常', 3, 'SLv0以上 / 通常時', 12, 6)}</table>`;
    await page.setContent(fixture);
    await page.addScriptTag({content: source});
    const texts = await page.locator('.leciar-skill-performance').allTextContents();
    assert.match(texts[0], /100\.0% \(1\/1\)/);
    assert.match(texts[1], /発動率 75\.0% \(6\/8\)/);
    assert.match(texts[2], /40\.0% \(2\/5\)/);
    assert.match(texts[3], /0\.0% \(0\/8\)/);
    assert.match(texts[4], /^発動率 -$/);
    assert.match(texts[5], /^発動率 -$/);
    assert.equal(texts[6], '');
    await page.addScriptTag({content: source});
    assert.equal(await page.locator('.leciar-skill-performance').count(), 7);
    assert.deepEqual(await page.locator('.val-buff').allTextContents(), ['6(6.0)', '18(3.0)', '9(4.5)', '0(-)', '0(0.0)', '0(0.0)', '12(4.0)']);
    assert.equal(await page.locator('.val-debuff').nth(1).textContent(), '3(0.5)');
    // A missing snapshot cannot be treated as a dead actor or a zero opportunity.
    await page.setContent(fixture.replace(/<script type="application\/json" class="round-status-snapshot">.*?<\/script>/, ''));
    await page.addScriptTag({content: source});
    assert.match((await page.locator('.leciar-skill-performance').allTextContents())[1], /^発動率 -$/);
    await page.setContent(fixture.replace('id="index0u"', 'id="index1u"') + '<div class="battle-start"><div class="wide-unit" id="index0u"><span class="unit-name-position">A</span></div></div>');
    await page.addScriptTag({content: source});
    assert.match((await page.locator('.leciar-skill-performance').allTextContents())[2], /^発動率 -$/);

    // Full official records remain available while the visible rounds are detached.
    await page.setContent(fixture);
    await page.evaluate(() => {
      window.roundSections = [...document.querySelectorAll('.round')].map((el, i) => ({num: i + 1, html: el.outerHTML}));
      const last = window.roundSections.at(-1);
      last.html += last.html; // repeated action numbers must not enlarge the denominator
      document.querySelectorAll('.round').forEach(el => el.remove());
    });
    await page.addScriptTag({content: source});
    assert.match((await page.locator('.leciar-skill-performance').allTextContents())[2], /40\.0% \(2\/5\)/);
    await page.evaluate(() => { delete window.roundSections; });

    for (const file of process.argv.slice(2)) {
      const html = fs.readFileSync(file, 'utf8')
        .replace(/<script\b(?![^>]*type="application\/json")[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/\son\w+="[^"]*"/gi, '');
      await page.setContent(html, {waitUntil: 'domcontentloaded'});
      // Saved pages may contain output from an older installed version.
      await page.locator('.leciar-mutation-breakdown-added, .leciar-original-skill-name, .leciar-skill-performance, #leciar-mutation-impact-panel, #leciar-mutation-breakdown-style').evaluateAll(nodes => nodes.forEach(n => n.remove()));
      await page.addScriptTag({content: source});
      const report = await page.evaluate(() => [...document.querySelectorAll('.skill-detail-row')].filter(row => row.querySelector('.skill-name-cell')).map(row => {
        const summary = row.querySelector('summary');
        return {name: summary?.textContent, text: row.querySelector('.leciar-skill-performance')?.textContent, effects: row.querySelector('.leciar-mutation-breakdown-added')?.textContent};
      }));
      assert.ok(report.length > 0);
      assert.ok(report.every(r => typeof r.text === 'string'));
      // Older pages do not expose usage conditions; rates must remain unknown.
      if (await page.locator('.battle-setup-skill-info').count()) {
        assert.ok(report.some(r => r.text.includes('発動率')));
      } else {
        assert.ok(report.every(r => r.text === '発動率 -'));
      }
      assert.ok(report.some(r => r.effects));
      assert.ok(report.every(r => !/NaN|Infinity/.test(r.text)));
      console.log(path.basename(file), JSON.stringify(report.filter(r => /セニティ|モルバス|フォーカス|レソリュート/.test(r.name)).slice(0, 6)));
    }
    console.log('PASS: averages, alive turns, action opportunities, zero casts, unknown conditions, missing snapshots, idempotency, saved logs');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
