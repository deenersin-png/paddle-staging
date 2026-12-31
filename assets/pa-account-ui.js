// ==========================================================================
// Paddle App — account button and modal. This is the ONLY file a page
// references.
//
// Two rules govern this module:
//
// 1. NO Firebase imports at the top level. Traffic comes from QR flyers taped
//    up at depots — most visitors are signed out, first-time, on cellular.
//    They should download zero bytes of the SDK. Firebase is dynamically
//    import()ed on first click, or immediately for someone who was already
//    signed in last visit.
//
// 2. NO inline onclick anywhere. Module scripts are module-scoped, so nothing
//    declared here is reachable from an HTML attribute. Every handler is
//    attached with addEventListener, and the button markup is rendered by
//    this module rather than living in the page, so there is no window that
//    exists before its handler does.
// ==========================================================================

const SIGNED_IN_FLAG = 'pa_signed_in';

const DRIVER_TYPES = [
  { id: 'regular', label: 'REGULAR'  },
  { id: 'relief',  label: 'HOLDDOWN' },
  { id: 'slate',   label: 'SLATE'    }
];

// Where an account finishes being set up. Creating one asks for an email and
// a password only; the depot, driver type, vacation and runs are asked there,
// on a page that already has the schedule modules loaded.
const SETUP_PAGE = 'home.html';
const onSetupPage = () => /(^|\/)home\.html$/.test(location.pathname);

// Depot slugs carry the season ("callowhillb-summer2026") because they double
// as directory paths under data/. A profile must store the season-independent
// key, or a driver's home depot silently breaks the moment the next pick
// ships.
const SEASON_SUFFIX = /-(summer|fall|spring|winter)-?\d{4}$/i;
const depotKeyOf = slug => String(slug || '').replace(SEASON_SUFFIX, '');

let auth = null, store = null, strip = null;   // lazily imported modules
let lastUid = null;                             // who to forget on sign-out
let booting = null;                 // in-flight boot promise
let user = null, profile = null;
let slot = null, overlay = null;
let mode = 'signin';                // signin | signup

// ---- boot -----------------------------------------------------------------

// Resolves to a status rather than throwing. The caller opens the modal, so
// boot() must not — otherwise the caller's own openModal() re-renders the body
// and wipes whatever message boot() just put there.
async function boot() {
  if (booting) return booting;
  booting = (async () => {
    const fbMod = await import('./pa-firebase.js');
    if (!fbMod.isConfigured) {
      booting = null;                       // let a later attempt retry
      return { ok: false, reason: 'unconfigured' };
    }
    auth  = await import('./pa-auth.js');
    store = await import('./pa-store.js');
    window.addEventListener('pa:auth', onAuthChange);
    await auth.startAuth();
    return { ok: true };
  })();
  return booting;
}

const UNCONFIGURED_MSG =
  'Accounts are not switched on yet. Paste your Firebase project config into '
  + 'assets/pa-firebase.js to enable sign-in. Every tool on this site works '
  + 'without an account.';

async function onAuthChange(e) {
  user = e.detail.user;
  if (user) {
    // The account is known the moment auth reports it; show it now rather
    // than after the network calls below, which can take a while on a phone.
    lastUid = user.uid;
    profile = store.savedProfile(user.uid) || profile;
    renderButton();
    try {
      await store.attach(user.uid);
      // A new account has no profile, and none is invented here: the setup
      // wizard writes the first one, and a profile with a depot and a driver
      // type is exactly what says setup is finished. A default written here
      // would claim an account was set up when it was not.
      profile = await store.loadProfile();
      // The server answered, so its word can send them to setup.
      requireSetup(profile);
      altNotice(user.uid, profile);
    } catch (err) {
      // Offline or refused: keep the copy saved on this device.
      console.warn('[pa] profile load failed', err.code || err.message);
    }
    // The paddle viewer gets a one-line "next run" strip under its header.
    // Only pages with the depot picker qualify, and only once signed in, so
    // the tools stay exactly as light as they are for everyone else.
    if (document.getElementById('district-select')) {
      import('./pa-strip.js').then(m => { strip = m; return m.mount(user.uid, profile); }).catch(() => {});
    }
  } else {
    if (store && lastUid) store.forgetProfile(lastUid);
    lastUid = null;
    profile = null;
    if (strip) { try { strip.unmount(); } catch (_) {} }
    if (store) store.detach();
  }
  renderButton();
  // Not over the alert editor: what is being typed there would be lost.
  if (overlay && !overlay.hidden && !(user && overlay.querySelector('.al-edit'))) renderModal();
}

// ---- header button --------------------------------------------------------

function initials(p, u) {
  const name = (p?.displayName || u?.displayName || '').trim();
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean);
    return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || name[0].toUpperCase();
  }
  const email = u?.email || '';
  return (email[0] || '?').toUpperCase();
}

