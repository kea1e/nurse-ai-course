'use strict';

const app = document.querySelector('#app');
const config = window.CONFIG || {};
const configured = /^https:\/\//.test(config.SUPABASE_URL || '') || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(config.SUPABASE_URL || '');
const client = window.supabase && configured && config.SUPABASE_ANON_KEY
  ? window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, { auth: { detectSessionInUrl: false } }) : null;
const offline = 'Assistant offline';
const walkaways = { 1: 'Office management', 2: 'Across school settings', 3: 'Manual and Virginia law' };
const routes = { dashboard: 'My learning', datasets: 'Datasets', sources: 'Sources', glossary: 'Glossary', settings: 'Settings' };
let sourceCache = null;
async function loadSources() {
  if (sourceCache) return sourceCache;
  const { data, error } = await client.from('sources').select('id,title,publisher,url,verified_on,key_points').order('title');
  if (error) return new Map();
  sourceCache = new Map(data.map(row => [row.id, row]));
  return sourceCache;
}

// Turn [source-id] and [00-module] citations inside rendered text into links.
function linkCitations(root, sources) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const targets = [];
  while (walker.nextNode()) {
    const n = walker.currentNode;
    if (n.parentElement.closest('a, code, pre')) continue;
    if (/\[[a-z0-9]+(?:-[a-z0-9]+)*\]/.test(n.textContent)) targets.push(n);
  }
  for (const n of targets) {
    const frag = document.createDocumentFragment();
    let last = 0;
    const text = n.textContent;
    for (const m of text.matchAll(/\[([a-z0-9]+(?:-[a-z0-9]+)*)\]/g)) {
      const id = m[1];
      const src = sources?.get(id);
      const isModule = /^\d{2}-/.test(id);
      if (!src && !isModule) continue;
      frag.append(text.slice(last, m.index));
      let a;
      if (src && safeUrl(src.url)) {
        a = link(src.title, safeUrl(src.url), 'cite');
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.title = `${src.publisher} — opens in a new tab`;
      } else {
        a = link(isModule ? 'Module ' + (Number(id.slice(0, 2))) : id, isModule ? '#/module/' + id : '#/sources', 'cite');
      }
      frag.append(a);
      last = m.index + m[0].length;
    }
    if (last === 0) continue;
    frag.append(text.slice(last));
    n.replaceWith(frag);
  }
  return root;
}


const LAUNCH = {
  gemini: ['Open Gemini', 'https://gemini.google.com/app'],
  'docs-new': ['Open a new Google Doc', 'https://docs.new'],
  'sheets-new': ['Open a new Google Sheet', 'https://sheets.new'],
  'forms-new': ['Open a new Google Form', 'https://forms.new'],
  'slides-new': ['Open new Google Slides', 'https://slides.new'],
  drive: ['Open Google Drive', 'https://drive.google.com'],
  calendar: ['Open Google Calendar', 'https://calendar.google.com'],
  gmail: ['Open Gmail', 'https://mail.google.com'],
  notebooklm: ['Open NotebookLM', 'https://notebooklm.google.com']
};
let shotManifest = null;
let copyLinks = null;
async function loadCopies() {
  if (copyLinks) return copyLinks;
  try {
    const r = await fetch('./copies.json?v=' + Date.now(), { cache: 'no-store' });
    copyLinks = r.ok ? await r.json() : {};
  } catch { copyLinks = {}; }
  return copyLinks;
}
async function loadShots() {
  if (shotManifest) return shotManifest;
  try {
    const r = await fetch('./shots/manifest.json?v=' + Date.now(), { cache: 'no-store' });
    shotManifest = r.ok ? new Set(await r.json()) : new Set();
  } catch { shotManifest = new Set(); }
  return shotManifest;
}

