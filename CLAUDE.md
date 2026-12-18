# Screen Caffeine

Keeps the screen awake via the Screen Wake Lock API. The page requests the lock automatically; the user's intended action is **doing nothing**.

## Principles

- The core CTA is "do nothing". The UI must stay minimal: no flashy effects, extra decoration, or attention-grabbing elements. Prefer plain text notices over new widgets.
- Pure HTML / JS / CSS, lightweight. No build step, no dependencies, no framework. ES modules + import map only.
- Errors and states stay visible as text (accessible); respect `prefers-reduced-motion`.

## Structure

- `index.html`, `mini.html` (root) - redirect only: go to `./<locale>/` keeping query + hash.
- `en/`, `zh/` - locale copies of `index.html` (full page: status, optional timer, mini window button, notices, language link) and `mini.html` (compact mini window 280x240: status + `#cover-hint` "Keep this window visible." + remaining time + "Open full page" link). Static text is translated in the HTML; both copies must keep the same structure and ids (tested). They load shared files via `../`.
- `script.js`, `styles.css`, `mini.js`, `mini.css` - shared by both locales.
- `lib/` (import map alias `@screen-caffeine/` -> `./lib/`):
  - `wake-controller.js` - per-document wake lock, retries every 1s while visible, stops at the deadline.
  - `session.js` - shared session: `?session=<uuid>` in the URL, localStorage + BroadcastChannel sync of the absolute `deadline` and `duration`.
  - `status-view.js` - renders wake lock state (orb icon + `#status` text); also `pip` / `popup` states, used only by the full page.
  - `i18n.js` - locales (`en`, `zh` = zh-TW), `pickLocale`, `localeUrl`, `t()` for script-rendered strings (keyed by `<html lang>`), root redirect, language link.
  - `done-signal.js` - optional quiet listener for a local "job done" server (`setupDoneSignal`, `setupSignalField`, `normalizeServerUrl`).
  - `window-navigation.js` - mini window opening (`isPopupRequested`, `supportsDocumentPip`, `isPipMini`, `setupMiniButton`) and the return-to-full-page link.
- `assets/icons/` - local Lucide SVGs, plus `mini-window.svg` (same drawing as the inline mini button icon). `favicon.svg`, `sanufist.jpg` - favicon and background.
- `tests/behavior.test.mjs` - Node built-in tests with browser mocks. Run:
  `node --experimental-vm-modules --test tests/behavior.test.mjs`
  Modules loaded by the test harness cannot import other modules (its linker throws).

## Behavior notes