// The profile icon goes straight to My Run. On My Run itself it just brings
// back the Today tab.
function goMyRun() {
  const today = onSetupPage() && document.querySelector('.tab[data-view="today"]');
  if (today) { today.click(); window.scrollTo(0, 0); return; }
  location.href = 'home.html';
}

// Opens the Account window, or the sign-in / create-account window when
// signed out. Used by the SIGN IN button and the menu's Account item.
async function openAccount(btn) {
  if (!user) {
    if (btn) btn.classList.add('pa-loading');
    let res = { ok: false, reason: 'error' };
    try { res = await boot(); } catch (err) { console.warn('[pa] boot failed', err); }
    if (btn) btn.classList.remove('pa-loading');
    openModal();
    if (!res.ok) {
      showMsg(res.reason === 'unconfigured'
        ? UNCONFIGURED_MSG
        : 'Could not reach the sign-in service. Check your connection.', 'err');
      disableForm();
    }
    return;
  }
  // Setup just finished on this page: its profile is newer than ours.
  if (incomplete(profile)) profile = store.savedProfile(user.uid) || profile;
  openModal();
}

// The menu (pa-menu.js) labels its bottom item "Account" or "Sign in" from this.
function tellMenu() {
  document.documentElement.dataset.paAcct = user ? 'in' : 'out';
  window.dispatchEvent(new CustomEvent('pa:acct', { detail: { signedIn: !!user } }));
}

function renderButton() {
  tellMenu();
  if (!slot) return;
  slot.textContent = '';
  slot.classList.add('pa-root');

  if (user) {
    const b = el('button', 'pa-avatar');
    b.type = 'button';
    b.setAttribute('aria-label', 'My run');
    const c = el('span', 'pa-avatar-circle');
    c.textContent = initials(profile, user);
    b.appendChild(c);
    if (profile?.badgeNumber) {
      const n = el('span', 'pa-avatar-badge');
      n.textContent = profile.badgeNumber;
      b.appendChild(n);
    }
    b.addEventListener('click', goMyRun);
    slot.appendChild(b);
    return;
  }

  const b = el('button', 'pa-btn');
  b.type = 'button';
  b.textContent = 'SIGN IN';
  b.addEventListener('click', () => openAccount(b));
  slot.appendChild(b);
}

// ---- modal ----------------------------------------------------------------

function ensureOverlay() {
  if (overlay) return overlay;
  overlay = el('div', 'pa-overlay pa-root');
  overlay.hidden = true;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.addEventListener('click', e => { if (e.target === overlay) closeModal(); });
  document.body.appendChild(overlay);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && overlay && !overlay.hidden) closeModal();
  });
  return overlay;
}

function openModal() { ensureOverlay().hidden = false; renderModal(); }
function closeModal() { if (overlay) overlay.hidden = true; }

function renderModal() {
  const o = ensureOverlay();
  o.textContent = '';
  const card = el('div', 'pa-card');
  const head = el('div', 'pa-card-head');
  const title = el('div', 'pa-card-title');
  title.textContent = user ? 'Account' : 'Paddle App Account';
  const x = el('button', 'pa-close');
  x.type = 'button';
  x.textContent = '×';
  x.setAttribute('aria-label', 'Close');
  x.addEventListener('click', closeModal);
  head.append(title, x);

  const body = el('div', 'pa-card-body');
  body.appendChild(msgNode());
  (user ? buildSignedIn : buildSignedOut)(body);

  card.append(head, body);
  o.appendChild(card);
}

let msgEl = null;
function msgNode() {
  msgEl = el('div', 'pa-msg');
  msgEl.hidden = true;
  return msgEl;
}
function showMsg(text, kind) {
  if (!msgEl) return;
  msgEl.className = 'pa-msg ' + (kind === 'ok' ? 'pa-ok' : 'pa-err');
  msgEl.textContent = text;
  msgEl.hidden = false;
}
function clearMsg() { if (msgEl) msgEl.hidden = true; }

/** Grey out the sign-in controls when there is no backend to talk to. */
function disableForm() {
  if (!overlay) return;
  overlay.querySelectorAll('.pa-input, .pa-select, .pa-submit, .pa-google, .pa-seg-btn, .pa-link')
    .forEach(n => { n.disabled = true; });
}

// ---- signed-out ------------------------------------------------------------

