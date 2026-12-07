import os, json, pathlib, re
from playwright.sync_api import sync_playwright
env = {}
for l in pathlib.Path(os.path.expanduser('~/.hermes/secrets/nurse-course-supabase.env')).read_text().splitlines():
    if '=' in l: k, v = l.split('=', 1); env[k] = v
BASE = 'https://kea1e.github.io/nurse-ai-course/'
OUT = pathlib.Path(os.path.expanduser('~/.hermes/cache/scratch/nc-qa')); OUT.mkdir(exist_ok=True)
mods = sorted(p.stem for p in pathlib.Path('content/modules').glob('*.md'))
report = {'console': [], 'failed_requests': [], 'pages': {}}
with sync_playwright() as p:
    b = p.chromium.launch()
    for vw, size in [('desk', (1440, 900)), ('mob', (390, 844))]:
        ctx = b.new_context(viewport={'width': size[0], 'height': size[1]})
        pg = ctx.new_page()
        pg.on('console', lambda m: m.type in ('error', 'warning') and report['console'].append(f'{m.type}: {m.text[:200]}'))
        pg.on('requestfailed', lambda r: report['failed_requests'].append(r.url[:120]))
        pg.on('response', lambda r: r.status >= 400 and report['failed_requests'].append(f'{r.status} {r.url[:120]}'))
        pg.goto(BASE + '?qa=1'); pg.wait_for_timeout(2500)
        pg.screenshot(path=str(OUT / f'{vw}-00-login.png'), full_page=True)
        pg.fill('input[type=email]', env['TEST_USER_EMAIL']); pg.fill('input[type=password]', env['TEST_USER_PASSWORD'])
        pg.keyboard.press('Enter'); pg.wait_for_timeout(4000)
        routes = ['dashboard', 'datasets', 'sources', 'glossary', 'settings'] + (['module/' + m for m in mods] if vw == 'desk' else ['module/03-sheets'])
        for r in routes:
            pg.goto(BASE + '#/' + r); pg.wait_for_timeout(2500)
            name = f'{vw}-{r.replace("/", "_")}'
            pg.screenshot(path=str(OUT / f'{name}.png'), full_page=(vw == 'mob' or r == 'dashboard'))
            info = pg.evaluate('''()=>{const m=document.querySelector('main')||document.body;return {h1:[...document.querySelectorAll('h1')].map(e=>e.innerText),
              rawMd:(m.innerText.match(/(^|\\n)(#{1,3} |\\*\\*[^*]+$|\\[ \\] |\\{#)/g)||[]).length,
              checks:document.querySelectorAll('input[type=checkbox]').length,
              imgsBroken:[...document.images].filter(i=>i.complete&&i.naturalWidth===0).length,
              links:[...m.querySelectorAll('a[href]')].map(a=>a.href).filter(h=>!h.includes('#/')).slice(0,40),
              overflowX:document.documentElement.scrollWidth>innerWidth+2, words:m.innerText.split(/\\s+/).length}}''')
            report['pages'][name] = info
        if vw == 'desk':
            pg.goto(BASE + '#/module/03-sheets'); pg.wait_for_timeout(2500)
            box = pg.locator('textarea, input[placeholder*=sk i], input[aria-label*=question i]').first
            box.fill('Which Virginia source covers stock epinephrine, and what module teaches comparing it to my manual?')
            pg.get_by_role('button', name='Send question').click(); pg.wait_for_timeout(20000)
            pg.screenshot(path=str(OUT / 'desk-chat.png'))
            report['chat_text'] = pg.evaluate("()=>{const a=document.querySelector('aside');return a?a.innerText.slice(-700):'no aside'}")
        ctx.close()
    b.close()
# external link check
import urllib.request
ext = sorted({l for v in report['pages'].values() for l in v['links'] if l.startswith('http') and 'kea1e.github.io' not in l})
bad = []
for u in ext:
    try:
        req = urllib.request.Request(u, method='GET', headers={'User-Agent': 'Mozilla/5.0'})
        with urllib.request.urlopen(req, timeout=15) as r: code = r.status
    except urllib.error.HTTPError as e: code = e.code
    except Exception as e: code = str(e)[:40]
    if code != 200: bad.append((code, u))
report['external_links'] = len(ext); report['bad_links'] = bad
(OUT / 'report.json').write_text(json.dumps(report, indent=1))
print(json.dumps({k: v for k, v in report.items() if k != 'pages'}, indent=1)[:3000])
for k, v in report['pages'].items():
    flags = [f for f, c in [('RAWMD', v['rawMd']), ('OVERFLOW', v['overflowX']), ('BROKENIMG', v['imgsBroken'])] if c]
    print(k, v['h1'], 'checks', v['checks'], 'words', v['words'], flags)