async function downloadDataset(filename, control) {
  if (!session) return;
  control.disabled = true;
  try {
    const data = unwrap(await client.from('datasets').select('csv_text').eq('filename', filename).single());
    const url = URL.createObjectURL(new Blob([data.csv_text], { type: 'text/csv;charset=utf-8' }));
    const a = link('', url);
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch {
    control.textContent = 'Download failed — try the Datasets page';
  } finally {
    control.disabled = false;
  }
}

// Replace {{open:x}}, {{dataset:file}} and {{shot:id|caption}} tokens with buttons / pictures.
function expandTokens(root, shots) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const targets = [];
  while (walker.nextNode()) if (/\{\{(open|dataset|shot|copy):/.test(walker.currentNode.textContent)) targets.push(walker.currentNode);
  for (const n of targets) {
    if (n.parentElement.closest('code, pre')) continue;
    const text = n.textContent;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of text.matchAll(/\{\{(open|dataset|shot|copy):([^}|]+)(?:\|([^}]*))?\}\}/g)) {
      frag.append(text.slice(last, m.index));
      last = m.index + m[0].length;
      const [, kind, rawId, caption] = m;
      const id = rawId.trim();
      if (kind === 'open' && LAUNCH[id]) {
        const a = link(LAUNCH[id][0] + ' ↗', LAUNCH[id][1], 'launch');
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        frag.append(a);
      } else if (kind === 'copy' && copyLinks && safeUrl(copyLinks[id])) {
        const a = link('Make my copy: ' + id.replace(/_/g, ' ') + ' ↗', safeUrl(copyLinks[id]), 'launch');
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        frag.append(a);
      } else if (kind === 'copy') {
        const b = button('Download ' + id + '.csv ↓', 'launch dataset-launch');
        b.addEventListener('click', () => downloadDataset(id + '.csv', b));
        frag.append(b);
      } else if (kind === 'dataset' && /^[a-z0-9_]+\.csv$/.test(id)) {
        const b = button('Download ' + id + ' ↓', 'launch dataset-launch');
        b.addEventListener('click', () => downloadDataset(id, b));
        frag.append(b);
      } else if (kind === 'shot' && /^[a-z0-9-]+$/.test(id) && shots?.has(id)) {
        const fig = node('figure', null, 'shot');
        const img = document.createElement('img');
        img.src = './shots/' + id + '.png';
        img.alt = caption || '';
        img.loading = 'lazy';
        const zoom = link('', './shots/' + id + '.png');
        zoom.target = '_blank';
        zoom.append(img);
        fig.append(zoom);
        if (caption) fig.append(node('figcaption', caption));
        frag.append(fig);
      }
    }
    frag.append(text.slice(last));
    n.replaceWith(frag);
  }
  // Click any short example text (inline code) to copy it — saves a beginner retyping prompts.
  for (const c of root.querySelectorAll('code')) {
    if (c.closest('pre') || c.dataset.copy) continue;
    c.dataset.copy = '1';
    c.tabIndex = 0;
    c.title = 'Click to copy';
    c.setAttribute('role', 'button');
    const copy = async () => {
      try { await navigator.clipboard.writeText(c.textContent); c.classList.add('copied'); setTimeout(() => c.classList.remove('copied'), 1400); } catch {}
    };
    c.addEventListener('click', copy);
    c.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); copy(); } });
  }
  // A paragraph that now holds only a picture: unwrap so the figure is not inside <p>.
  for (const p of root.querySelectorAll('p')) {
    if (!p.textContent.trim() && !p.querySelector('a, button, figure')) p.remove();
  }
  return root;
}

function sourcesPage(main, sources) {
  main.append(node('h1', 'Virginia & privacy sources'),
    node('p', 'Every legal or policy source the course cites. Each one was opened and read on the date shown. Laws change — open the link to read the current text, and confirm with your division before acting.', 'lead'));
  const list = node('div', null, 'source-list');
  for (const src of sources.values()) {
    const card = node('section', null, 'source-card');
    const url = safeUrl(src.url);
    const h = node('h2');
    if (url) { const a = link(src.title, url); a.target = '_blank'; a.rel = 'noopener noreferrer'; h.append(a); } else h.textContent = src.title;
    card.append(h, node('p', `${src.publisher} · checked ${src.verified_on}`, 'source-meta'));
    if (src.key_points?.length) {
      const ul = node('ul');
      for (const k of src.key_points) ul.append(node('li', k));
      card.append(ul);
    }
    list.append(card);
  }
  main.append(list);
}
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
let session = null;
let generation = 0;
let authBusy = false;
let chat = [];
let chatSending = false;
let chatAbort;

