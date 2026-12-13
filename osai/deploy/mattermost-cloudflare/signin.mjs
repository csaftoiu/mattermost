// The one OSAI sign-in / create-account screen, served by this Worker so it
// paints at once even while the Mattermost container starts. Its script posts
// to Mattermost's own login and signup APIs, then completes at
// /sso/v2/signin?return=..., where the SSO plugin validates the return.

// Names this release of form.js and nav.js in their URLs (each is cached for
// five minutes): change it whenever either script changes.
export const assetRevision = "shared-20261213-1";

// The four sites; the other three may read Mattermost's sign-in status.
export const sites = [
  ["https://osaid.io/", "Website"],
  ["https://forum.osaid.io/", "Forum &amp; Wiki"],
  ["https://mm.osaid.io/", "Mattermost"],
  ["https://chat.osaid.io/", "Rocket.Chat"],
];

const css = `
@font-face{font-family:'Public Sans Variable';font-style:normal;font-display:swap;font-weight:100 900;src:url(/sso/v2/fonts/public-sans.woff2) format('woff2-variations')}
@font-face{font-family:'Source Serif 4 Variable';font-style:normal;font-display:swap;font-weight:200 900;src:url(/sso/v2/fonts/source-serif-4.woff2) format('woff2-variations')}
:root{--navy:#0a1730;--ivory:#fbf8f1;--rule:#e3dccb;--ink:#1c1f24;--ink3:#636874;--blue:#1f5fff;--blue6:#1749cc;--hover:#f4efe3;
--sans:'Public Sans Variable','Public Sans',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;--serif:'Source Serif 4 Variable','Source Serif 4',Georgia,serif}
*{box-sizing:border-box}
html{background:var(--ivory)}
body{margin:0;color:var(--ink);font:16px/1.55 var(--sans)}
.community-bar{background:var(--ivory);border-bottom:1px solid var(--rule);font:14px var(--sans)}
.community-bar__inner{width:100%;max-width:1240px;margin-inline:auto;padding-inline:clamp(17.6px,9.6px + 2.4vw,40px)}
.community-bar__inner,.community-bar nav{display:flex;align-items:center;gap:16px}
.community-bar a{display:inline-flex;align-items:center;min-height:44px;border-radius:8px;color:var(--navy);font-weight:600;white-space:nowrap;text-decoration:none}
.community-bar a:hover{background:var(--hover);text-decoration:underline}
.community-bar a:nth-child(1){min-width:64px}
.community-bar a:nth-child(2){min-width:107px}
.community-bar a:nth-child(3){min-width:93px}
.community-bar a:nth-child(4){min-width:96px}
@media (min-width:561px) and (max-width:624px){.community-bar__inner,.community-bar nav{column-gap:clamp(8px,12.5vw - 62px,16px)}}
@media (max-width:560px){.community-bar nav{display:grid;grid-template-columns:minmax(93px,max-content) max-content;column-gap:12px;row-gap:0}}
main{max-width:26rem;margin:clamp(1.5rem,6vh,4rem) auto;padding:0 1.1rem}
.card{background:#fff;border:1px solid var(--rule);border-radius:14px;padding:clamp(1.25rem,4vw,2rem);box-shadow:0 1px 2px rgb(10 23 48/.06),0 8px 24px -12px rgb(10 23 48/.18)}
h1{font:750 1.9rem/1.15 var(--serif);color:var(--navy);margin:0 0 .35rem;letter-spacing:-.015em}
.lede{color:var(--ink3);margin:0 0 1.25rem}
label{display:block;font-weight:600;margin:.9rem 0 .3rem}
input{width:100%;min-height:44px;padding:.55rem .7rem;font:inherit;color:inherit;background:#fff;border:1px solid #cfc6b0;border-radius:8px}
input:focus-visible,button:focus-visible,a:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
button{width:100%;min-height:44px;margin-top:1.25rem;border:0;border-radius:8px;background:var(--blue);color:#fff;font:600 1rem var(--sans);cursor:pointer}
button:hover{background:var(--blue6)}
button[disabled]{opacity:.7;cursor:progress}
.error{margin:.75rem 0 0;color:#a3122a;font-weight:600}
.error:empty{display:none}
.hint{margin:.3rem 0 0;color:var(--ink3);font-size:.9rem}
.alt{margin:1.1rem 0 0;color:var(--ink3);font-size:.95rem}
.alt a,.forgot{color:var(--blue6);font-weight:600}
.forgot{float:right;font-size:.875rem;font-weight:500;margin-top:.95rem}
[hidden]{display:none!important}
`;

const bar = `<div class="community-bar"><div class="community-bar__inner"><nav aria-label="OSAI Defense sites">${
  sites.map(([href, label]) => `<a href="${href}">${label}</a>`).join("")
}</nav></div></div>`;

