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
- i18n: `/` and `/mini.html` redirect by stored choice (`localStorage['screen-caffeine-locale']`, set by the full page's language link), then the first `navigator.languages` entry that is `zh*` or `en*`, else `en`. Every `zh-*` goes to `/zh` (zh-TW). The zh product name is 請螢幕喝咖啡 (title, h1, `title.*` messages); console log prefixes stay `[Screen Caffeine]`. The mini window has no language link; it follows the folder it was opened from. Adding a string: put it in both locale HTML files, or in both `messages` dictionaries if a script renders it.