function node(tag, text, cls) {
  const element = document.createElement(tag);
  if (text !== undefined && text !== null) element.textContent = text;
  if (cls) element.className = cls;
  return element;
}

function link(text, href, cls) {
  const a = node('a', text, cls);
  a.href = href;
  return a;
}

function button(text, cls, type = 'button') {
  const b = node('button', text, cls);
  b.type = type;
  return b;
}

function status() {
  const p = node('p', '', 'status');
  p.setAttribute('role', 'status');
  return p;
}

function field(form, name, label, type, autocomplete, minimum) {
  const wrapper = node('div', null, 'field');
  const lab = node('label', label);
  lab.htmlFor = name;
  const input = node('input');
  Object.assign(input, { id: name, name, type, autocomplete, required: true });
  if (minimum) input.minLength = minimum;
  wrapper.append(lab, input);
  form.append(wrapper);
  return input;
}

function authShell() {
  app.replaceChildren(document.querySelector('#auth-layout').content.cloneNode(true));
  return app.querySelector('main');
}

function login(note) {
  document.title = 'Sign in | Nurse AI Course';
  const main = authShell();
  const form = node('form', null, 'form');
  const email = field(form, 'email', 'Email address', 'email', 'username');
  const password = field(form, 'password', 'Password', 'password', 'current-password');
  const submit = button('Sign in', 'primary', 'submit');
  const feedback = status();
  feedback.textContent = note || (!client ? 'Sign-in is not available yet.' : '');
  submit.disabled = !client;
  form.append(submit, feedback);
  main.append(node('h1', 'Sign in'), node('p', 'Use the email address and password you were given.', 'lead'), form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (authBusy || !client) return;
    authBusy = true;
    submit.disabled = true;
    feedback.textContent = 'Signing in…';
    try {
      const { data, error } = await client.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
      if (error || !data.session) throw error || new Error();
      session = data.session;
      password.value = '';
      history.replaceState(null, '', '#/dashboard');
      render(true);
    } catch (error) {
      feedback.textContent = error?.code === 'invalid_credentials'
        ? 'That email and password did not match. Check them and try again.'
        : 'Could not sign in. Check your connection and try again.';
    } finally {
      authBusy = false;
      submit.disabled = false;
    }
  });
}

function getRoute() {
  const [key, id, extra] = location.hash.replace(/^#\/?/, '').split('/');
  if (key === 'module' && slug.test(id || '') && !extra) return { key, id };
  return { key: Object.hasOwn(routes, key) ? key : 'dashboard', id: null };
}

const needsPassword = () => session?.user?.user_metadata?.must_change_password === true;

function passwordForm(forced) {
  const form = node('form', null, 'form password-form');
  const help = node('p', 'Use at least 10 characters.', 'muted');
  help.id = 'password-help';
  form.append(help);
  const password = field(form, 'new-password', 'New password', 'password', 'new-password', 10);
  const confirm = field(form, 'confirm-password', 'Confirm new password', 'password', 'new-password', 10);
  password.setAttribute('aria-describedby', help.id);
  const toggle = button('Show passwords', 'quiet');
  toggle.setAttribute('aria-controls', 'new-password confirm-password');
  toggle.addEventListener('click', () => {
    const show = password.type === 'password';
    password.type = confirm.type = show ? 'text' : 'password';
    toggle.textContent = show ? 'Hide passwords' : 'Show passwords';
  });
  const submit = button('Save password', 'primary', 'submit');
  const feedback = status();
  form.append(toggle, submit, feedback);
  let passwordSaved = false;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (authBusy || !session) return;
    if (!passwordSaved && password.value !== confirm.value) {
      feedback.textContent = 'The two passwords do not match.';
      confirm.focus();
      return;
    }
    authBusy = true;
    submit.disabled = true;
    feedback.textContent = 'Saving…';
    try {
      if (!passwordSaved) {
        const { data, error } = await client.auth.updateUser({ password: password.value });
        if (error) throw error;
        session = { ...session, user: data.user };
        form.reset();
        passwordSaved = forced;
      }
      if (forced) {
        // Do not clear the onboarding flag unless Auth has already accepted the new password.
        const { data, error } = await client.auth.updateUser({ data: { must_change_password: false } });
        if (error) throw error;
        session = { ...session, user: data.user };
        history.replaceState(null, '', '#/dashboard');
        render(true);
      } else {
        feedback.textContent = 'Password changed.';
      }
    } catch (error) {
      if (passwordSaved) {
        password.parentElement.hidden = confirm.parentElement.hidden = help.hidden = toggle.hidden = true;
        password.disabled = confirm.disabled = true;
        submit.textContent = 'Finish setup';
        feedback.textContent = 'Your new password was saved. Choose Finish setup to continue.';
      } else {
        feedback.textContent = error?.code === 'same_password' ? 'Choose a password different from your current one.'
          : error?.code === 'reauthentication_needed' ? 'Sign out and sign back in before changing your password.'
          : 'Could not save your password. Check your connection and try again.';
      }
    } finally {
      authBusy = false;
      submit.disabled = false;
    }
  });
  return form;
}

