#!/usr/bin/env python3
"""Screenshot pipeline helpers for the Nurse AI Course (see scripts/shots/README.md).

  shot.py js   WIN 'JS'                    -> run JS in the shot window, print result
  shot.py goto WIN URL                     -> navigate, wait for load
  shot.py rect WIN 'TEXT1' ['TEXT2' ...]   -> find visible elements by aria-label/text/placeholder;
                                              writes /tmp/shot_rect.json (CSS px + viewport metrics)
  shot.py make SCREENSHOT.png SHOT_ID [--pad 160] [--full] [--caption '...']
                                           -> crop around the rects in /tmp/shot_rect.json, draw red boxes,
                                              save site/shots/SHOT_ID.png and add it to manifest.json
"""
import json, subprocess, sys, time, pathlib
ROOT = pathlib.Path(__file__).resolve().parents[2]
SHOTS = ROOT / 'site' / 'shots'
RECT = pathlib.Path('/tmp/shot_rect.json')

def osa(*lines):
    args = ['osascript']
    for l in lines: args += ['-e', l]
    return subprocess.run(args, capture_output=True, text=True).stdout.strip()

def js(win, code):
    return subprocess.run(['osascript', '-e', 'on run a', '-e',
        f'tell application "Google Chrome" to execute active tab of window id {win} javascript (item 1 of a)',
        '-e', 'end run', code], capture_output=True, text=True).stdout.strip()

FIND = r"""
(() => {
  const wanted = %s;
  const vis = (e, v) => { const r = e.getBoundingClientRect(); const s = v.getComputedStyle(e);
    return r.width > 2 && r.height > 2 && r.bottom > 0 && r.right > 0 && r.top < v.innerHeight && r.left < v.innerWidth && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05; };
  const label = e => [e.getAttribute('aria-label'), e.getAttribute('placeholder'), e.getAttribute('data-placeholder'), e.getAttribute('data-tooltip'), e.getAttribute('data-tooltip-text'), e.getAttribute('title'), (e.innerText || '').trim()].filter(Boolean);
  const frames = [];
  function collect(doc, x, y) {
    const v = doc.defaultView;
    if (!v) return;
    frames.push({ doc, v, x, y });
    for (const iframe of doc.querySelectorAll('iframe')) {
      if (!vis(iframe, v)) continue;
      const r = iframe.getBoundingClientRect();
      const child = iframe.contentDocument;
      if (child) collect(child, x + r.left + iframe.clientLeft, y + r.top + iframe.clientTop);
    }
  }
  collect(document, 0, 0);
  const out = [];
  for (const w of wanted) {
    const exact = w.startsWith('='); const t = (exact ? w.slice(1) : w).toLowerCase();
    let best = null, bestArea = Infinity;
    for (const f of frames) for (const e of f.doc.querySelectorAll('body *')) {
      if (!vis(e, f.v)) continue;
      const hit = label(e).some(l => exact ? l.toLowerCase() === t : l.toLowerCase().includes(t));
      if (!hit) continue;
      const r = e.getBoundingClientRect(); const a = r.width * r.height;
      const x = f.x + r.left, y = f.y + r.top;
      if (x >= innerWidth || y >= innerHeight || x + r.width <= 0 || y + r.height <= 0) continue;
      if (a < bestArea) { best = { x, y, w: r.width, h: r.height }; bestArea = a; }
    }
    out.push(best ? { text: w, ...best } : { text: w, missing: true });
  }
  return JSON.stringify({ targets: out, iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio });
})()"""

def bounds(win):
    b = osa(f'tell application "Google Chrome" to get bounds of window id {win}')
    x1, y1, x2, y2 = [int(v) for v in b.replace(' ', '').split(',')]
    return x2 - x1, y2 - y1

def cmd_rect(win, texts):
    res = json.loads(js(win, FIND % json.dumps(texts)))
    res['win_w'], res['win_h'] = bounds(win)
    RECT.write_text(json.dumps(res))
    for t in res['targets']: print(t)

def cmd_make(png, sid, pad=160, full=False, caption=None):
    from PIL import Image, ImageDraw
    meta = json.loads(RECT.read_text())
    im = Image.open(png).convert('RGB')
    k = im.width / meta['win_w']
    s = meta['dpr'] * k
    top = im.height - meta['ih'] * s            # browser toolbar height in image px
    boxes = []
    for t in meta['targets']:
        if t.get('missing'): continue
        boxes.append((t['x'] * s, top + t['y'] * s, (t['x'] + t['w']) * s, top + (t['y'] + t['h']) * s))
    if not boxes and not full: sys.exit('no targets found; nothing to box')
    if full or not boxes:
        crop = (0, top, im.width, im.height)
    else:
        x1 = min(b[0] for b in boxes); y1 = min(b[1] for b in boxes); x2 = max(b[2] for b in boxes); y2 = max(b[3] for b in boxes)
        p = pad * k
        crop = (max(0, x1 - p * 1.6), max(top, y1 - p), min(im.width, x2 + p * 1.6), min(im.height, y2 + p))
    d = ImageDraw.Draw(im)
    lw = max(3, int(4 * k))
    for b in boxes:
        m = 6 * k
        d.rounded_rectangle((b[0] - m, b[1] - m, b[2] + m, b[3] + m), radius=int(8 * k), outline=(229, 57, 53), width=lw)
    out = im.crop(tuple(int(v) for v in crop))
    if out.width > 1200: out = out.resize((1200, int(out.height * 1200 / out.width)), Image.LANCZOS)
    SHOTS.mkdir(parents=True, exist_ok=True)
    out.save(SHOTS / f'{sid}.png', optimize=True)
    man = SHOTS / 'manifest.json'
    ids = set(json.loads(man.read_text())) if man.exists() else set()
    ids.add(sid); man.write_text(json.dumps(sorted(ids)))
    print('saved', SHOTS / f'{sid}.png', out.size, 'boxes', len(boxes))

if __name__ == '__main__':
    a = sys.argv[1:]
    if a[0] == 'js': print(js(a[1], a[2]))
    elif a[0] == 'goto':
        osa(f'tell application "Google Chrome" to set URL of active tab of window id {a[1]} to "{a[2]}"')
        for _ in range(30):
            time.sleep(1)
            if js(a[1], 'document.readyState') == 'complete': break
        time.sleep(2.5); print('loaded', js(a[1], 'location.href'))
    elif a[0] == 'rect': cmd_rect(a[1], a[2:])
    elif a[0] == 'make':
        pad = int(a[a.index('--pad') + 1]) if '--pad' in a else 160
        cap = a[a.index('--caption') + 1] if '--caption' in a else None
        cmd_make(a[1], a[2], pad, '--full' in a, cap)
