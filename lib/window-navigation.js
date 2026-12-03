/**
 * Create a same-origin page URL preserving the session identity.
 * @param {string} page Sibling HTML resource.
 * @param {string} id Shared session identity.
 * @returns {URL} Navigation destination.
 */
function pageUrl(page, id) {
    /** Destination resolved relative to the current deployment directory. */
    const url = new URL(page, window.location.href);
    url.searchParams.set('session', id);
    return url;
}

/**
 * Mini window features. A huge `top` makes the browser clamp the window to the bottom of the
 * screen it chooses (Firefox: primary screen; Chrome/Edge: the opener's screen), so the window
 * lands bottom-left without knowing any screen size.
 */
const MINI_FEATURES = 'popup,width=280,height=240,left=0,top=99999';

/**
 * Whether the URL asks to open the mini window on load (`?popup`, any value).
 * @param {string} href Current page URL.
 * @returns {boolean} Auto-open requested.
 */
export function isPopupRequested(href) {
    return new URL(href).searchParams.has('popup');
}

/** Requested Document Picture-in-Picture size; matches the popup. */
const PIP_SIZE = { width: 280, height: 240 };

/**
 * Whether the mini page runs inside the Picture-in-Picture window (`?pip`, any value).
 * @param {string} href Current page URL.
 * @returns {boolean} Running as the always-on-top mini window.
 */
export function isPipMini(href) {
    return new URL(href).searchParams.has('pip');
}

/**
 * Whether this document can open an always-on-top Document Picture-in-Picture window.
 * Support is limited (desktop Chromium only), so every check must pass and any error means no.
 * @returns {boolean} Picture-in-Picture can be requested from here.
 */
export function supportsDocumentPip() {
    try {
        return 'documentPictureInPicture' in window &&
            typeof window.documentPictureInPicture?.requestWindow === 'function' &&
            window.isSecureContext === true &&
            window.top === window;
    } catch {
        return false;
    }
}

/**
 * Connect the full-page button (and optional ?popup auto-open) to one reusable mini window per session.
 * The button prefers an always-on-top Picture-in-Picture window, which other windows cannot cover;
 * otherwise, and whenever that fails, it opens the regular popup.
 * @param {{id: string}} session Shared session identity.
 * @param {Function} [onMiniChange] Called with `'pip'`, `'popup'`, or null whenever the open mini window changes.
 */
export function setupMiniButton(session, onMiniChange = () => {}) {
    /** Popup mini window opened from this full page. */
    let miniWindow = null;
    /** Picture-in-Picture mini window opened from this full page. */
    let pipWindow = null;
    /** Popup failure feedback separate from wake lock and timer feedback. */
    const notice = document.getElementById('popup-notice');
    /** Tells the user this page can be closed while the popup runs. */
    const hint = document.getElementById('close-hint');
    /** Tells the user to keep this page, which owns the Picture-in-Picture window. */
    const pipHint = document.getElementById('pip-hint');
    /** "Keep this page visible" instruction; not true while a mini window holds the lock. */
    const visibleHint = document.getElementById('visible-hint');

    /** Show the visibility instruction only while no mini window hint is shown, and report the open mini window. */
    function syncHints() {
        if (visibleHint) {
            visibleHint.hidden = !hint.hidden || !pipHint.hidden;
        }
        onMiniChange(!pipHint.hidden ? 'pip' : !hint.hidden ? 'popup' : null);
    }

    /** Hide the close hint once the mini window is gone. */
    function watchMini() {
        if (miniWindow && !miniWindow.closed) {
            window.setTimeout(watchMini, 1000);
        } else {
            hint.hidden = true;
            syncHints();
        }
    }

    /** Open or focus the popup mini window. */
    function openMini() {
        notice.hidden = true;
        try {
            if (!miniWindow || miniWindow.closed) {
                miniWindow = window.open(pageUrl('mini.html', session.id),
                    'screen-caffeine-mini-' + session.id, MINI_FEATURES);
                if (miniWindow) {
                    window.setTimeout(watchMini, 1000);
                }
            }
            if (miniWindow) {
                miniWindow.focus();
                hint.hidden = false;
            } else {
                notice.hidden = false;
            }
        } catch (error) {
            notice.hidden = false;
            console.debug('[Screen Caffeine] Cannot open mini window.', error);
        }
        syncHints();
    }

    /**
     * Open the mini page in a Picture-in-Picture window, falling back to the popup on any failure.
     * @returns {Promise<void>} Completion.
     */
    async function openPip() {
        /** Window being set up; closed again if setup fails. */
        let pip = null;
        try {
            pip = await window.documentPictureInPicture.requestWindow(PIP_SIZE);
            /** Mini page URL marked as running in Picture-in-Picture. */
            const url = pageUrl('mini.html', session.id);
            url.searchParams.set('pip', '');
            /** Same-origin frame reusing the mini page and its own wake lock. */
            const frame = pip.document.createElement('iframe');
            frame.src = url.href;
            frame.style.cssText = 'display:block;width:100%;height:100%;border:0';
            pip.document.documentElement.style.height = '100%';
            pip.document.body.style.cssText = 'height:100%;margin:0';
            pip.document.body.append(frame);
        } catch (error) {
            console.debug('[Screen Caffeine] Cannot open picture-in-picture mini window.', error);
            try {
                pip?.close();
            } catch {
                // Already closed.
            }
            openMini();
            return;
        }
        pipWindow = pip;
        notice.hidden = true;
        pipHint.hidden = false;
        syncHints();
        pip.addEventListener('pagehide', () => {
            if (pipWindow === pip) {
                pipWindow = null;
                pipHint.hidden = true;
                syncHints();
            }
        }, { once: true });
    }

    /** Keep a single mini window: reuse an open one, else prefer Picture-in-Picture. */
    function onClick() {
        if (pipWindow && !pipWindow.closed) {
            return;
        }
        if ((miniWindow && !miniWindow.closed) || !supportsDocumentPip()) {
            openMini();
            return;
        }
        openPip();
    }

    document.getElementById('open-mini').addEventListener('click', onClick);
    // Inline text link next to the visibility instruction, same action as the icon.
    document.getElementById('open-mini-link')?.addEventListener('click', onClick);
    // Auto-open has no user gesture, which Picture-in-Picture requires.
    if (isPopupRequested(window.location.href)) {
        openMini();
    }
}

/**
 * Return to the original full page or open a replacement in the same session.
 * @param {{id: string}} session Shared session identity.
 */
export function setupFullPageLink(session) {
    /** Accessible native link also works if JavaScript navigation is blocked. */
    const link = document.getElementById('open-full');
    link.href = pageUrl('index.html', session.id).href;
    link.addEventListener('click', event => {
        try {
            /** Page that opened the popup, or the one owning the Picture-in-Picture window around this frame. */
            const original = window.opener ?? (window.top !== window ? window.top?.opener : null);
            if (original && !original.closed &&
                original.location.origin === window.location.origin &&
                new URL(original.location.href).searchParams.get('session') === session.id) {
                original.focus();
                event.preventDefault();
            }
        } catch (error) {
            console.debug('[Screen Caffeine] Original page unavailable.', error);
        }
    });
}