- Each visible document holds its own wake lock; hidden or minimized documents lose it. The timer is an absolute deadline shared across windows of the same session.
- Occlusion: browsers treat a window that is fully covered by other windows as hidden (native window occlusion), so its lock is released; a partly visible window keeps it. The UI only says "Keep this window/page visible."; the nuance stays here.
- Mini window button: prefers Document Picture-in-Picture (always on top, cannot be covered or minimized). Support is limited to desktop Chromium, so `supportsDocumentPip()` (API present, `requestWindow` is a function, secure context, top-level document, no errors) decides synchronously; any failure (`NotAllowedError`, policy, setup errors) closes the half-built window and falls back to the popup, then to `#popup-notice` if that is blocked. The PiP window hosts a same-origin iframe of `mini.html?session=<id>&pip`, which keeps its own wake lock even while the opener is hidden (verified in Chrome). PiP size is requested as 280x240, but the browser picks size and position (the bottom-left rule does not apply). Closing the full page closes the PiP, so the full page shows `#pip-hint` ("You can minimize this page, but keep it open." under the "Mini window on top" status) instead of `#close-hint`, hidden when the PiP closes (`pagehide`).
- The full page's `#visible-hint` ("Keep this page visible, or use a mini window.") is hidden while `#close-hint` or `#pip-hint` is shown, since the mini window holds its own lock. Its inline `#open-mini-link` (a button styled as a text link, `.text-link`) runs the same action as `#open-mini`.
- While a mini window is open, the full page's main block talks about it instead of this page's lock: `setupMiniButton(session, onMiniChange)` reports `'pip'`, `'popup'` or null, and `script.js` renders that state (mini window icon, "Mini window on top" / "Mini window running") with `#pip-hint` / `#close-hint` in the instruction's place. `ended` always wins, since the timer is session-wide.
- Timer ended: CSS keyed on `data-state="ended"` swaps every instruction for `#ended-hint` ("[Keep awake] with no time limit."); `#resume-awake` cancels the timer, which resumes the lock. The mini page hides `#cover-hint` then.
- Applying a timer closes the editor and focuses its toggle; the summary line ("Awake until {time}") is the confirmation. The cancel button uses the `timer-off` icon.
- `?pip` (presence only) marks the mini page as running in PiP: `#cover-hint` is hidden. Its "Open full page" link focuses `window.top.opener` (the PiP owner).
- Popup: opened with `window.open` using one named window per session. Always bottom-left: features use `left=0,top=99999` and rely on the browser clamping the window into a screen. Do not compute positions from `screen.availLeft/availTop` (they are 0 on secondary screens in Firefox) and do not add alignment options.
- Which screen the popup lands on is browser behavior (Firefox: primary, Chrome/Edge: opener's screen); this is accepted, not worked around.
- `?popup` (presence only, value ignored) auto-opens the popup on load (never PiP: it needs a user gesture).
- Auto-open has no user gesture, so browsers may block it; the existing `#popup-notice` text is then shown.
- While the popup is open the full page shows `#close-hint` ("You can close this page." under the "Mini window running" status), hidden again when the popup closes. Scripts cannot close a tab they did not open, so this is only a hint.
- Only `session` is preserved in the URL by `replaceState`; other params such as `popup` stay intact.
- Done signal (advanced, least prominent setting): the full page footer has a collapsed native `<details id="advanced">` ("Advanced settings ▸") next to the language link, styled as a text link with a disclosure marker so it does not read as a page link; opened, it shows `#signal-url` (server base URL, fixed `/events` suffix, placeholder "e.g. …" so it is not mistaken for a set value) and `#signal-status`. The panel is absolutely positioned under the footer so the links do not move. Saved on `change` to `localStorage['screen-caffeine-done-signal']`, normalized (http/https, no credentials, query or hash, no trailing slash, a pasted trailing `/events` removed); invalid text is marked `aria-invalid` with a one-line hint, an empty field turns it off. Saving again retries an address the browser gave up on. The mini window has no field but listens too (so the signal still arrives after the full page closes), and `storage` events reconnect other windows.
- Listening is silent outside the panel: the only always-visible trace is a small dot before "Advanced settings" while a server is set, always the same muted color: it means "this is on", not the momentary connection (a color change read as "disconnected" in hallway tests). `#signal-status` (connecting / connected / cannot connect) is only seen when the panel is opened. `EventSource` reconnects on network errors by itself; a stream the browser closes for good (non-200, CORS) is not retried until the address is saved again. A `done` / `status` event with `done: true` sets session `done: true`; the controller then releases and stops with state `done` (monitor-off icon, "Job done — screen can sleep", timer summary "Stopped by the done signal" instead of "No time limit"), which CSS treats like `ended` (only `#ended-hint`; mini hides `#cover-hint`). `done` wins over an expired timer.
- Only a job that finished during this keep-awake period counts: a signal's `at` (server time of the latest `POST /done`) must be >= max(when this document started listening, session `resumedAt`). Resuming (`#resume-awake`, cancel, or applying a timer) applies `done: false, resumedAt: now`. So a server still holding an old done state (yesterday's job, or one already resumed from) does not stop a freshly opened page, while a job that finished during page load or a disconnect still does. A signal without `at` always counts. Server and page share one clock (the server is local). Chosen over "remember the handled `at`", which only fixed the tested path (resume, then reopen) and still stopped a fresh page when nobody had resumed.
- Cross-origin servers need CORS (`Access-Control-Allow-Origin` for the page's origin). An HTTPS page may reach `http://localhost` / `127.0.0.1` (potentially trustworthy), but Chrome may ask for local network access.
- i18n: `/` and `/mini.html` redirect by stored choice (`localStorage['screen-caffeine-locale']`, set by the full page's language link), then the first `navigator.languages` entry that is `zh*` or `en*`, else `en`. Every `zh-*` goes to `/zh` (zh-TW). The zh product name is 請螢幕喝咖啡 (title, h1, `title.*` messages); console log prefixes stay `[Screen Caffeine]`. The mini window has no language link; it follows the folder it was opened from. Adding a string: put it in both locale HTML files, or in both `messages` dictionaries if a script renders it.