function buildSignedOut(body) {
  if (justDeleted) {
    justDeleted = false;
    showMsg('Your account was deleted. Everything still works on this phone without one.', 'ok');
  }
  const tabs = el('div', 'pa-tabs');
  [['signin', 'SIGN IN'], ['signup', 'CREATE ACCOUNT']].forEach(([id, label]) => {
    const t = el('button', 'pa-tab' + (mode === id ? ' pa-on' : ''));
    t.type = 'button';
    t.textContent = label;
    t.addEventListener('click', () => { mode = id; clearMsg(); renderModal(); });
    tabs.appendChild(t);
  });
  body.appendChild(tabs);

  const form = el('form');
  form.noValidate = true;

  const email = field(form, 'Email', 'email', { type: 'email', autocomplete: 'email' });
  const pass  = field(form, 'Password', 'password', {
    type: 'password',
    autocomplete: mode === 'signup' ? 'new-password' : 'current-password'
  });

  const submit = el('button', 'pa-submit');
  submit.type = 'submit';
  submit.textContent = mode === 'signup' ? 'Create account' : 'Sign in';
  form.appendChild(submit);

  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    clearMsg();
    busy(form, true, submit, mode === 'signup' ? 'Create account' : 'Sign in');
    try {
      if (mode === 'signup') {
        await auth.signUp({ email: email.value.trim(), password: pass.value });
      } else {
        await auth.signIn({ email: email.value.trim(), password: pass.value });
      }
      closeModal();
    } catch (err) {
      showMsg(auth.errText(err), 'err');
    } finally {
      busy(form, false, submit, mode === 'signup' ? 'Create account' : 'Sign in');
    }
  });

  body.appendChild(form);

  if (mode === 'signup') {
    body.appendChild(el('div', 'pa-hint')).textContent =
      'That is all we need. A few quick questions next set up your depot, your runs and your vacation.';
  }

  // Google sits BELOW the email form, not above it and not behind a tab.
  // QR codes routinely open in in-app browsers (iOS Camera, Instagram,
  // Facebook) where popups are blocked and Google OAuth often refuses to run
  // at all. When that happens the user needs the email form already visible.
  const div = el('div', 'pa-divider');
  div.textContent = 'OR';
  body.appendChild(div);

  const list = el('div', 'pa-providers');
  auth.SIGN_IN_PROVIDERS.forEach(id => {
    const P = auth.PROVIDERS[id];
    if (!P) return;
    const g = el('button', 'pa-google');
    g.type = 'button';
    g.innerHTML = providerMark(id);
    g.appendChild(document.createTextNode('Continue with ' + P.label));
    g.addEventListener('click', async () => {
      clearMsg();
      g.disabled = true;
      try {
        await auth.signInWithProvider(id);
        closeModal();
      } catch (err) {
        showMsg(auth.errText(err), 'err');
      } finally {
        g.disabled = false;
      }
    });
    list.appendChild(g);
  });
  body.appendChild(list);

  if (mode === 'signin') {
    const row = el('div', 'pa-linkrow');
    const link = el('button', 'pa-link');
    link.type = 'button';
    link.textContent = 'Forgot password?';
    link.addEventListener('click', async () => {
      const addr = email.value.trim();
      if (!addr) { showMsg('Enter your email address first.', 'err'); return; }
      try {
        await auth.resetPassword(addr);
        showMsg('Password reset email sent to ' + addr + '.', 'ok');
      } catch (err) { showMsg(auth.errText(err), 'err'); }
    });
    row.appendChild(link);
    body.appendChild(row);
  }
}

/** An account still missing its depot or driver type has not been set up. */
const incomplete = p => !p || !p.depotKey || !p.driverType;

/**
 * A signed-in account must be set up and hold at least one run before any
 * page is used with it: until then, every page sends it to setup. Signed out,
 * nothing here runs and every tool stays open to everyone.
 *
 * `p` is the profile as the SERVER just gave it. Only the server's word sends
 * someone away from the page they are on: offline, they stay where they are.
 */
async function requireSetup(p) {
  if (onSetupPage()) return;                 // home.html shows setup by itself
  if (incomplete(p)) { location.href = SETUP_PAGE; return; }
  try {
    if (!(await store.hasRunsOnServer()) && user) location.href = SETUP_PAGE;
  } catch (_) { /* unreachable: leave them where they are */ }
}

// ---- one-time notice: alternate days fixed (deen, Dec 29 2026) -------------
// Every account holder sees it once on this device, on whichever page they
// open first. New accounts never had the error, so they are marked as told.
// Nothing shows after Feb 15 2027, the season's last alternate day.

const ALT_NOTICE = 'pa_alt_fixed_v1_';
const ALT_NOTICE_UNTIL = new Date(2027, 1, 16);

