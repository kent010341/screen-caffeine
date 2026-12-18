# Screen Caffeine

Open the page and keep it visible to keep your screen awake. No start button is needed. The page automatically requests a screen wake lock and retries when the browser releases it.

The coffee icon and "Screen caffeinated" status indicate an active wake lock. Its green glow breathes only while the lock is active. Reduced-motion preferences replace the animation with a steady glow. Switching away changes the tab title to "Wake Lock inactive — Screen Caffeine"; returning restores the normal title immediately.

## Languages

The page is available in English (`/en/`) and Traditional Chinese (`/zh/`, 繁體中文), where the product is named 請螢幕喝咖啡. Opening the site root picks one from your browser languages: any Chinese variant opens `/zh/`, everything else falls back to `/en/`. The text link at the bottom of the full page switches language, keeps the current session, and remembers the choice for later visits to the root.

## Optional timer

Open the clock control, enter hours and minutes, and use the check button to apply the timer. Valid changes are highlighted until applied, including when the controls are collapsed. The summary always shows the setting currently in effect.

Hours must be whole numbers from 0 to 168 and minutes from 0 to 59, with a total of at least one minute. The timer keeps running while the page is hidden. Once it ends, wake lock requests stop until another timer is applied or the timer is cancelled with the X button. Cancelling restores no time limit.

## Mini window

Use the window button beside the page title to open a dedicated compact interface. The requested content size is 280 × 240; browsers decide the actual size and may open a tab instead. Repeated clicks focus the same mini window. If opening is blocked, allow popups for this site and try again.

The mini window opens at the bottom-left of the screen by default. Once it is open, the full page shows "Mini window is running. You can close this page."

Add `?popup` to the URL to open the mini window as soon as the page loads (any value, or none, works). Browsers usually block popups that were not triggered by a click, so the first load may only show the blocked notice; allow popups for this site once, or click the window button.

The window is requested at `left=0` with a very large `top` so the browser clamps it to the bottom-left of a screen. Which screen is browser behavior: Firefox uses the primary screen, Chrome and Edge keep it on the opener's screen.

The mini interface shows its own wake lock status and the remaining timer duration, with no background image or timer editor. Use **Open full page** to focus the original page, or open a replacement if it was closed.

Both pages share a session identifier in the URL and synchronize only applied timer settings, including cancellation. Opening or reloading the mini window does not restart the timer. The mini window continues independently after the original page closes. A replacement full page restores the same applied settings. Unrelated sessions use separate storage keys.

Each visible document acquires its own wake lock. Keep the mini window visible: minimizing it or hiding its document can release the lock. A normal popup cannot guarantee always-on-top behavior. Errors, unsupported browsers, and expired timers remain visible as text. Reduced-motion preferences also apply in the mini window.

Settings are retained in same-origin local storage and updates are notified across windows. If storage is disabled, live synchronization may still work through BroadcastChannel, but restoring settings after all session windows close is unavailable. This feature requires browser ES modules and import maps; it needs no build step or dependencies.

## Stop when a local job is done (advanced)

The page can stop keeping the screen awake when a job on your computer finishes. Open **Advanced settings** at the bottom of the full page and enter the address of a local server that sends server-sent events at `<address>/events`, for example `http://localhost:8787` (a pasted address ending in `/events` also works). Press Enter or leave the field to save; the line under it shows whether the page is connected. Clear the field to turn it off. The setting is stored in this browser; the mini window uses it too. While a server is set, a small dot before **Advanced settings** shows that it is on.

When the server sends `done`, every window of the session shows "Job done — screen can sleep" and releases its wake lock. Only a job that finishes while the page is keeping the screen awake counts: a done state the server still holds from earlier does not stop a page you open later. **Keep awake** resumes, and only a job that finishes after that stops it again. Listening is otherwise silent: if the server is not running or refuses the connection, the page keeps working and shows no error outside the opened settings.

[screen-nightcap](https://github.com/kent010341/screen-nightcap) is a small server for this: the job runs `curl -X POST http://127.0.0.1:8787/done`. If this page is served from another origin (for example GitHub Pages), add that origin to the server's `allowedOrigins`. Browsers treat `localhost` as secure, so an HTTPS page can connect, but Chrome may ask for permission to access devices on your local network.

## Browser requirements

This project uses the [Screen Wake Lock API](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API), which requires a secure context (HTTPS or localhost) and a visible document. Browser and operating system policies can prevent or release a wake lock. Technical diagnostics are available in the browser console.

To preview locally, serve this directory with a static HTTP server on localhost. No build step or dependencies are required.

## Development checks

Shared browser modules live in `lib/`, with the `@screen-caffeine/` import-map alias used by both page entry scripts. Behavior tests use Node's built-in test runner and isolated browser mocks; no packages need to be installed.

```sh
node --experimental-vm-modules --test tests/behavior.test.mjs
```

## Third-party notices

The individual SVG files in `assets/icons/` come from [Lucide](https://github.com/lucide-icons/lucide) at revision `500620a2e8123f8d1db191538886dc0c223f69a9`. They are used locally without a CDN or runtime library. Each SVG includes the complete upstream license, including the MIT terms for Feather-derived icons. The original source artwork is unchanged.

The complete upstream license follows:

```text
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