function signOutControl() {
  const wrapper = node('div', null, 'signout');
  const out = button('Sign out', 'quiet');
  const feedback = status();
  wrapper.append(out, feedback);
  out.addEventListener('click', async () => {
    if (authBusy) return;
    out.disabled = true;
    try {
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) throw error;
      // SIGNED_OUT normally clears the screen. Avoid replacing the login form twice.
      if (session) finishSignOut();
    } catch {
      feedback.textContent = 'Could not sign out. Try again.';
    } finally {
      out.disabled = false;
    }
  });
  return wrapper;
}

function clearPrivateState() {
  session = null;
  chat = [];
  chatAbort?.abort();
  chatSending = false;
}

function finishSignOut() {
  clearPrivateState();
  history.replaceState(null, '', location.pathname + location.search);
  render(true);
}

function shell(route) {
  const head = node('header', null, 'topbar');
  const inner = node('div', null, 'topbar-inner');
  const brand = link('', '#/dashboard', 'brand');
  const img = node('img');
  Object.assign(img, { src: './mark.svg', alt: '', width: 38, height: 38 });
  brand.append(img, 'Nurse AI Course');
  const nav = node('nav');
  nav.setAttribute('aria-label', 'Course');
  for (const [key, title] of Object.entries(routes)) {
    const item = link(title, '#/' + key);
    if (key === route.key || (key === 'dashboard' && route.key === 'module')) item.setAttribute('aria-current', 'page');
    nav.append(item);
  }
  inner.append(brand, nav);
  head.append(inner);
  const layout = node('div', null, 'workspace');
  const main = node('main');
  main.id = 'main';
  main.tabIndex = -1;
  layout.append(main, assistant(route.id));
  app.replaceChildren(head, layout);
  return main;
}

function unwrap(result) {
  if (result.error) throw result.error;
  return result.data;
}

function markdown(text) {
  if (!window.marked || !window.DOMPurify) throw new Error('Markdown libraries unavailable');
  const article = node('div', null, 'markdown');
  article.append(DOMPurify.sanitize(marked.parse(text, { gfm: true }), {
    RETURN_DOM_FRAGMENT: true,
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['img', 'picture', 'video', 'audio', 'iframe', 'form', 'button', 'style', 'svg'],
    FORBID_ATTR: ['style', 'src', 'srcset', 'target', 'name', 'id'],
    ALLOW_DATA_ATTR: false
  }));
  return article;
}

