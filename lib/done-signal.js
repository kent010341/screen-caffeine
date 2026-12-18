/** localStorage key holding the done-signal server base URL; absent means off. */
export const SIGNAL_KEY = 'screen-caffeine-done-signal';
/** Server-sent events path appended to the base URL. */
export const EVENTS_PATH = '/events';
/** `EventSource.CLOSED`: the browser gave up (bad status, CORS), so this listener does too. */
const CLOSED = 2;

/**
 * Normalize a typed server address: http(s) only, no credentials, query or hash, no trailing slash.
 * A pasted full stream address (ending in `/events`) is reduced to its base, so it is not doubled.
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
    /** Path without trailing slashes. */
    let base = url.pathname.replace(/\/+$/, '');
    if (base.endsWith(EVENTS_PATH)) {
        base = base.slice(0, -EVENTS_PATH.length).replace(/\/+$/, '');
    }
    return url.origin + base;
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
 * A signal sets `done` in the shared session, which stops the lock in every window. Only a job
 * that finished while this page was keeping the screen awake counts: the signal's `at` must not
 * be earlier than when this document started listening or the session last resumed
 * (`resumedAt`), whichever is later. So a server still holding yesterday's done state, or
 * replaying a signal already resumed from, does not stop a fresh page; a job that finished
 * while the page was loading or disconnected still does. A signal without `at` always counts.
 * The server runs on this machine, so both sides share one clock. Failures are never shown: network errors are left to the browser's own
 * reconnects, and a connection the browser closes for good stays closed until the address is
 * saved again. The connection state is only reported, for the advanced panel to show:
 * `off` (no server), `idle` (not listening: session done or no EventSource), `connecting`,
 * `connected`, or `failed`.
 * @param {{getSettings: Function, apply: Function, subscribe: Function}} session Shared session.
 * @param {Function} [onState] Called with the connection state whenever it changes.
 * @returns {{sync: Function}} Re-read the stored server and reconnect if it changed (or, forced, if it failed).
 */
export function setupDoneSignal(session, onState = () => {}) {
    /** Open (or given-up) event stream. */
    let source = null;
    /** URL `source` was opened with; kept after giving up so the same URL is not retried. */
    let sourceUrl = null;
    /** Whether the session is done. */
    let done = false;
    /** Last reported connection state. */
    let state = null;
    /** When this document started keeping the screen awake and listening. */
    const startedAt = Date.now();

    /** @param {string} next Connection state to report. */
    function report(next) {
        if (next !== state) {
            state = next;
            onState(next);
        }
    }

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
        /** When the job finished, if the server says. */
        const at = Number.isSafeInteger(data.at) ? data.at : null;
        /** Latest shared settings. */
        const current = session.getSettings();
        /** Earliest finish time that belongs to this keep-awake period. */
        const since = Math.max(startedAt, current.resumedAt ?? 0);
        if (current.done === true || (at !== null && at < since)) {
            return;
        }
        session.apply({ ...current, done: true });
    }

    /**
     * Connect, reconnect, or disconnect to match the stored server and the session.
     * @param {boolean} [force=false] Retry the same address after the browser gave up on it.
     */
    function sync(force = false) {
        /** Base URL, or '' when off. */
        const base = readServerUrl();
        /** Stream that should be open. */
        const wanted = base && !done && typeof EventSource === 'function' ? base + EVENTS_PATH : null;
        if (wanted && wanted === sourceUrl && !(force && !source)) {
            return;
        }
        close();
        if (!wanted) {
            report(base ? 'idle' : 'off');
            return;
        }
        sourceUrl = wanted;
        try {
            source = new EventSource(wanted);
        } catch (error) {
            console.debug('[Screen Caffeine] Cannot listen for the done signal.', error);
            report('failed');
            return;
        }
        report('connecting');
        /** Stream owned by this connection attempt. */
        const own = source;
        own.addEventListener('open', () => {
            if (source === own) {
                report('connected');
            }
        });
        own.addEventListener('done', onMessage);
        own.addEventListener('status', onMessage);
        own.addEventListener('error', () => {
            if (source !== own) {
                return;
            }
            if (own.readyState === CLOSED) {
                own.close();
                source = null;
                report('failed');
            } else {
                report('connecting');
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
 * Invalid text is marked `aria-invalid` and not saved; an empty field turns listening off.
 * @param {Function} [onChange] Called after a change is saved.
 * @param {Function} [onInvalid] Called with whether the latest change was invalid.
 */
export function setupSignalField(onChange = () => {}, onInvalid = () => {}) {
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
        onInvalid(base === null);
        if (base === null) {
            return;
        }
        field.value = base;
        writeServerUrl(base);
        onChange();
    });
}