export const formPolicy = [
  "default-src 'none'", "script-src 'self'", "style-src 'unsafe-inline'", "font-src 'self'",
  "connect-src 'self'", "img-src 'self' data:", "form-action 'self'", "frame-ancestors 'none'", "base-uri 'none'",
].join("; ");

// mode: "signin" or "signup"; the same document serves both and toggles in place.
export function formPage(mode) {
  const signup = mode === "signup";
  return `<!doctype html>
<html lang="en" data-mode="${signup ? "signup" : "signin"}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${signup ? "Create your account" : "Sign in"} · OSAI Defense</title>
<link rel="icon" href="/sso/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/sso/v2/fonts/public-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/sso/v2/fonts/source-serif-4.woff2" as="font" type="font/woff2" crossorigin>
<style>${css}</style></head>
<body>${bar}
<main><div class="card">
<h1 id="title">${signup ? "Create your account" : "Sign in"}</h1>
<p class="lede">One account for the OSAI Defense website, forum and chat.</p>
<form id="form" method="post" action="/sso/v2/${signup ? "signup" : "signin"}" novalidate>
<div data-for="signup"${signup ? "" : " hidden"}><label for="email">Email</label>
<input id="email" name="email" type="email" autocomplete="email" inputmode="email"></div>
<div data-for="signin"${signup ? " hidden" : ""}><label for="login">Email or username</label>
<input id="login" name="login" autocomplete="username" autocapitalize="none" spellcheck="false"></div>
<div data-for="signup"${signup ? "" : " hidden"}><label for="username">Username</label>
<input id="username" name="username" autocomplete="username" autocapitalize="none" spellcheck="false"></div>
<a class="forgot" data-for="signin" href="/reset_password"${signup ? " hidden" : ""}>Forgot password?</a>
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="${signup ? "new-password" : "current-password"}">
<div id="mfa" hidden><label for="token">Authentication code</label>
<input id="token" name="token" inputmode="numeric" autocomplete="one-time-code" aria-describedby="token-hint">
<p class="hint" id="token-hint">Enter the code from your authenticator app.</p></div>
<button id="submit" type="submit" disabled>${signup ? "Create account" : "Sign in"}</button>
<p class="error" id="error" role="alert" aria-live="assertive"></p>
</form>
<p class="alt" data-for="signin"${signup ? " hidden" : ""}>New here? <a href="#" data-mode="signup">Create an account</a></p>
<p class="alt" data-for="signup"${signup ? "" : " hidden"}>Already have an account? <a href="#" data-mode="signin">Sign in</a></p>
</div></main>
<script src="/sso/v2/form.js?v=${assetRevision}" defer></script>
</body></html>`;
}