async function altNotice(uid, p) {
  const key = ALT_NOTICE + uid;
  const told = () => { try { localStorage.setItem(key, '1'); } catch (_) {} };
  try { if (localStorage.getItem(key)) return; } catch (_) { return; }   // can't remember it: don't nag
  if (new Date() >= ALT_NOTICE_UNTIL || document.getElementById('alt-fixed')) return;
  if (incomplete(p)) { told(); return; }
  try { if (!(await store.hasRunsOnServer())) { told(); return; } } catch (_) { return; }
  if (!user || user.uid !== uid || document.getElementById('alt-fixed')) return;

  const ov = el('div', 'pa-overlay pa-root');
  ov.id = 'alt-fixed';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', 'Alternate days are fixed');
  const card = el('div', 'pa-card');
  const head = el('div', 'pa-card-head');
  const title = el('div', 'pa-card-title');
  title.textContent = 'Alternate days are fixed';
  head.appendChild(title);
  const body = el('div', 'pa-card-body');
  [
    'On alternate days, My Run was using your regular weekday run. That was wrong, and it is fixed now.',
    'The countdown, alerts, hours and pay now follow your alternate run on those days.',
    'Is your run number different on an alternate day? Open Schedule, tap that day and enter your alternate run.',
    'Please check your run and times against SEPTA’s paddle.'
  ].forEach(t => {
    const line = el('p');
    line.textContent = t;
    line.style.cssText = 'margin:0 0 12px;font-size:14px;line-height:1.5;color:var(--pa-bright)';
    body.appendChild(line);
  });
  const close = () => { told(); ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  const ok = el('button', 'pa-submit');
  ok.type = 'button';
  ok.textContent = 'OK';
  ok.addEventListener('click', close);
  const edit = el('button', 'pa-ghost');
  edit.type = 'button';
  edit.textContent = 'Edit my days';
  edit.style.marginTop = '10px';
  edit.addEventListener('click', () => {
    close();
    const tab = onSetupPage() && document.querySelector('.tab[data-view="schedule"]');
    if (tab) { tab.click(); window.scrollTo(0, 0); } else location.href = 'home.html?view=schedule';
  });
  body.append(ok, edit);
  card.append(head, body);
  ov.appendChild(card);
  document.body.appendChild(ov);
  document.addEventListener('keydown', onKey);
  ok.focus();
}

// ---- signed-in -------------------------------------------------------------

function buildSignedIn(body) {
  const who = el('div', 'pa-who');
  const n = el('div', 'pa-who-name');
  n.textContent = profile?.displayName || user.displayName || 'Operator';
  const e2 = el('div', 'pa-who-email');
  e2.textContent = user.email || '';
  who.append(n, e2);
  body.appendChild(who);

  const grid = el('div', 'pa-grid');
  const dt = DRIVER_TYPES.find(d => d.id === profile?.driverType);
  [
    ['Account #', profile?.badgeNumber || '—'],
    ['Depot',     profile?.depotLabel || profile?.depotKey || '—'],
    ['Type',      dt ? dt.label : '—'],
    ['Picking',   profile?.defaultSeasonId || currentSeason() || '—']
  ].forEach(([k, v]) => {
    const cell = el('div', 'pa-cell');
    const kk = el('div', 'pa-cell-k'); kk.textContent = k;
    const vv = el('div', 'pa-cell-v'); vv.textContent = v;
    cell.append(kk, vv);
    grid.appendChild(cell);
  });
  body.appendChild(grid);

  // Phone alerts, right under the account details (deen, Dec 28): listed to
  // read on every page, changed with the button under them.
  if (!incomplete(profile)) {
    const al = el('div', 'pf-acct');
    al.hidden = true;
    const b = el('button', 'pa-ghost');
    b.type = 'button';
    b.textContent = 'Edit phone alerts';
    b.style.marginBottom = '20px';
    b.addEventListener('click', () => editAlerts(body));
    body.append(al, b);
    showAlerts(al, b, user.uid);

    // Vacation, the same way (deen, Dec 28).
    const vl = el('div', 'pf-acct');
    vl.hidden = true;
    const v = el('button', 'pa-ghost');
    v.type = 'button';
    v.textContent = 'Edit vacation';
    v.style.marginBottom = '20px';
    v.addEventListener('click', () => editVacation(body));
    body.append(vl, v);
    showVacation(vl, v);
  }

  const stack = el('div', 'pa-stack');

  // An account that never finished setup gets one thing to do, said plainly.
  if (incomplete(profile)) {
    const go = el('a', 'pa-submit');
    go.href = SETUP_PAGE;
    go.textContent = 'Finish setting up';
    go.style.textAlign = 'center';
    go.style.textDecoration = 'none';
    stack.appendChild(go);
    stack.appendChild(el('div', 'pa-hint')).textContent =
      'Your depot, your runs and your vacation — a couple of minutes, and the app can start counting down.';
  }

  // My run and Weekly hours are not repeated here: the profile icon at the
  // top right opens My Run.
  // Preferences live on My Run's PREFERENCES tab; the Paddles page uses them.
  // The saved ones are listed here, to read.
  if (!incomplete(profile)) {
    const list = el('div', 'pf-acct');
    list.hidden = true;
    body.appendChild(list);
    showPreferences(list, user.uid);
    const likes = el('button', 'pa-ghost');
    likes.type = 'button';
    likes.textContent = 'Open preferences';
    likes.addEventListener('click', () => {
      const tab = onSetupPage() && document.querySelector('.tab[data-view="prefs"]');
      if (tab) { closeModal(); tab.click(); window.scrollTo(0, 0); } else location.href = 'home.html?view=prefs';
    });
    stack.appendChild(likes);
  }

  const edit = el('button', 'pa-ghost');
  edit.type = 'button';
  edit.textContent = 'Edit profile';
  edit.addEventListener('click', () => buildEditProfile(body));
  stack.appendChild(edit);

  const out = el('button', 'pa-ghost pa-danger');
  out.type = 'button';
  out.textContent = 'Sign out';
  out.addEventListener('click', async () => {
    if (out.dataset.confirm !== '1') {
      out.dataset.confirm = '1';
      out.textContent = 'Tap again to sign out';
      return;
    }
    try { await auth.signOut(); closeModal(); }
    catch (err) { showMsg(auth.errText(err), 'err'); }
  });
  stack.appendChild(out);

  body.appendChild(stack);

  // Delete is kept apart from the everyday buttons: a small text link at the
  // bottom, under a divider, so it can't be hit by mistake.
  const foot = el('div', 'pa-acct-foot');
  const del = el('button', 'pa-delete-link');
  del.type = 'button';
  del.textContent = 'Delete my account';
  del.addEventListener('click', () => buildDeleteAccount(body));
  foot.appendChild(del);
  body.appendChild(foot);
}

// The look of the lists in this window (assets/pa-prefs.css).
function listCss() {
  if (document.querySelector('link[href*="pa-prefs.css"]')) return;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('./pa-prefs.css?v=4', import.meta.url).href;
  document.head.appendChild(css);
}

// The phone alerts as saved (assets/pa-notify.js), one line each.
async function showAlerts(box, btn, uid) {
  try {
    listCss();
    const N = await import('./pa-notify.js'), P = await import('./pa-push.js');
    const lead = (on, min, what) => !on ? 'Off' : min ? min + ' min before ' + what : 'At ' + what + ' time';
    const draw = () => {
      const s = N.getSettings();
      const rows = [['Phone alerts', !s.pushEnabled ? 'Off' : P.registeredHere(uid) ? 'On' : 'On, but not on this phone']];
      if (s.pushEnabled) {
        rows.push(['Report alert', lead(s.report1On, s.report1Lead, 'report')],
          ['Second report', lead(s.report2On, s.report2Lead, 'report')],
          ['Departures', lead(s.depOn, s.depLead, 'departure')]);
      }
      box.textContent = '';
      const k = el('div', 'pa-cell-k'); k.textContent = 'My phone alerts';
      const list = el('div', 'pf-list'), dl = el('dl');
      rows.forEach(([t, v]) => {
        const dt = el('dt'), dd = el('dd');
        dt.textContent = t; dd.textContent = v;
        dl.append(dt, dd);
      });
      list.appendChild(dl);
      box.append(k, list);
      box.hidden = false;
      btn.textContent = s.pushEnabled ? 'Edit phone alerts' : 'Turn on phone alerts';
    };
    draw();
    // My Run keeps the settings loaded; other pages fetch the account's copy.
    const stop = N.onChange(() => { if (box.isConnected) draw(); else stop(); });
    if (!onSetupPage()) await N.attach(uid);
  } catch (err) { console.warn('[pa] alerts list', err.message); }
}

// The editor is My Run's (home.html), the page that knows the schedule the
// alerts are planned from. Any other page goes there, and it opens by itself.
function editAlerts(body) {
  if (!onSetupPage()) { location.href = 'home.html?view=alerts'; return; }
  if (!window.PaAlertsEdit) { showMsg('Your schedule is still loading. Try again in a moment.', 'err'); return; }
  body.textContent = '';
  const box = el('div', 'al-edit');
  body.appendChild(box);
  window.PaAlertsEdit(box, saved => {
    renderModal();
    if (saved) showMsg('Phone alerts saved.', 'ok');
  });
  if (overlay) overlay.querySelector('.pa-card').scrollTop = 0;
}

// The vacation weeks on the account that are not over yet, one line each.
async function showVacation(box, btn) {
  try {
    listCss();
    const day = (iso, n) => {
      const d = new Date(iso + 'T12:00:00');
      d.setDate(d.getDate() + n);
      return d;
    };
    const text = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const draw = weeks => {
      const now = new Date();
      const left = weeks.filter(ws => day(ws, 7) > now);
      box.textContent = '';
      const k = el('div', 'pa-cell-k'); k.textContent = 'My vacation';
      const list = el('div', 'pf-list'), dl = el('dl');
      (left.length ? left.map(ws => [String(day(ws, 6).getFullYear()), text(day(ws, 0)) + ' – ' + text(day(ws, 6))])
        : [['Weeks', 'None added']]).forEach(([t, v]) => {
        const dt = el('dt'), dd = el('dd');
        dt.textContent = t; dd.textContent = v;
        dl.append(dt, dd);
      });
      list.appendChild(dl);
      box.append(k, list);
      box.hidden = false;
      btn.textContent = left.length ? 'Edit vacation' : 'Add vacation';
    };
    if (onSetupPage()) {                     // My Run keeps the schedule loaded
      const A = await import('./pa-assignments.js');
      draw(A.vacationWeeks());
      const stop = A.onChange(() => { if (box.isConnected) draw(A.vacationWeeks()); else stop(); });
    } else draw(await store.loadVacationWeeks());
  } catch (err) { console.warn('[pa] vacation list', err.message); }
}

// The editor is My Run's (assets/pa-sched-edit.js); any other page goes there.
function editVacation(body) {
  if (!onSetupPage()) { location.href = 'home.html?view=vacation'; return; }
  if (!window.PaVacationEdit) { showMsg('Your schedule is still loading. Try again in a moment.', 'err'); return; }
  body.textContent = '';
  const box = el('div');
  body.appendChild(box);
  window.PaVacationEdit(box, saved => {
    renderModal();
    if (saved) showMsg('Vacation saved.', 'ok');
  });
  if (overlay) overlay.querySelector('.pa-card').scrollTop = 0;
}

// The operator's own preferences, as saved (assets/pa-prefs.js). The files it
// needs are only fetched when the page does not have them.
async function showPreferences(box, uid) {
  try {
    if (!window.PaTags) await import('./pa-tags.js');
    if (!window.PaRunSearch) await import('./pa-run-search.js?v=2');
    if (!window.PaPrefs) await import('./pa-prefs.js?v=5');
    listCss();
    const P = window.PaPrefs;
    const draw = p => {
      box.hidden = !P.isSet(p);
      box.innerHTML = box.hidden ? '' : '<div class="pa-cell-k">My preferences</div>' + P.listHtml(p);
    };
    draw(P.local(uid));
    draw(await P.load(uid));
  } catch (err) { console.warn('[pa] preferences list', err.message); }
}

// Set after a delete so the signed-out screen can say it worked.
let justDeleted = false;

function buildDeleteAccount(body) {
  body.textContent = '';
  body.appendChild(msgNode());

  const warn = el('div', 'pa-delete-warn');
  const h = el('div', 'pa-delete-title');
  h.textContent = 'Delete your account?';
  const p = el('div', 'pa-hint');
  p.textContent = 'This removes your login, your runs, weekly hours, vacation, phone alerts '
    + 'and anything you posted on the swap board. It cannot be undone. '
    + 'Every tool keeps working on this phone without an account.';
  warn.append(h, p);
  body.appendChild(warn);

  const form = el('form');
  form.noValidate = true;
  const needsPw = auth.usesPassword();
  const pw = needsPw
    ? field(form, 'Enter your password to confirm', 'password',
            { type: 'password', autocomplete: 'current-password' })
    : null;
  if (!needsPw) {
    form.appendChild(el('div', 'pa-hint')).textContent =
      'A ' + auth.mainProviderLabel() + ' window will open so you can confirm it is you.';
  }

  const go = el('button', 'pa-submit pa-submit-danger');
  go.type = 'submit';
  go.textContent = 'Delete my account';
  form.appendChild(go);

  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    clearMsg();
    if (needsPw && !pw.value) { showMsg('Enter your password.', 'err'); return; }
    busy(form, true, go, 'Delete my account');
    const uid = user.uid;
    const step = t => { go.textContent = t; };
    try {
      step('Checking it is you…');
      await auth.reauthenticate(pw ? pw.value : '');
      // Stop syncing first, so nothing writes the settings back while they go.
      if (strip) { try { strip.unmount(); } catch (_) {} }
      store.detach();
      const wipe = await import('./pa-delete-account.js');
      await wipe.wipeAccountData(uid, step);
      step('Removing your login…');
      await wipe.dropPush();
      // Set before the call: Firebase may report the sign-out before it returns.
      justDeleted = true;
      await auth.deleteLogin();
      wipe.forgetOnDevice(uid);
      // onAuthChange re-renders the (now signed-out) modal with the message.
    } catch (err) {
      justDeleted = false;
      busy(form, false, go, 'Delete my account');
      // The login is still there if we got here, so they can just try again.
      if (user) store.attach(user.uid).catch(() => {});
      showMsg(err.code && err.code.startsWith('auth/')
        ? auth.errText(err)
        : 'Could not delete everything (' + (err.code || err.message || 'error')
          + '). Your account is still here — check your connection and try again.', 'err');
    }
  });
  body.appendChild(form);

  const back = el('div', 'pa-linkrow');
  const link = el('button', 'pa-link');
  link.type = 'button';
  link.textContent = 'Cancel';
  link.addEventListener('click', renderModal);
  back.appendChild(link);
  body.appendChild(back);
}