function stepIds(text) {
  const ids = [];
  let fence;
  for (const line of text.split('\n')) {
    const delimiter = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (delimiter) {
      if (!fence) fence = delimiter[1];
      else if (delimiter[1][0] === fence[0] && delimiter[1].length >= fence.length) fence = null;
    } else if (!fence) {
      const step = line.match(/^ {0,3}- \[ \] \{#([a-z0-9]+(?:-[a-z0-9]+)*)\}[ \t]+\S/);
      if (step) ids.push(step[1]);
    }
  }
  return [...new Set(ids)];
}

function meter(done, total, label) {
  const wrap = node('div', null, 'meter');
  const bar = node('progress');
  bar.max = total || 1;
  bar.value = done;
  bar.setAttribute('aria-label', label);
  const count = node('span', total ? `${done} of ${total} steps` : 'No checklist');
  wrap.append(bar, count);
  return wrap;
}

function badges(row) {
  const badgeList = node('ul', null, 'badges');
  badgeList.setAttribute('aria-label', 'Course walkaways');
  for (const id of row.walkaways) {
    if (walkaways[id]) badgeList.append(node('li', walkaways[id]));
  }
  return badgeList;
}

function dashboard(main, modules, progress) {
  main.append(node('h1', 'Your learning plan'), node('p', 'Work through the modules at your own pace. Your checklist progress is saved as you go.', 'lead'));
  if (!modules.length) {
    main.append(node('p', 'Modules will appear here when they are ready.', 'empty'));
    return;
  }
  const rows = modules.map(row => {
    const ids = new Set(stepIds(row.body_md));
    const history = progress.filter(p => p.module_id === row.id && ids.has(p.step_id));
    return { row, total: ids.size, done: history.filter(p => p.done).length, latest: history[0]?.updated_at || '' };
  });
  const incomplete = rows.filter(entry => !entry.total || entry.done < entry.total);
  const recent = [...incomplete].filter(entry => entry.latest).sort((a, b) => b.latest.localeCompare(a.latest))[0];
  const next = recent || incomplete[0];
  if (next) {
    const resume = node('section', null, 'resume');
    resume.append(node('h2', recent ? 'Continue where you left off' : 'Next up'),
      link(next.row.title, '#/module/' + next.row.id, 'resume-link'));
    main.append(resume);
  } else {
    main.append(node('p', 'You have checked off every step. Revisit any module below.', 'empty'));
  }
  const listTitle = node('h2', 'All modules', 'list-title');
  const list = node('ol', null, 'module-list');
  for (const [index, { row, total, done }] of rows.entries()) {
    const item = node('li', null, 'module-row');
    const number = node('span', String(index + 1).padStart(2, '0'), 'module-index');
    number.setAttribute('aria-hidden', 'true');
    const text = node('div');
    const title = node('h3');
    title.append(link(row.title, '#/module/' + row.id));
    text.append(title, node('p', row.summary), badges(row));
    const meta = node('div', null, 'module-meta');
    meta.append(node('span', `${row.minutes} min`), meter(done, total, `${row.title} progress`));
    item.append(number, text, meta);
    list.append(item);
  }
  main.append(listTitle, list);
}

function modulePage(main, row, progress) {
  main.append(link('Back to my learning', '#/dashboard', 'back'), node('h1', row.title),
    node('p', `${row.minutes} min`, 'module-duration'), badges(row));
  const body = expandTokens(linkCitations(markdown(row.body_md), sourceCache), shotManifest);
  const saved = new Map(progress.map(p => [p.step_id, p.done]));
  const knownSteps = new Set(stepIds(row.body_md));
  const active = new Map();
  const feedback = status();
  const bar = meter(0, knownSteps.size, 'Checklist progress');
  function updateMeter() {
    const count = [...active.keys()].filter(id => saved.get(id)).length;
    bar.querySelector('progress').value = count;
    bar.querySelector('span').textContent = `${count} of ${knownSteps.size} steps`;
  }
  for (const checkbox of body.querySelectorAll('input')) {
    const wrapper = checkbox.parentElement;
    const textNode = checkbox.nextSibling;
    const match = textNode?.nodeType === Node.TEXT_NODE && textNode.textContent.match(/^\s*\{#([a-z0-9]+(?:-[a-z0-9]+)*)\}[ \t]+/);
    if (checkbox.type !== 'checkbox' || !checkbox.disabled || !match || !wrapper.closest('li') || !knownSteps.has(match[1]) || active.has(match[1])) {
      checkbox.remove();
      continue;
    }
    const id = match[1];
    textNode.textContent = textNode.textContent.slice(match[0].length);
    const label = node('label', null, 'step-label');
    const input = node('input');
    input.type = 'checkbox';
    input.checked = saved.get(id) === true;
    const text = node('span');
    checkbox.remove();
    while (wrapper.firstChild) text.append(wrapper.firstChild);
    label.append(input, text);
    wrapper.append(label);
    wrapper.closest('li').classList.add('checklist-step');
    active.set(id, input);
    input.addEventListener('change', async () => {
      const uid = session?.user?.id;
      if (!uid || needsPassword()) return;
      const done = input.checked;
      input.disabled = true;
      feedback.textContent = 'Saving progress…';
      try {
        unwrap(await client.from('progress').upsert({ user_id: uid, module_id: row.id, step_id: id, done }, { onConflict: 'user_id,module_id,step_id' }));
        saved.set(id, done);
        feedback.textContent = 'Progress saved.';
        updateMeter();
      } catch {
        input.checked = saved.get(id) === true;
        feedback.textContent = 'Could not save progress. Try the checkbox again.';
      } finally {
        input.disabled = false;
      }
    });
  }
  if (active.size) {
    updateMeter();
    const progressBox = node('div', null, 'module-progress');
    progressBox.append(bar, feedback);
    main.append(progressBox);
  }
  main.append(body);
}

function datasets(main, rows) {
  main.append(node('h1', 'Practice datasets'), node('p', 'Download a CSV to use with a course exercise.', 'lead'));
  if (!rows.length) main.append(node('p', 'There are no practice datasets yet.', 'empty'));
  const list = node('ul', null, 'dataset-list');
  for (const row of rows) {
    const item = node('li');
    const title = node('span', row.filename);
    const download = button('Download CSV', 'secondary');
    download.setAttribute('aria-label', `Download ${row.filename}`);
    download.addEventListener('click', async () => {
      if (!session) return;
      const uid = session.user.id;
      download.disabled = true;
      const feedback = status();
      item.querySelector('.status')?.remove();
      item.append(feedback);
      try {
        const data = unwrap(await client.from('datasets').select('csv_text').eq('id', row.id).single());
        if (session?.user?.id !== uid) return;
        const url = URL.createObjectURL(new Blob([data.csv_text], { type: 'text/csv;charset=utf-8' }));
        const a = link('', url);
        a.download = row.filename;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        feedback.textContent = 'Download started.';
      } catch {
        feedback.textContent = 'Could not download this file. Try again.';
      } finally {
        download.disabled = false;
      }
    });
    item.append(title, download);
    list.append(item);
  }
  main.append(list);
}

function safeUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

function citationLink(citation) {
  if (typeof citation === 'string') return slug.test(citation) && /^\d{2}-/.test(citation)
    ? link(citation, '#/module/' + citation) : node('span', citation);
  const id = citation?.id || citation?.module_id || citation?.source_id;
  const label = citation?.title || citation?.label || id;
  if (typeof label !== 'string') return null;
  const url = safeUrl(citation.url);
  if (url) {
    const a = link(label, url);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }
  if (typeof id === 'string' && slug.test(id) && /^\d{2}-/.test(id)) return link(label, '#/module/' + id);
  return node('span', label);
}

function assistant(moduleId) {
  const aside = node('aside', null, 'assistant');
  aside.setAttribute('aria-label', 'Course assistant');
  const title = node('h2', 'Course assistant');
  const api = safeUrl(config.CHAT_API_URL);
  const enabled = api && (api.startsWith('https://') || (location.protocol === 'http:' && new URL(api).hostname === '127.0.0.1'));
  const help = node('p', enabled ? 'Ask about the course. Leave out student names and other identifying details.' : offline, 'assistant-help');
  aside.append(title, help);
  if (!enabled) return aside;
  const log = node('div', null, 'chat-log');
  log.setAttribute('role', 'log');
  log.setAttribute('aria-label', 'Conversation');
  const form = node('form', null, 'chat-form');
  const label = node('label', 'Your question');
  label.htmlFor = 'chat-question';
  const input = node('textarea');
  Object.assign(input, { id: label.htmlFor, rows: 3, maxLength: 3000, required: true });
  const send = button('Send question', 'primary', 'submit');
  send.disabled = chatSending;
  const feedback = status();
  function draw() {
    log.replaceChildren();
    for (const message of chat) {
      const card = node('div', null, `message ${message.role}`);
      let body;
      try { body = message.role === 'assistant' ? expandTokens(linkCitations(markdown(message.content), sourceCache), shotManifest) : node('p', message.content); }
      catch { body = node('p', message.content); }
      card.append(node('strong', message.role === 'user' ? 'You' : 'Assistant'), body);
      if (message.citations?.length) {
        const list = node('ul');
        for (const citation of message.citations) {
          const item = citationLink(citation);
          if (item) {
            const li = node('li');
            li.append(item);
            list.append(li);
          }
        }
        if (list.childElementCount) card.append(node('strong', 'Sources'), list);
      }
      log.append(card);
    }
    log.scrollTop = log.scrollHeight;
  }
  draw();
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
  });
  form.append(label, input, node('p', 'Press Enter to send · Shift+Enter for a new line', 'chat-hint'), send, feedback);
  aside.append(log, form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const content = input.value.trim();
    if (!content || !session || chatSending || needsPassword()) return;
    chatSending = true;
    send.disabled = true;
    feedback.textContent = 'Waiting for an answer…';
    const uid = session.user.id;
    const controller = new AbortController();
    chatAbort = controller;
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const messages = [{ role: 'user', content }];
      let remaining = 4000 - [...content].length;
      for (let i = chat.length - 2; i >= Math.max(0, chat.length - 10); i -= 2) {
        const previous = chat.slice(i, i + 2).map(({ role, content }) => ({ role, content }));
        const length = previous.reduce((total, item) => total + [...item.content].length, 0);
        if (length > remaining) break;
        messages.unshift(...previous);
        remaining -= length;
      }
      const response = await fetch(api, { method: 'POST', headers: {
        Authorization: `Bearer ${session.access_token}`, apikey: config.SUPABASE_ANON_KEY, 'Content-Type': 'application/json'
      }, body: JSON.stringify({ messages, module_id: moduleId }), signal: controller.signal, redirect: 'error' });
      const notices = {
        401: 'Please sign out and sign in again to use the assistant.',
        429: 'You’ve reached the assistant’s hourly limit. Try again later.',
        503: 'The assistant is not set up yet.'
      };
      if (notices[response.status]) {
        feedback.textContent = notices[response.status];
        return;
      }
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (typeof data.answer !== 'string' || !data.answer.trim()) throw new Error();
      if (session?.user?.id !== uid) return;
      chat.push({ role: 'user', content }, { role: 'assistant', content: data.answer, citations: Array.isArray(data.citations) ? data.citations : [] });
      chat = chat.slice(-20);
      input.value = '';
      feedback.textContent = '';
      draw();
    } catch {
      feedback.textContent = offline + '. Try again in a moment.';
    } finally {
      clearTimeout(timer);
      if (chatAbort === controller) {
        chatSending = false;
        const visibleSend = app.querySelector('.chat-form button');
        if (visibleSend) visibleSend.disabled = false;
        if (!aside.isConnected && session?.user?.id === uid) {
          const visibleAside = app.querySelector('.assistant');
          if (visibleAside) visibleAside.replaceWith(assistant(getRoute().id));
        }
      }
    }
  });
  return aside;
}

