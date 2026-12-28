// ==========================================================================
// Paddle App — Firebase initialisation.
//
// This module is imported lazily (see pa-account-ui.js), so a signed-out
// visitor arriving from a QR flyer downloads none of the Firebase SDK.
//
// The version below is PINNED on purpose. Never point at a floating version
// in a CDN URL — a silent SDK upgrade on a page you did not redeploy is a
// debugging nightmare.
// ==========================================================================

import { initializeApp, getApps }
  from 'https://www.gstatic.com/firebasejs/12.17.0/firebase-app.js';
import { getAuth, setPersistence, browserLocalPersistence }
  from 'https://www.gstatic.com/firebasejs/12.17.0/firebase-auth.js';
import { initializeFirestore, getFirestore, memoryLocalCache }
  from 'https://www.gstatic.com/firebasejs/12.17.0/firebase-firestore.js';
import { initializeAppCheck, ReCaptchaEnterpriseProvider }
  from 'https://www.gstatic.com/firebasejs/12.17.0/firebase-app-check.js';

// ==========================================================================
// >>> PASTE YOUR CONFIG HERE <<<
//
// Firebase console -> Project settings -> General -> Your apps -> Web app
// -> "SDK setup and configuration" -> Config.
//
// This block is PUBLIC and belongs in the repo. The apiKey is an identifier,
// not a secret; it authorizes nothing on its own. What actually protects user
// data is firestore.rules at the repo root, which is enforced server-side on
// every read and write. Every Firebase web app ships these values.
// ==========================================================================
export const firebaseConfig = {
  apiKey:            'AIzaSyA8lHpm2LTC7zP0hPoMrnxaMNz4bx15JgI',
  authDomain:        'paddle-app-3e565.firebaseapp.com',
  projectId:         'paddle-app-3e565',
  storageBucket:     'paddle-app-3e565.firebasestorage.app',
  messagingSenderId: '564800408224',
  appId:             '1:564800408224:web:550e2cdf077855bff797c5'
};

/** True once real values are pasted in above. */
export const isConfigured = !Object.values(firebaseConfig).some(
  v => typeof v === 'string' && v.includes('REPLACE_ME')
);

// App Check: proves to Firebase that a request comes from this site, so a
// script using the public config above cannot run up the bill once Firestore
// enforces it. PUBLIC reCAPTCHA Enterprise site key (Google Cloud console ->
// Fraud Defense), registered for this web app in Firebase console -> App
// Check. Empty = App Check is off and nothing changes.
//
// Each new token counts against 10,000 free reCAPTCHA checks a month, so keep
// the token's time to live in the Firebase console at 7 days, not 1 hour.
const APP_CHECK_SITE_KEY = '6Lct_1IuAAAAAHvmb8GgEPkbEhOo71f1f38fKRgU';

// How long Firebase calls may wait for reCAPTCHA. Its script never reports
// that it was blocked (ad blocker, bad signal), and Firestore waits for the
// token, so without a limit the app would sit there with no schedule.
const APP_CHECK_WAIT_MS = 8000;

class PatientProvider extends ReCaptchaEnterpriseProvider {
  getToken(...args) {
    // One attempt at a time. After it has run past the limit, later calls go
    // ahead without a token at once; if it does finish, they pick it up.
    if (!this._attempt) {
      this._late = false;
      this._attempt = super.getToken(...args).finally(() => { this._attempt = null; });
      this._attempt.catch(() => {});
    }
    const tooSlow = () => { this._late = true; return new Error('App Check: reCAPTCHA did not answer'); };
    if (this._late) return Promise.reject(tooSlow());
    let timer;
    const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(tooSlow()), APP_CHECK_WAIT_MS); });
    return Promise.race([this._attempt, limit]).finally(() => clearTimeout(timer));
  }
}

function startAppCheck(app) {
  if (!APP_CHECK_SITE_KEY || !location.hostname.endsWith('.github.io')) return;
  try {
    initializeAppCheck(app, { provider: new PatientProvider(APP_CHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
  } catch (e) {
    console.warn('[pa] app check', e.code || e.message);
  }
}

let _app = null, _auth = null, _db = null;

/**
 * Idempotent init. Returns null when the config is still a placeholder, so
 * the account UI can show a helpful message instead of throwing and taking
 * the rest of the page down with it.
 */
export function initFirebase() {
  if (!isConfigured) return null;
  if (_app) return { app: _app, auth: _auth, db: _db };

  _app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
  startAppCheck(_app);                      // before Auth and Firestore are used
  _auth = getAuth(_app);

  // Survive a tab close. This is the default, but state it — operators check
  // the app across a whole shift and being logged out mid-day is a support
  // ticket.
  setPersistence(_auth, browserLocalPersistence).catch(() => {
    // Private mode / blocked storage. Auth still works for this tab.
  });

  // Memory cache, deliberately NOT persistentLocalCache.
  //
  // Firestore's IndexedDB persistence is the one piece known to fail silently
  // on iPhone. WebKit drops its IndexedDB connection after Safari or a Home
  // Screen app is backgrounded ("Connection to Indexed Database server lost",
  // WebKit bug 273827), Firestore's listeners then stop WITHOUT calling their
  // error callbacks (firebase-js-sdk #4948), and because that state lives on
  // disk it survives reloads and sign-out. In the field that looked like:
  // signed in, no schedule, refresh and re-login no help, desktop fine.
  //
  // Offline display does not depend on it: pa-assignments.js and pa-store.js
  // keep a small copy of the operator's own schedule and profile in
  // localStorage and render from it until live data arrives.
  try {
    _db = initializeFirestore(_app, { localCache: memoryLocalCache() });
  } catch (e) {
    // Already initialised in this page (e.g. two modules raced) - reuse it.
    _db = getFirestore(_app);
  }

  return { app: _app, auth: _auth, db: _db };
}