function buildEditProfile(body) {
  body.textContent = '';
  body.appendChild(msgNode());

  const form = el('form');
  form.noValidate = true;
  const name  = field(form, 'Display name', 'name', { type: 'text', value: profile?.displayName || '' });
  const badge = field(form, 'Account #', 'badge', { type: 'text', inputmode: 'numeric',
                                                       value: profile?.badgeNumber || '' });

  let driverType = profile?.driverType || 'regular';
  const dtWrap = el('div', 'pa-field');
  dtWrap.appendChild(labelNode('Driver type'));
  const seg = el('div', 'pa-seg');
  DRIVER_TYPES.forEach(dt => {
    const b = el('button', 'pa-seg-btn' + (dt.id === driverType ? ' pa-on' : ''));
    b.type = 'button';
    b.textContent = dt.label;
    b.addEventListener('click', () => {
      driverType = dt.id;
      [...seg.children].forEach(c => c.classList.remove('pa-on'));
      b.classList.add('pa-on');
    });
    seg.appendChild(b);
  });
  dtWrap.appendChild(seg);
  form.appendChild(dtWrap);

  const dWrap = el('div', 'pa-field');
  dWrap.appendChild(labelNode('Home depot'));
  const depot = el('select', 'pa-select');
  depotOptions().forEach(d => {
    const o = el('option');
    o.value = d.key; o.textContent = d.label;
    if (d.key === profile?.depotKey) o.selected = true;
    depot.appendChild(o);
  });
  dWrap.appendChild(depot);
  form.appendChild(dWrap);

  const save = el('button', 'pa-submit');
  save.type = 'submit';
  save.textContent = 'Save';
  form.appendChild(save);

  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    clearMsg();
    busy(form, true, save, 'Save');
    try {
      const opt = depot.selectedOptions[0];
      await store.saveProfile({
        ...profile,
        email:       user.email || '',
        displayName: name.value.trim(),
        badgeNumber: badge.value.trim(),
        driverType,
        depotKey:    depot.value,
        depotLabel:  opt ? opt.textContent : '',
        createdAt:   profile?.createdAt
      });
      profile = await store.loadProfile();
      renderButton();
      renderModal();
      showMsg('Profile saved.', 'ok');
    } catch (err) {
      showMsg(err.code === 'permission-denied'
        ? 'That change was rejected by the security rules.'
        : (err.message || 'Could not save.'), 'err');
    } finally {
      busy(form, false, save, 'Save');
    }
  });

  body.appendChild(form);

  const back = el('div', 'pa-linkrow');
  const link = el('button', 'pa-link');
  link.type = 'button';
  link.textContent = 'Back';
  link.addEventListener('click', renderModal);
  back.appendChild(link);
  body.appendChild(back);
}