async function render(focus = false) {
  const stamp = ++generation;
  if (!session) {
    login();
    if (focus) app.querySelector('main')?.focus();
    return;
  }
  if (needsPassword()) {
    document.title = 'Choose your own password | Nurse AI Course';
    const main = authShell();
    main.append(node('h1', 'Choose your own password'), node('p', 'Make this account yours. Replace the temporary password before opening the course.', 'lead'), passwordForm(true), signOutControl());
    if (focus) main.focus();
    return;
  }
  const route = getRoute();
  document.title = `${routes[route.key] || 'Module'} | Nurse AI Course`;
  const main = shell(route);
  if (focus) main.focus();
  if (route.key === 'settings') {
    const area = node('section', null, 'settings');
    area.append(node('h2', 'Change password'), passwordForm(false));
    const look = node('section', null, 'settings');
    const choice = node('fieldset', null, 'theme-choice');
    choice.style.border = '0'; choice.style.padding = '0'; choice.style.margin = '0';
    const legend = node('legend', 'Appearance');
    legend.className = 'visually-hidden';
    choice.append(legend);
    const current = window.getCourseTheme ? window.getCourseTheme() : 'system';
    for (const [value, text] of [['system', 'Match my device'], ['light', 'Light'], ['dark', 'Dark']]) {
      const lab = node('label');
      const radio = node('input');
      Object.assign(radio, { type: 'radio', name: 'theme', value, checked: current === value });
      radio.addEventListener('change', () => window.setCourseTheme && window.setCourseTheme(value));
      lab.append(radio, document.createTextNode(text));
      choice.append(lab);
    }
    look.append(node('h2', 'Appearance'), node('p', 'Dark mode is easier on the eyes at night. Your choice is saved on this device.', 'muted'), choice);
    main.append(node('h1', 'Settings'), look, area, signOutControl());
    return;
  }
  const loading = status();
  loading.textContent = 'Loading…';
  main.append(loading);
  const progressQuery = () => client.from('progress').select('module_id,step_id,done,updated_at').order('updated_at', { ascending: false });
  try {
    let data;
    if (route.key === 'dashboard') data = await Promise.all([client.from('modules').select('id,ord,title,minutes,summary,walkaways,body_md').order('ord'), progressQuery()]);
    else if (route.key === 'module') { await Promise.all([loadSources(), loadShots(), loadCopies()]); data = await Promise.all([client.from('modules').select('*').eq('id', route.id).maybeSingle(), progressQuery().eq('module_id', route.id)]); }
    else if (route.key === 'datasets') data = [await client.from('datasets').select('id,filename').order('filename')];
    else if (route.key === 'sources') data = [{ data: await loadSources() }];
    else data = [await client.from('course_pages').select('body_md').eq('id', 'glossary').maybeSingle()];
    if (stamp !== generation) return;
    const [first, second] = data.map(unwrap);
    loading.remove();
    if (route.key === 'dashboard') dashboard(main, first, second);
    else if (route.key === 'module' && first) modulePage(main, first, second);
    else if (route.key === 'module') main.append(node('h1', 'Module not found'), link('Back to my learning', '#/dashboard'));
    else if (route.key === 'datasets') datasets(main, first);
    else if (route.key === 'sources') sourcesPage(main, first);
    else {
      main.append(node('h1', 'Glossary'));
      main.append(first ? markdown(first.body_md) : node('p', 'The glossary will appear here when it is ready.', 'empty'));
    }
  } catch {
    if (stamp !== generation) return;
    main.replaceChildren(node('h1', 'Could not open this page'), node('p', 'Check your connection and try again.', 'lead'));
    const retry = button('Try again', 'secondary');
    retry.addEventListener('click', () => render(true));
    main.append(retry);
  }
}

addEventListener('hashchange', () => { if (session && !needsPassword()) render(true); });
document.querySelector('.skip').addEventListener('click', event => {
  event.preventDefault();
  app.querySelector('#main')?.focus();
});

async function start() {
  if (!client) { login(); return; }
  client.auth.onAuthStateChange((event, fresh) => {
    if (event === 'SIGNED_OUT' && session) {
      finishSignOut();
    } else if (event === 'TOKEN_REFRESHED' && session && fresh) {
      const wasForced = needsPassword();
      session = fresh;
      if (wasForced !== needsPassword() && !authBusy) render(true);
    }
  });
  try {
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    if (data.session) {
      // Refresh server-side metadata before deciding if course data can be loaded.
      const { data: account, error: accountError } = await client.auth.getUser();
      if (accountError || !account.user) throw accountError || new Error();
      session = { ...data.session, user: account.user };
    }
    render();
  } catch { login('Could not restore your session. Sign in again.'); }
}

start();