export const formScript = `(function () {
  var q = new URLSearchParams(location.search);
  var ret = q.get('return') || '/';
  // A fragment on the page that sent the browser here (e.g. /login#x) rides
  // along the redirects but never reaches the server: keep it on the return.
  if (location.hash && ret.indexOf('#') < 0) { ret += location.hash; }
  var form = document.getElementById('form');
  var error = document.getElementById('error');
  var submit = document.getElementById('submit');
  var $ = function (id) { return document.getElementById(id); };
  var mode = document.documentElement.dataset.mode;
  if (q.get('extra') === 'expired') { error.textContent = 'Your session expired. Please sign in again.'; }

  function setMode(next) {
    mode = next;
    document.documentElement.dataset.mode = next;
    var signup = next === 'signup';
    document.querySelectorAll('[data-for]').forEach(function (el) { el.hidden = el.dataset.for !== next; });
    $('mfa').hidden = true;
    $('title').textContent = signup ? 'Create your account' : 'Sign in';
    submit.textContent = signup ? 'Create account' : 'Sign in';
    $('password').autocomplete = signup ? 'new-password' : 'current-password';
    document.title = (signup ? 'Create your account' : 'Sign in') + ' \\u00b7 OSAI Defense';
    error.textContent = '';
    if (signup && !$('email').value && $('login').value.indexOf('@') > 0) { $('email').value = $('login').value; }
    if (!signup && !$('login').value) { $('login').value = $('email').value; }
    history.replaceState(null, '', '/sso/v2/' + next + location.search + location.hash);
    form.action = '/sso/v2/' + next;
    (signup ? $('email') : $('login')).focus();
  }
  document.querySelectorAll('a[data-mode]').forEach(function (a) {
    a.addEventListener('click', function (e) { e.preventDefault(); setMode(a.dataset.mode); });
  });

  function post(path, body, extra) {
    var headers = {'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest'};
    for (var name in extra) { headers[name] = extra[name]; }
    return fetch(path, {
      method: 'POST', credentials: 'same-origin', headers: headers, body: JSON.stringify(body)
    }).then(function (r) {
      var next = r.headers.get('X-OSAI-Continue');
      return r.json().catch(function () { return {}; }).then(function (d) { return {ok: r.ok, d: d, next: next}; });
    });
  }
  function done() { location.replace('/sso/v2/signin?return=' + encodeURIComponent(ret)); }
  function explain(d) {
    switch (d.id) {
      case 'mfa.validate_token.authenticate.app_error':
        if ($('mfa').hidden) { $('mfa').hidden = false; $('token').focus(); return ''; }
        return 'That code did not work. Try the current one.';
      case 'api.user.login.not_verified.app_error': return 'Please verify your email address first; check your inbox.';
      case 'api.user.login.inactive.app_error': return 'This account is deactivated.';
      case 'api.user.check_user_password.invalid.app_error':
      case 'api.user.login.invalid_credentials_email_username':
      case 'store.sql_user.get_for_login.app_error':
        return 'That email or username and password do not match.';
    }
    return d.message || 'Something went wrong. Please try again.';
  }
  function login(id) {
    var body = {login_id: id, password: $('password').value};
    if (!$('mfa').hidden) { body.token = $('token').value.trim(); }
    // The edge answers a successful login with the checked return, saving a step.
    var encoded = encodeURIComponent(ret);
    return post('/api/v4/users/login', body, encoded.length <= 6144 ? {'X-OSAI-Return': encoded} : {}).then(function (r) {
      if (r.ok) { if (r.next) { location.replace(r.next); } else { done(); } return true; }
      error.textContent = explain(r.d);
      return false;
    });
  }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    var step;
    if (mode === 'signup') {
      var email = $('email').value.trim();
      step = post('/api/v4/users', {email: email, username: $('username').value.trim(), password: $('password').value})
        .then(function (r) {
          if (!r.ok) { error.textContent = explain(r.d); return false; }
          // The account exists now: any retry is a sign-in, never a second signup.
          $('login').value = email;
          return login(email).catch(function () {
            error.textContent = 'Could not reach the server to sign you in. Please try again.';
            return false;
          }).then(function (ok) {
            if (!ok) {
              var why = error.textContent;
              var mfa = !$('mfa').hidden;
              setMode('signin');
              $('mfa').hidden = !mfa;
              error.textContent = 'Your account was created. ' + (why || 'Enter your authentication code to sign in.');
              (mfa ? $('token') : $('password')).focus();
            }
            return ok;
          });
        });
    } else {
      step = login($('login').value.trim());
    }
    step.catch(function () { error.textContent = 'Could not reach the server. Please try again.'; return false; })
      .then(function (ok) { if (!ok) { submit.disabled = false; } });
  });
  // Handlers are installed: enable submitting and tell tests.
  submit.disabled = false;
  document.documentElement.dataset.ready = '1';
}());
`;

// Runs first on every Mattermost page: the app's in-page moves to its own
// login and signup routes go to the one shared screen, keeping redirect_to.
// (Full page loads of those routes are redirected by formRedirect.) It also
// hands the SSO plugin's webapp the sites for its bar.
export const navScript = `(function () {
  window.osaiSharedAuth = {sites: ${JSON.stringify(sites.map(([href, label]) => [href, label.replace("&amp;", "&")]))}};
  var modes = {'/login': 'signin', '/signup_user_complete': 'signup'};
  function target(raw) {
    var url = new URL(raw, location.href);
    var mode = modes[url.pathname.replace(/\\/$/, '')];
    if (!mode || url.origin !== location.origin) { return null; }
    var to = url.searchParams.get('redirect_to') || '/';
    if (!/^\\/(?![\\/\\\\])/.test(to)) { to = '/'; }
    var extra = url.searchParams.get('extra') === 'expired' ? '&extra=expired' : '';
    // Mattermost's redirect_to drops the page's fragment; the form keeps it.
    return '/sso/v2/' + mode + '?return=' + encodeURIComponent(location.origin + to) + extra + location.hash;
  }
  ['pushState', 'replaceState'].forEach(function (name) {
    var original = history[name];
    history[name] = function (state, title, url) {
      var next = url == null ? null : target(String(url));
      if (next) { location.replace(next); return; }
      return original.apply(this, arguments);
    };
  });
}());
`;

// Mattermost's /login?redirect_to=... and /signup_user_complete as an HTTP redirect.
export function formRedirect(url) {
  const mode = url.pathname === "/signup_user_complete" ? "signup" : "signin";
  let to = url.searchParams.get("redirect_to") || "/";
  if (!/^\/(?![/\\])/.test(to)) to = "/";
  const extra = url.searchParams.get("extra") === "expired" ? "&extra=expired" : "";
  return `/sso/v2/${mode}?return=${encodeURIComponent(url.origin + to)}${extra}`;
}