// ---- helpers ---------------------------------------------------------------

function el(tag, cls) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  return n;
}

function labelNode(text) {
  const l = el('label', 'pa-label');
  l.textContent = text;
  return l;
}

function field(form, label, name, attrs = {}) {
  const wrap = el('div', 'pa-field');
  wrap.appendChild(labelNode(label));
  const i = el('input', 'pa-input');
  i.name = name;
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === 'value') i.value = v; else i.setAttribute(k, v);
  });
  wrap.appendChild(i);
  form.appendChild(wrap);
  return i;
}

function busy(form, on, btn, label) {
  [...form.elements].forEach(n => { n.disabled = on; });
  btn.disabled = on;
  btn.textContent = on ? '…' : label;
}

function currentSeason() {
  try { return localStorage.getItem('paddleSeason') || ''; } catch (_) { return ''; }
}

/**
 * Depot list for the profile form. index.html already loads the manifest into
 * window.STATE.manifest.districts (:1119), so reuse it when it is there and
 * fall back to the known depot set on pages that never load a manifest.
 */
function depotOptions() {
  const seen = new Map();
  const districts = window.STATE?.manifest?.districts;
  if (Array.isArray(districts)) {
    districts.forEach(d => {
      const key = depotKeyOf(d.name);
      if (!seen.has(key)) seen.set(key, (d.label || d.name).replace(SEASON_SUFFIX, '').trim());
    });
  }
  if (!seen.size) {
    [
      ['callowhillb', 'Callowhill'], ['allegheny', 'Allegheny'], ['victory', 'Victory'],
      ['frontier', 'Frontier'], ['southern', 'Southern'], ['elmwood', 'Elmwood'],
      ['comly', 'Comly'], ['frankfordb', 'Frankford Bus'], ['frankford-rail', 'Frankford Rail'],
      ['midvale', 'Midvale']
    ].forEach(([k, l]) => seen.set(k, l));
  }
  return [...seen].map(([key, label]) => ({ key, label }));
}

