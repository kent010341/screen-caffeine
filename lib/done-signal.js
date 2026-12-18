/** localStorage key holding the done-signal server base URL; absent means off. */
export const SIGNAL_KEY = 'screen-caffeine-done-signal';
/** Server-sent events path appended to the base URL. */
export const EVENTS_PATH = '/events';
/** `EventSource.CLOSED`: the browser gave up (bad status, CORS), so this listener does too. */
const CLOSED = 2;

/**
 * Normalize a typed server address: http(s) only, no credentials, query or hash, no trailing slash.
 * @param {unknown} input Field text.
 * @returns {string|null} Base URL, '' for an empty field (off), or null when invalid.
 */
export function normalizeServerUrl(input) {
    /** Trimmed field text. */
    const text = String(input ?? '').trim();
    if (!text) {
        return '';
    }
    /** Parsed address. */
    let url;
    try {
        url = new URL(text);
    } catch {
        return null;
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') ||
            url.username || url.password || url.search || url.hash) {
        return null;
    }
    return (url.origin + url.pathname).replace(/\/+$/, '');
}

/**
 * Read the stored server base URL.
 * @returns {string} Base URL, or '' when off or unavailable.
 */
export function readServerUrl() {
    try {
        return normalizeServerUrl(localStorage.getItem(SIGNAL_KEY)) || '';
    } catch {
        return '';
    }
}

/**
 * Store the server base URL; '' turns listening off.
 * @param {string} base Normalized base URL.
 */
function writeServerUrl(base) {
    try {
        if (base) {
            localStorage.setItem(SIGNAL_KEY, base);
        } else {
            localStorage.removeItem(SIGNAL_KEY);
        }
    } catch (error) {
        console.debug('[Screen Caffeine] Cannot store the done-signal server.', error);
    }
}

/**
 * Quietly listen for a done signal while a server is configured and the session is not done.
 * A signal sets `done` in the shared session, which stops the lock in every window. Its `at`
 * is kept as `doneAt`, so a signal already handled (and then resumed from) is ignored when the
 * connection replays it. Failures are never shown: network errors are left to the browser's own
 * reconnects, and a connection the browser closes for good stays closed.
 * @param {{getSettings: Function, apply: Function, subscribe: Function}} session Shared session.
 * @returns {{sync: Function}} Re-read the stored server and reconnect if it changed.
 */
export function setupDoneSignal(session) {
    /** Open (or given-up) event stream. */
    let source = null;
    /** URL `source` was opened with; kept after giving up so the same URL is not retried. */
    let sourceUrl = null;
    /** Whether the session is done. */
    let done = false;

    /** Close the stream. */
    function close() {
        source?.close();
        source = null;
        sourceUrl = null;
    }

    /**
     * Apply a done signal once.
     * @param {MessageEvent} event `done` or `status` event.
     */
    function onMessage(event) {
        /** Event payload. */
        let data;
        try {
            data = JSON.parse(event.data);
        } catch {
            return;
        }
        if (data?.done !== true) {
            return;
        }
        /** Signal identity, when the server sends one. */
        const at = Number.isSafeInteger(data.at) ? data.at : null;
        /** Latest shared settings. */
        const current = session.getSettings();
        if (current.done === true || (at !== null && at === current.doneAt)) {
            return;
        }
        session.apply({ ...current, done: true, doneAt: at });
    }

    /** Connect, reconnect, or disconnect to match the stored server and the session. */
    function sync() {
        /** Base URL, or '' when off. */
        const base = readServerUrl();
        /** Stream that should be open. */
        const wanted = base && !done && typeof EventSource === 'function' ? base + EVENTS_PATH : null;
        if (wanted === sourceUrl) {
            return;
        }
        close();
        if (!wanted) {
            return;
        }
        sourceUrl = wanted;
        try {
            source = new EventSource(wanted);
        } catch (error) {
            console.debug('[Screen Caffeine] Cannot listen for the done signal.', error);
            return;
        }
        /** Stream owned by this connection attempt. */
        const own = source;
        own.addEventListener('done', onMessage);
        own.addEventListener('status', onMessage);
        own.addEventListener('error', () => {
            if (own.readyState === CLOSED && source === own) {
                own.close();
                source = null;
            }
        });
    }

    session.subscribe(settings => {
        done = settings.done === true;
        sync();
    });
    window.addEventListener('storage', event => {
        if (event.key === SIGNAL_KEY) {
            sync();
        }
    });
    return { sync };
}

/**
 * Connect the advanced `#signal-url` field: shows the stored server, saves valid changes.
 * Invalid text is only marked `aria-invalid` and not saved; an empty field turns listening off.
 * @param {Function} [onChange] Called after a change is saved.
 */
export function setupSignalField(onChange = () => {}) {
    /** Server address field. */
    const field = document.getElementById('signal-url');
    if (!field) {
        return;
    }
    field.value = readServerUrl();
    field.addEventListener('change', () => {
        /** Normalized address, or null when invalid. */
        const base = normalizeServerUrl(field.value);
        field.setAttribute('aria-invalid', String(base === null));
        if (base === null) {
            return;
        }
        field.value = base;
        writeServerUrl(base);
        onChange();
    });
}