// Small brand marks for the sign-in buttons (15 px, plain SVG, no downloads).
function providerMark(id) {
  const svg = (inner, vb = '0 0 24 24') =>
    '<svg width="15" height="15" viewBox="' + vb + '" aria-hidden="true">' + inner + '</svg>';
  switch (id) {
    case 'google': return googleMark();
    case 'microsoft': return svg(
      '<path fill="#F25022" d="M1 1h10v10H1z"/><path fill="#7FBA00" d="M13 1h10v10H13z"/>'
      + '<path fill="#00A4EF" d="M1 13h10v10H1z"/><path fill="#FFB900" d="M13 13h10v10H13z"/>');
    case 'yahoo': return svg(
      '<rect width="24" height="24" rx="5" fill="#6001D2"/>'
      + '<path fill="#fff" d="M5 7h3l2 4.6L12.1 7H15l-4 8.6V19H8.8v-3.4zM16.2 7h2.6l-1 7h-2.2zM15.6 15.4h2.2v2.2h-2.2z"/>');
    case 'facebook': return svg(
      '<circle cx="12" cy="12" r="12" fill="#1877F2"/>'
      + '<path fill="#fff" d="M13.4 24v-8.6h2.9l.4-3.4h-3.3V9.9c0-1 .3-1.6 1.7-1.6h1.8V5.2c-.3 0-1.4-.1-2.6-.1-2.6 0-4.3 1.6-4.3 4.4V12H7v3.4h3v8.6z"/>');
    case 'twitter': return svg(
      '<path fill="currentColor" d="M17.8 2h3.4l-7.4 8.5L22.5 22h-6.8l-5.3-7-6.1 7H.9l7.9-9.1L.5 2h7l4.8 6.4zm-1.2 18h1.9L6.5 3.9H4.5z"/>');
    case 'github': return svg(
      '<path fill="currentColor" d="M12 .5A11.5 11.5 0 0 0 8.4 23c.6.1.8-.3.8-.6v-2c-3.2.7-3.9-1.5-3.9-1.5-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.4 1 .1-.8.4-1.3.8-1.6-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.2 1.2a11 11 0 0 1 5.8 0c2.2-1.5 3.2-1.2 3.2-1.2.6 1.6.2 2.8.1 3.1.8.8 1.2 1.8 1.2 3.1 0 4.4-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A11.5 11.5 0 0 0 12 .5z"/>');
    default: return '';
  }
}

function googleMark() {
  return '<svg width="15" height="15" viewBox="0 0 48 48" aria-hidden="true">'
    + '<path fill="#4285F4" d="M45 24c0-1.6-.1-2.7-.4-3.9H24v7.1h12c-.2 1.8-1.5 4.6-4.4 6.4l6.7 5.2C42.2 35.2 45 30.1 45 24z"/>'
    + '<path fill="#34A853" d="M24 46c5.9 0 10.9-2 14.5-5.3l-6.9-5.3c-1.8 1.3-4.3 2.2-7.6 2.2-5.8 0-10.7-3.8-12.5-9.1l-7.1 5.5C8 41.1 15.4 46 24 46z"/>'
    + '<path fill="#FBBC05" d="M11.5 28.5c-.5-1.4-.7-2.9-.7-4.5s.3-3.1.7-4.5l-7.1-5.5C2.9 17 2 20.4 2 24s.9 7 2.4 10z"/>'
    + '<path fill="#EA4335" d="M24 10.8c4.1 0 6.9 1.8 8.5 3.3l6.2-6C34.9 4.6 29.9 2 24 2 15.4 2 8 6.9 4.4 14l7.1 5.5c1.8-5.3 6.7-8.7 12.5-8.7z"/>'
    + '</svg>';
}

// ---- entry ----------------------------------------------------------------

function mount() {
  // The menu's Account / Sign in item asks for the window with this event.
  // detail.edit 'alerts' / 'vacation' (home.html?view=...) goes on to that editor.
  window.addEventListener('pa:open-account', async e => {
    await openAccount(slot && slot.querySelector('.pa-btn'));
    const edit = user && e.detail && e.detail.edit;
    const body = edit && overlay.querySelector('.pa-card-body');
    if (body && edit === 'alerts') editAlerts(body);
    if (body && edit === 'vacation') editVacation(body);
  });
  slot = document.getElementById('pa-slot');
  if (!slot) return;                       // page not wired; do nothing
  renderButton();

  // Register the service worker on every wired page, signed in or not. It
  // revalidates same-origin files with the server on every request, which is
  // what stops a fresh page from running a ten-minute-old module after a
  // deploy (GitHub Pages caches assets for 600 s). Non-blocking; failures
  // are harmless.
  if ('serviceWorker' in navigator) {
    try { navigator.serviceWorker.register(new URL('sw.js', document.baseURI).href).catch(() => {}); } catch (_) {}
  }

  // Returning user: hydrate straight away so the header does not sit on
  // "SIGN IN" while they are in fact signed in. Everyone else pays nothing
  // until they click.
  let was = false;
  try { was = localStorage.getItem(SIGNED_IN_FLAG) === '1'; } catch (_) {}

  // Ad and shared links: home.html?signin=1 (or #signin) opens the sign-in /
  // create-account window straight away for someone not signed in yet.
  let wantSignIn = false;
  try { wantSignIn = new URLSearchParams(location.search).has('signin') || location.hash === '#signin'; } catch (_) {}
  if (wantSignIn && !was) openAccount(slot.querySelector('.pa-btn'));
  if (was) {
    const b = slot.querySelector('.pa-btn');
    if (b) b.classList.add('pa-loading');
    boot()
      .catch(err => console.warn('[pa] boot failed', err))
      .finally(() => {
        const btn = slot.querySelector('.pa-btn');
        if (btn) btn.classList.remove('pa-loading');
      });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mount);
} else {
  mount();
}
