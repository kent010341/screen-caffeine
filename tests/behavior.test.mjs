import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, SourceTextModule } from 'node:vm';

/**
 * Load a browser module in an isolated document with controllable time and locks.
 * @param {string} file Shared module resource inside lib/.
 * @param {object} [options] Initial clock, storage, and URL overrides.
 * @returns {Promise<object>} Module exports and observable browser state.
 */
async function environment(file, options = {}) {
    /** Deterministic epoch clock. */
    let now = options.now ?? 1000;
    /** Pending timeout callbacks keyed by handle. */
    const timers = new Map();
    /** Monotonic timeout handle. */
    let timerId = 0;
    /** Fake document supports real EventTarget lifecycle dispatch. */
    const document = new EventTarget();
    document.visibilityState = 'visible';
    /** Fake window captures browser lifecycle and navigation. */
    const window = new EventTarget();
    window.location = { href: options.url ?? 'https://example.test/app/' };
    window.history = {
        /**
         * Update the session URL without navigation.
         * @param {unknown} state History state.
         * @param {string} title Unused title.
         * @param {URL} url New URL.
         */
        replaceState(state, title, url) {
            window.location.href = String(url);
        }
    };
    /** @param {Function} callback Timeout action. @param {number} delay Milliseconds. @returns {number} Handle. */
    window.setTimeout = (callback, delay) => {
        timerId += 1;
        timers.set(timerId, { callback, at: now + delay });
        return timerId;
    };
    /** @param {number} id Timeout to cancel. */
    window.clearTimeout = id => {
        timers.delete(id);
    };
    /** Acquired sentinels expose their release events. */
    const locks = [];
    /** Number of browser acquisition requests. */
    let requests = 0;
    /** Switch to model system rejection. */
    let fail = false;
    /** Optional unresolved acquisition used to test stale results. */
    let deferred = null;
    /** Browser acquisition mock. */
    const navigator = {
        wakeLock: {
            /** @returns {Promise<EventTarget>} Newly acquired sentinel. */
            async request() {
                requests += 1;
                if (fail) {
                    throw new Error('System denied lock');
                }
                /** Sentinel with explicit release behavior. */
                const lock = new EventTarget();
                lock.released = false;
                /** @returns {Promise<void>} Release completion. */
                lock.release = async () => {
                    lock.released = true;
                    lock.dispatchEvent(new Event('release'));
                };
                locks.push(lock);
                if (deferred) {
                    await deferred;
                }
                return lock;
            }
        }
    };
    /** Persistent store shared by separate document environments. */
    const storage = options.storage ?? new Map();
    /** Browser globals for the isolated module. */
    const context = createContext({
        window, document, navigator, URL, Event, structuredClone,
        crypto: { randomUUID: () => '11111111-1111-4111-8111-111111111111' },
        Date: { now: () => now },
        console: {
            /** Ignore diagnostics during deterministic tests. */
            debug() {
            }
        },
        localStorage: {
            /** @param {string} key Storage key. @returns {string|null} Saved snapshot. */
            getItem(key) {
                return storage.get(key) ?? null;
            },
            /** @param {string} key Storage key. @param {string} value Serialized snapshot. */
            setItem(key, value) {
                storage.set(key, value);
            },
            /** @param {string} key Storage key. */
            removeItem(key) {
                storage.delete(key);
            }
        },
        ...options.globals
    });
    /** Module loaded as source so production import maps remain browser-native. */
    const module = new SourceTextModule(
        readFileSync(new URL('../lib/' + file, import.meta.url), 'utf8'), { context }
    );
    await module.link(() => {
        throw new Error('Unexpected module dependency');
    });
    await module.evaluate();

    /** Flush acquisition promise continuations. */
    async function settle() {
        for (let iteration = 0; iteration < 12; iteration += 1) {
            await Promise.resolve();
        }
    }

    /** @param {number} milliseconds Time to advance. @returns {Promise<void>} Callback completion. */
    async function advance(milliseconds) {
        now += milliseconds;
        for (const [id, timer] of [...timers]) {
            if (timer.at <= now) {
                timers.delete(id);
                timer.callback();
            }
        }
        await settle();
    }

    return {
        exports: module.namespace, window, document, navigator, locks, timers, storage, settle, advance,
        /** @returns {number} Total acquisition requests. */
        requests: () => requests,
        /** @param {boolean} value Whether acquisitions should fail. */
        setFailure(value) {
            fail = value;
        },
        /** @param {Promise<void>} value Pending acquisition gate. */
        defer(value) {
            deferred = value;
        }
    };
}

test('absolute deadline expires, stops retries, and cancellation reacquires', async () => {
    /** Isolated acquisition environment. */
    const env = await environment('wake-controller.js');
    /** Actual document statuses. */
    const states = [];
    /** Deadline refresh counter. */
    let expired = 0;
    /** Controller under test. */
    const controller = env.exports.createWakeController(state => states.push(state), () => {
        expired += 1;
    });
    controller.setDeadline(2000);
    controller.start();
    await env.settle();
    assert.equal(states.at(-1), 'active');
    await env.advance(1000);
    assert.equal(states.at(-1), 'ended');
    assert.equal(env.locks[0].released, true);
    assert.ok(expired > 0);
    await env.advance(5000);
    assert.equal(env.requests(), 1);
    controller.setDeadline(null);
    await env.settle();
    assert.equal(states.at(-1), 'active');
    assert.equal(env.requests(), 2);
});

test('hidden document releases and restores; browser releases retry', async () => {
    /** Independent document runtime. */
    const env = await environment('wake-controller.js');
    /** State transitions. */
    const states = [];
    /** Document controller. */
    const controller = env.exports.createWakeController(state => states.push(state), () => {
    });
    controller.start();
    await env.settle();
    env.document.visibilityState = 'hidden';
    env.document.dispatchEvent(new Event('visibilitychange'));
    await env.settle();
    assert.equal(states.at(-1), 'hidden');
    assert.equal(env.locks[0].released, true);
    env.document.visibilityState = 'visible';
    env.document.dispatchEvent(new Event('visibilitychange'));
    await env.settle();
    assert.equal(states.at(-1), 'active');
    await env.locks.at(-1).release();
    assert.equal(states.at(-1), 'waiting');
    await env.advance(1000);
    assert.equal(states.at(-1), 'active');
});

test('rejects stale in-flight locks and never retries after expiry', async () => {
    /** Runtime with an acquisition held in flight. */
    const env = await environment('wake-controller.js');
    /** Resolve the pending browser request. */
    let resolve;
    env.defer(new Promise(done => {
        resolve = done;
    }));
    /** Observable state transitions. */
    const states = [];
    /** Controller with a short absolute deadline. */
    const controller = env.exports.createWakeController(state => states.push(state), () => {
    });
    controller.setDeadline(1500);
    controller.start();
    await env.settle();
    await env.advance(500);
    resolve();
    await env.settle();
    assert.equal(env.locks[0].released, true);
    assert.equal(states.at(-1), 'ended');
    assert.equal(env.timers.size, 0);
});

test('unsupported and system-denied locks retain readable states', async () => {
    /** Runtime without API support. */
    const unsupported = await environment('wake-controller.js');
    delete unsupported.navigator.wakeLock;
    /** Unsupported state history. */
    const states = [];
    unsupported.exports.createWakeController(state => states.push(state), () => {
    }).start();
    await unsupported.settle();
    assert.equal(states.at(-1), 'unsupported');
    /** Runtime modeling a system denial. */
    const denied = await environment('wake-controller.js');
    denied.setFailure(true);
    denied.exports.createWakeController(state => states.push(state), () => {
    }).start();
    await denied.settle();
    assert.equal(states.at(-1), 'error');
    assert.equal(denied.timers.size, 1);
});

test('documents maintain independent lock states and stop at the same shared deadline', async () => {
    /** Original full-page runtime. */
    const full = await environment('wake-controller.js');
    /** Mini document with its own independent browser lock. */
    const mini = await environment('wake-controller.js');
    /** Full-page state history. */
    const fullStates = [];
    /** Mini-page state history. */
    const miniStates = [];
    /** Full-page controller. */
    const fullController = full.exports.createWakeController(state => fullStates.push(state), () => {
    });
    /** Mini-page controller. */
    const miniController = mini.exports.createWakeController(state => miniStates.push(state), () => {
    });
    fullController.setDeadline(2000);
    miniController.setDeadline(2000);
    fullController.start();
    miniController.start();
    await Promise.all([full.settle(), mini.settle()]);
    full.document.visibilityState = 'hidden';
    full.document.dispatchEvent(new Event('visibilitychange'));
    await full.settle();
    assert.equal(fullStates.at(-1), 'hidden');
    assert.equal(miniStates.at(-1), 'active');
    assert.equal(mini.locks[0].released, false);
    await Promise.all([full.advance(1000), mini.advance(1000)]);
    assert.equal(fullStates.at(-1), 'ended');
    assert.equal(miniStates.at(-1), 'ended');
    assert.equal(mini.locks[0].released, true);
});

test('shared settings restore exact deadlines and synchronize cancellation through storage', async () => {
    /** Shared same-origin persistence. */
    const storage = new Map();
    /** Original full page session. */
    const full = await environment('session.js', { storage });
    /** Original session operations. */
    const session = full.exports.createSession();
    session.apply({ deadline: 61000, duration: { hours: 0, minutes: 1 } });
    /** Mini window loaded later with the same URL identity. */
    const mini = await environment('session.js', { storage, url: full.window.location.href, now: 30000 });
    /** Independently initialized mini session. */
    const miniSession = mini.exports.createSession();
    assert.equal(miniSession.getSettings().deadline, 61000);
    full.window.dispatchEvent(new Event('pagehide'));
    assert.equal(miniSession.getSettings().deadline, 61000);
    session.apply({ deadline: null, duration: null });
    /** Browser storage event notifying the mini document. */
    const changed = new Event('storage');
    changed.key = 'screen-caffeine:session:' + session.id;
    mini.window.dispatchEvent(changed);
    assert.equal(miniSession.getSettings().deadline, null);
    assert.throws(() => session.apply({ deadline: 123, duration: { hours: 0, minutes: 0 } }), /Invalid/);
});

test('a done signal stops the lock without retries, wins over expiry, and clearing it reacquires', async () => {
    /** Isolated acquisition environment. */
    const env = await environment('wake-controller.js');
    /** Actual document statuses. */
    const states = [];
    /** Controller under test. */
    const controller = env.exports.createWakeController(state => states.push(state), () => {
    });
    controller.setDeadline(5000);
    controller.start();
    await env.settle();
    assert.equal(states.at(-1), 'active');
    controller.setDone(true);
    await env.settle();
    assert.equal(states.at(-1), 'done');
    assert.equal(env.locks[0].released, true);
    await env.advance(10000);
    assert.equal(states.at(-1), 'done');
    assert.equal(env.requests(), 1);
    env.document.visibilityState = 'hidden';
    env.document.dispatchEvent(new Event('visibilitychange'));
    env.document.visibilityState = 'visible';
    env.document.dispatchEvent(new Event('visibilitychange'));
    await env.settle();
    assert.equal(states.at(-1), 'done');
    assert.equal(env.requests(), 1);
    controller.setDeadline(null);
    controller.setDone(false);
    await env.settle();
    assert.equal(states.at(-1), 'active');
    assert.equal(env.requests(), 2);
});

test('done set before start never acquires', async () => {
    /** Isolated acquisition environment. */
    const env = await environment('wake-controller.js');
    /** Actual document statuses. */
    const states = [];
    /** Controller under test. */
    const controller = env.exports.createWakeController(state => states.push(state), () => {
    });
    controller.setDone(true);
    controller.start();
    await env.settle();
    assert.equal(states.at(-1), 'done');
    assert.equal(env.requests(), 0);
});

test('session settings accept optional done fields and reject malformed ones', async () => {
    /** Shared same-origin persistence. */
    const storage = new Map();
    /** Session runtime. */
    const env = await environment('session.js', { storage });
    /** Session under test. */
    const session = env.exports.createSession();
    session.apply({ deadline: null, duration: null, done: true, resumedAt: 42 });
    assert.equal(session.getSettings().done, true);
    assert.equal(session.getSettings().resumedAt, 42);
    session.apply({ deadline: 61000, duration: { hours: 0, minutes: 1 }, done: false, resumedAt: null });
    assert.equal(session.getSettings().done, false);
    assert.throws(() => session.apply({ deadline: null, duration: null, done: 'yes' }), /Invalid/);
    assert.throws(() => session.apply({ deadline: null, duration: null, resumedAt: 1.5 }), /Invalid/);
    // Settings stored before this feature have neither field and stay valid.
    storage.set('screen-caffeine:session:' + session.id, JSON.stringify({ deadline: null, duration: null }));
    /** Later window of the same session. */
    const later = await environment('session.js', { storage, url: env.window.location.href });
    assert.equal(later.exports.createSession().getSettings().done, undefined);
});

/** Fake `EventSource` recording every stream the module opens. */
class FakeEventSource extends EventTarget {
    /** Streams opened during the current test. */
    static opened = [];

    /** @param {string} url Stream address. */
    constructor(url) {
        super();
        this.url = url;
        this.readyState = 0;
        this.closed = false;
        FakeEventSource.opened.push(this);
    }

    /** Close the stream. */
    close() {
        this.closed = true;
        this.readyState = 2;
    }

    /**
     * Deliver a server event.
     * @param {string} type Event name.
     * @param {object} data JSON payload.
     */
    emit(type, data) {
        /** Message event with string data, as browsers deliver it. */
        const event = new Event(type);
        event.data = JSON.stringify(data);
        this.dispatchEvent(event);
    }
}

/**
 * Minimal shared session for the done-signal module.
 * @param {object} [initial] Starting settings.
 * @returns {{getSettings: Function, apply: Function, subscribe: Function, applied: object[]}} Fake session.
 */
function fakeSession(initial = { deadline: null, duration: null }) {
    /** Current settings. */
    let settings = structuredClone(initial);
    /** Subscribers. */
    const listeners = [];
    /** Every applied snapshot. */
    const applied = [];
    return {
        applied,
        getSettings: () => structuredClone(settings),
        /** @param {object} next Applied settings. */
        apply(next) {
            settings = structuredClone(next);
            applied.push(settings);
            listeners.forEach(listener => listener(settings));
        },
        /** @param {Function} listener Settings callback. */
        subscribe(listener) {
            listeners.push(listener);
            listener(settings);
        }
    };
}

test('normalizeServerUrl accepts http(s) bases and rejects everything else', async () => {
    /** Done-signal runtime. */
    const env = await environment('done-signal.js');
    /** Normalizer under test. */
    const { normalizeServerUrl } = env.exports;
    assert.equal(normalizeServerUrl(''), '');
    assert.equal(normalizeServerUrl('   '), '');
    assert.equal(normalizeServerUrl('http://localhost:8787'), 'http://localhost:8787');
    assert.equal(normalizeServerUrl(' http://localhost:8787/ '), 'http://localhost:8787');
    assert.equal(normalizeServerUrl('https://example.test/nightcap/'), 'https://example.test/nightcap');
    // A pasted full stream address is not doubled.
    assert.equal(normalizeServerUrl('http://localhost:8787/events'), 'http://localhost:8787');
    assert.equal(normalizeServerUrl('http://localhost:8787/events/'), 'http://localhost:8787');
    assert.equal(normalizeServerUrl('https://example.test/nightcap/events'), 'https://example.test/nightcap');
    assert.equal(normalizeServerUrl('http://localhost:8787/myevents'), 'http://localhost:8787/myevents');
    assert.equal(normalizeServerUrl('localhost:8787'), null);
    assert.equal(normalizeServerUrl('ftp://localhost'), null);
    assert.equal(normalizeServerUrl('http://localhost:8787/?a=1'), null);
    assert.equal(normalizeServerUrl('http://user:pw@localhost:8787'), null);
    assert.equal(normalizeServerUrl('not a url'), null);
});

test('done signal: off by default, applies a new signal once, ignores a handled one after resuming', async () => {
    FakeEventSource.opened = [];
    /** Shared same-origin persistence. */
    const storage = new Map();
    /** Done-signal runtime with EventSource. */
    const env = await environment('done-signal.js', { storage, globals: { EventSource: FakeEventSource } });
    /** Session shared with the listener. */
    const session = fakeSession();
    /** Listener under test. */
    const signal = env.exports.setupDoneSignal(session);
    assert.equal(FakeEventSource.opened.length, 0);

    storage.set(env.exports.SIGNAL_KEY, 'http://localhost:8787');
    signal.sync();
    assert.equal(FakeEventSource.opened.length, 1);
    /** First stream. */
    const first = FakeEventSource.opened[0];
    assert.equal(first.url, 'http://localhost:8787/events');
    first.emit('status', { done: false });
    assert.equal(session.applied.length, 0);
    // The page started at 1000: a job that finished earlier (a server still holding
    // yesterday's state) does not stop a fresh page.
    first.emit('done', { done: true, at: 400 });
    assert.equal(session.applied.length, 0);
    // A job that finished after the page started, even before it connected, does.
    first.emit('done', { done: true, at: 1000 });
    assert.deepEqual(session.applied.at(-1), { deadline: null, duration: null, done: true });
    assert.equal(first.closed, true);

    // Resuming reconnects; the server replays the handled signal, which must not stop again.
    session.apply({ deadline: null, duration: null, done: false, resumedAt: 3000 });
    assert.equal(FakeEventSource.opened.length, 2);
    /** Stream after resuming. */
    const second = FakeEventSource.opened[1];
    second.emit('done', { done: true, at: 1000 });
    assert.equal(session.getSettings().done, false);
    second.emit('done', { done: true, at: 3500 });
    assert.equal(session.getSettings().done, true);
    assert.equal(second.closed, true);
});

test('done signal without `at` always counts', async () => {
    FakeEventSource.opened = [];
    /** Done-signal runtime with EventSource and a configured server. */
    const env = await environment('done-signal.js', {
        storage: new Map([['screen-caffeine-done-signal', 'http://localhost:8787']]),
        globals: { EventSource: FakeEventSource }
    });
    /** Session shared with the listener. */
    const session = fakeSession({ deadline: null, duration: null, resumedAt: 99999 });
    env.exports.setupDoneSignal(session);
    FakeEventSource.opened[0].emit('done', { done: true });
    assert.equal(session.getSettings().done, true);
});

test('done signal: a stream the browser closes stays closed; changing the server reconnects', async () => {
    FakeEventSource.opened = [];
    /** Shared same-origin persistence. */
    const storage = new Map([['screen-caffeine-done-signal', 'http://localhost:8787']]);
    /** Done-signal runtime with EventSource. */
    const env = await environment('done-signal.js', { storage, globals: { EventSource: FakeEventSource } });
    /** Listener under test. */
    const signal = env.exports.setupDoneSignal(fakeSession());
    assert.equal(FakeEventSource.opened.length, 1);
    /** Stream rejected by the browser. */
    const rejected = FakeEventSource.opened[0];
    rejected.readyState = 2;
    rejected.dispatchEvent(new Event('error'));
    signal.sync();
    assert.equal(FakeEventSource.opened.length, 1);

    storage.set(env.exports.SIGNAL_KEY, 'http://127.0.0.1:9000');
    /** Storage event from another window. */
    const changed = new Event('storage');
    changed.key = env.exports.SIGNAL_KEY;
    env.window.dispatchEvent(changed);
    assert.equal(FakeEventSource.opened.length, 2);
    assert.equal(FakeEventSource.opened[1].url, 'http://127.0.0.1:9000/events');

    storage.delete(env.exports.SIGNAL_KEY);
    env.window.dispatchEvent(changed);
    assert.equal(FakeEventSource.opened[1].closed, true);
    assert.equal(FakeEventSource.opened.length, 2);
});

test('done signal reports connection states and retries a failed address only when saved again', async () => {
    FakeEventSource.opened = [];
    /** Shared same-origin persistence. */
    const storage = new Map();
    /** Done-signal runtime with EventSource. */
    const env = await environment('done-signal.js', { storage, globals: { EventSource: FakeEventSource } });
    /** Reported states. */
    const states = [];
    /** Session shared with the listener. */
    const session = fakeSession();
    /** Listener under test. */
    const signal = env.exports.setupDoneSignal(session, state => states.push(state));
    assert.deepEqual(states, ['off']);

    storage.set(env.exports.SIGNAL_KEY, 'http://localhost:8787');
    signal.sync(true);
    assert.equal(states.at(-1), 'connecting');
    /** Live stream. */
    const live = FakeEventSource.opened[0];
    live.dispatchEvent(new Event('open'));
    assert.equal(states.at(-1), 'connected');
    // A network error: the browser keeps reconnecting by itself.
    live.readyState = 0;
    live.dispatchEvent(new Event('error'));
    assert.equal(states.at(-1), 'connecting');
    // Closed for good.
    live.readyState = 2;
    live.dispatchEvent(new Event('error'));
    assert.equal(states.at(-1), 'failed');
    signal.sync();
    assert.equal(FakeEventSource.opened.length, 1);
    signal.sync(true);
    assert.equal(FakeEventSource.opened.length, 2);
    assert.equal(states.at(-1), 'connecting');

    FakeEventSource.opened[1].emit('done', { done: true, at: 5000 });
    assert.equal(states.at(-1), 'idle');
    storage.delete(env.exports.SIGNAL_KEY);
    signal.sync(true);
    assert.equal(states.at(-1), 'off');
});

test('done signal: no EventSource support means no listening and no errors', async () => {
    /** Runtime without EventSource. */
    const env = await environment('done-signal.js', {
        storage: new Map([['screen-caffeine-done-signal', 'http://localhost:8787']])
    });
    /** Session shared with the listener. */
    const session = fakeSession();
    env.exports.setupDoneSignal(session).sync();
    assert.equal(session.applied.length, 0);
});

test('signal field saves valid addresses, marks invalid ones, and clears with an empty value', async () => {
    /** Shared same-origin persistence. */
    const storage = new Map([['screen-caffeine-done-signal', 'http://localhost:8787']]);
    /** Done-signal runtime. */
    const env = await environment('done-signal.js', { storage });
    /** Fake address field. */
    const field = new EventTarget();
    field.value = '';
    field.attributes = {};
    field.setAttribute = (name, value) => {
        field.attributes[name] = value;
    };
    env.document.getElementById = id => id === 'signal-url' ? field : null;
    /** Saved-change notifications. */
    let saved = 0;
    /** Latest invalid report. */
    let invalid = null;
    env.exports.setupSignalField(() => {
        saved += 1;
    }, value => {
        invalid = value;
    });
    assert.equal(field.value, 'http://localhost:8787');

    field.value = 'localhost:9000';
    field.dispatchEvent(new Event('change'));
    assert.equal(field.attributes['aria-invalid'], 'true');
    assert.equal(invalid, true);
    assert.equal(storage.get(env.exports.SIGNAL_KEY), 'http://localhost:8787');
    assert.equal(saved, 0);

    field.value = 'http://localhost:9000/';
    field.dispatchEvent(new Event('change'));
    assert.equal(field.attributes['aria-invalid'], 'false');
    assert.equal(invalid, false);
    assert.equal(field.value, 'http://localhost:9000');
    assert.equal(storage.get(env.exports.SIGNAL_KEY), 'http://localhost:9000');
    assert.equal(saved, 1);

    field.value = '';
    field.dispatchEvent(new Event('change'));
    assert.equal(storage.has(env.exports.SIGNAL_KEY), false);
    assert.equal(saved, 2);
});

/**
 * Build the page elements used by setupMiniButton.
 * @param {object} env Navigation runtime.
 * @returns {{button: EventTarget, link: EventTarget, notice: {hidden: boolean}, hint: {hidden: boolean},
 *     pipHint: {hidden: boolean}, visibleHint: {hidden: boolean}}} Fake elements.
 */
function miniElements(env) {
    /** Button event target. */
    const button = new EventTarget();
    /** Inline text link with the same action. */
    const link = new EventTarget();
    /** Popup failure feedback. */
    const notice = { hidden: true };
    /** Close hint. */
    const hint = { hidden: true };
    /** Keep-this-page hint for Picture-in-Picture. */
    const pipHint = { hidden: true };
    /** Keep-this-page-visible instruction. */
    const visibleHint = { hidden: false };
    env.document.getElementById = id => ({
        'open-mini': button, 'open-mini-link': link, 'popup-notice': notice, 'close-hint': hint,
        'pip-hint': pipHint, 'visible-hint': visibleHint
    })[id];
    return { button, link, notice, hint, pipHint, visibleHint };
}

/**
 * Give a navigation runtime a working Document Picture-in-Picture API.
 * @param {object} env Navigation runtime.
 * @param {Function} [requestWindow] Replacement for `requestWindow`.
 * @returns {{calls: object[], windows: object[]}} Requested sizes and created windows.
 */
function enablePip(env, requestWindow) {
    /** Requested window options. */
    const calls = [];
    /** Created fake PiP windows. */
    const windows = [];
    env.window.isSecureContext = true;
    env.window.top = env.window;
    env.window.documentPictureInPicture = {
        requestWindow: requestWindow ?? (async options => {
            calls.push(options);
            /** Fake PiP window with a minimal document. */
            const pip = new EventTarget();
            /** Elements appended to the PiP body. */
            pip.appended = [];
            pip.closed = false;
            pip.close = () => {
                pip.closed = true;
            };
            pip.document = {
                documentElement: { style: {} },
                body: { style: {}, append: element => pip.appended.push(element) },
                createElement: tag => ({ tag, style: {} })
            };
            windows.push(pip);
            return pip;
        })
    };
    return { calls, windows };
}

test('supportsDocumentPip requires the API, a secure context, a top-level document, and no errors', async () => {
    /** Navigation runtime. */
    const env = await environment('window-navigation.js');
    /** @returns {boolean} Current support verdict. */
    const supported = () => env.exports.supportsDocumentPip();
    assert.equal(supported(), false);
    enablePip(env);
    assert.equal(supported(), true);
    env.window.isSecureContext = false;
    assert.equal(supported(), false);
    env.window.isSecureContext = true;
    env.window.top = {};
    assert.equal(supported(), false);
    env.window.top = env.window;
    env.window.documentPictureInPicture = { requestWindow: 'nope' };
    assert.equal(supported(), false);
    Object.defineProperty(env.window, 'documentPictureInPicture', {
        get() {
            throw new Error('blocked');
        }
    });
    assert.equal(supported(), false);
});

test('mini button prefers Picture-in-Picture with the pip mini page and keeps one window', async () => {
    /** Navigation runtime. */
    const env = await environment('window-navigation.js');
    /** Fake page elements. */
    const { button, notice, hint, pipHint, visibleHint } = miniElements(env);
    /** Fake PiP API. */
    const pip = enablePip(env);
    /** Popup calls, which must not happen. */
    let popups = 0;
    env.window.open = () => {
        popups += 1;
        return null;
    };
    /** Reported mini window kinds. */
    const kinds = [];
    env.exports.setupMiniButton({ id: 'example' }, kind => kinds.push(kind));
    button.dispatchEvent(new Event('click'));
    await env.settle();
    assert.equal(popups, 0);
    assert.equal(pip.calls.length, 1);
    assert.equal(pip.calls[0].width, 280);
    assert.equal(pip.calls[0].height, 240);
    /** Frame placed in the PiP window. */
    const frame = pip.windows[0].appended[0];
    assert.equal(frame.tag, 'iframe');
    assert.match(frame.src, /mini.html\?session=example&pip=$/);
    assert.equal(pipHint.hidden, false);
    assert.equal(visibleHint.hidden, true);
    assert.equal(hint.hidden, true);
    assert.equal(notice.hidden, true);
    button.dispatchEvent(new Event('click'));
    await env.settle();
    assert.equal(pip.calls.length, 1);
    pip.windows[0].dispatchEvent(new Event('pagehide'));
    assert.equal(pipHint.hidden, true);
    assert.equal(visibleHint.hidden, false);
    assert.deepEqual(kinds, ['pip', null]);
    button.dispatchEvent(new Event('click'));
    await env.settle();
    assert.equal(pip.calls.length, 2);
});

test('Picture-in-Picture failures fall back to the popup, then to the blocked notice', async () => {
    /** Navigation runtime. */
    const env = await environment('window-navigation.js');
    /** Fake page elements. */
    const { button, notice, hint, pipHint } = miniElements(env);
    enablePip(env, async () => {
        /** Rejection for a missing user gesture. */
        const error = new Error('No user activation');
        error.name = 'NotAllowedError';
        throw error;
    });
    /** Popup open calls. */
    const calls = [];
    env.window.open = (...args) => {
        calls.push(args);
        return { closed: false, focus() {
        } };
    };
    /** Reported mini window kinds. */
    const kinds = [];
    env.exports.setupMiniButton({ id: 'example' }, kind => kinds.push(kind));
    button.dispatchEvent(new Event('click'));
    await env.settle();
    assert.equal(calls.length, 1);
    assert.equal(calls[0][2], 'popup,width=280,height=240,left=0,top=99999');
    assert.equal(hint.hidden, false);
    assert.equal(pipHint.hidden, true);
    assert.deepEqual(kinds, ['popup']);

    /** Runtime whose fallback popup is blocked after the failed request. */
    const blocked = await environment('window-navigation.js');
    /** Fake page elements. */
    const second = miniElements(blocked);
    enablePip(blocked, async () => {
        throw new Error('Disabled by policy');
    });
    blocked.window.open = () => null;
    /** Reported mini window kinds when nothing opens. */
    const blockedKinds = [];
    blocked.exports.setupMiniButton({ id: 'example' }, kind => blockedKinds.push(kind));
    second.button.dispatchEvent(new Event('click'));
    await blocked.settle();
    assert.equal(second.notice.hidden, false);
    assert.equal(second.hint.hidden, true);
    assert.equal(second.pipHint.hidden, true);
    assert.deepEqual(blockedKinds, [null]);
});

test('inline mini link opens the popup; the visible instruction hides until the popup closes', async () => {
    /** Navigation runtime without Picture-in-Picture. */
    const env = await environment('window-navigation.js');
    /** Fake page elements. */
    const { link, hint, visibleHint } = miniElements(env);
    /** Popup opened by the link. */
    const popup = { closed: false, focus() {
    } };
    /** Popup open calls. */
    let popups = 0;
    env.window.open = () => {
        popups += 1;
        return popup;
    };
    /** Reported mini window kinds. */
    const kinds = [];
    env.exports.setupMiniButton({ id: 'example' }, kind => kinds.push(kind));
    link.dispatchEvent(new Event('click'));
    await env.settle();
    assert.equal(popups, 1);
    assert.equal(hint.hidden, false);
    assert.equal(visibleHint.hidden, true);
    popup.closed = true;
    await env.advance(1000);
    assert.equal(hint.hidden, true);
    assert.deepEqual(kinds, ['popup', null]);
    assert.equal(visibleHint.hidden, false);
});

test('a half-built Picture-in-Picture window is closed before falling back', async () => {
    /** Navigation runtime. */
    const env = await environment('window-navigation.js');
    /** Fake page elements. */
    const { button, hint } = miniElements(env);
    /** Fake PiP API. */
    const pip = enablePip(env);
    /** Working request whose window rejects the frame. */
    const request = env.window.documentPictureInPicture.requestWindow;
    env.window.documentPictureInPicture.requestWindow = async options => {
        /** Window returned by the working mock. */
        const created = await request(options);
        created.document.body.append = () => {
            throw new Error('append failed');
        };
        return created;
    };
    env.window.open = () => ({ closed: false, focus() {
    } });
    env.exports.setupMiniButton({ id: 'example' });
    button.dispatchEvent(new Event('click'));
    await env.settle();
    assert.equal(pip.windows[0].closed, true);
    assert.equal(hint.hidden, false);
});

test('?popup auto-open never tries Picture-in-Picture; pip param marks the PiP mini page', async () => {
    /** Runtime loaded with an auto-open request. */
    const env = await environment('window-navigation.js', { url: 'https://example.test/app/?popup' });
    miniElements(env);
    /** Fake PiP API. */
    const pip = enablePip(env);
    /** Popup open calls. */
    let popups = 0;
    env.window.open = () => {
        popups += 1;
        return { closed: false, focus() {
        } };
    };
    env.exports.setupMiniButton({ id: 'example' });
    await env.settle();
    assert.equal(popups, 1);
    assert.equal(pip.calls.length, 0);
    assert.equal(env.exports.isPipMini('https://example.test/app/mini.html?session=x&pip'), true);
    assert.equal(env.exports.isPipMini('https://example.test/app/mini.html?session=x'), false);
});

test('popup param: presence requests auto-open regardless of value', async () => {
    /** Navigation runtime. */
    const env = await environment('window-navigation.js');
    /** @param {string} query Query string. @returns {boolean} Parsed request. */
    const parse = query => env.exports.isPopupRequested('https://example.test/app/' + query);
    assert.equal(parse(''), false);
    assert.equal(parse('?session=x'), false);
    assert.equal(parse('?popup'), true);
    assert.equal(parse('?popup='), true);
    assert.equal(parse('?popup=anything'), true);
});

test('?popup auto-opens at bottom-left via clamped coordinates; blocked auto-open shows notice only', async () => {
    /** Runtime loaded with an auto-open request. */
    const env = await environment('window-navigation.js', { url: 'https://example.test/app/?popup' });
    /** Fake page elements. */
    const { notice, hint } = miniElements(env);
    /** Captured open calls. */
    const calls = [];
    env.window.open = (...args) => {
        calls.push(args);
        return { closed: false, focus() {
        } };
    };
    env.exports.setupMiniButton({ id: 'example' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0][2], 'popup,width=280,height=240,left=0,top=99999');
    assert.equal(hint.hidden, false);
    assert.equal(notice.hidden, true);

    /** Runtime where the popup blocker rejects the automatic open. */
    const blocked = await environment('window-navigation.js', { url: 'https://example.test/app/?popup' });
    /** Fake page elements. */
    const second = miniElements(blocked);
    blocked.window.open = () => null;
    blocked.exports.setupMiniButton({ id: 'example' });
    assert.equal(second.notice.hidden, false);
    assert.equal(second.hint.hidden, true);
});

test('popup button reuses window, shows close hint, and displays blockers without touching session settings', async () => {
    /** Navigation runtime. */
    const env = await environment('window-navigation.js');
    /** Fake page elements. */
    const { button, notice, hint } = miniElements(env);
    /** Captured open calls and focus count. */
    const calls = [];
    /** Reusable mini window. */
    const popup = {
        closed: false,
        /** Model a focusable browser window. */
        focus() {
        }
    };
    env.window.open = (...args) => {
        calls.push(args);
        return popup;
    };
    env.exports.setupMiniButton({ id: 'example' });
    assert.equal(calls.length, 0);
    assert.equal(hint.hidden, true);
    button.dispatchEvent(new Event('click'));
    button.dispatchEvent(new Event('click'));
    assert.equal(calls.length, 1);
    assert.match(calls[0][0].href, /mini.html\?session=example$/);
    assert.equal(calls[0][2], 'popup,width=280,height=240,left=0,top=99999');
    assert.equal(hint.hidden, false);
    popup.closed = true;
    await env.advance(1000);
    assert.equal(hint.hidden, true);
    env.window.open = () => null;
    button.dispatchEvent(new Event('click'));
    assert.equal(notice.hidden, false);
    assert.equal(hint.hidden, true);
});

test('return link focuses a matching opener and falls back after closure', async () => {
    /** Mini navigation runtime. */
    const env = await environment('window-navigation.js');
    /** Native link event target. */
    const link = new EventTarget();
    env.document.getElementById = () => link;
    /** Focus calls to original full page. */
    let focused = 0;
    env.window.opener = {
        closed: false,
        location: { origin: 'https://example.test', href: 'https://example.test/app/?session=example' },
        /** Count focus requests to the original full page. */
        focus() {
            focused += 1;
        }
    };
    env.window.location.origin = 'https://example.test';
    env.exports.setupFullPageLink({ id: 'example' });
    /** Cancelable click intercepted for a valid opener. */
    const first = new Event('click', { cancelable: true });
    link.dispatchEvent(first);
    assert.equal(first.defaultPrevented, true);
    assert.equal(focused, 1);
    env.window.opener.closed = true;
    /** Native fallback click opens the session-preserving URL. */
    const fallback = new Event('click', { cancelable: true });
    link.dispatchEvent(fallback);
    assert.equal(fallback.defaultPrevented, false);
    assert.match(link.href, /index.html\?session=example$/);
});

test('return link inside the Picture-in-Picture frame focuses the page owning that window', async () => {
    /** Mini navigation runtime running in an iframe. */
    const env = await environment('window-navigation.js');
    /** Native link event target. */
    const link = new EventTarget();
    env.document.getElementById = () => link;
    /** Focus calls to the original full page. */
    let focused = 0;
    env.window.opener = null;
    env.window.top = {
        opener: {
            closed: false,
            location: { origin: 'https://example.test', href: 'https://example.test/app/?session=example' },
            /** Count focus requests to the original full page. */
            focus() {
                focused += 1;
            }
        }
    };
    env.window.location.origin = 'https://example.test';
    env.exports.setupFullPageLink({ id: 'example' });
    /** Cancelable click intercepted for the PiP owner. */
    const click = new Event('click', { cancelable: true });
    link.dispatchEvent(click);
    assert.equal(click.defaultPrevented, true);
    assert.equal(focused, 1);
});

test('pickLocale: stored choice, then first supported browser language, else en', async () => {
    /** i18n runtime. */
    const env = await environment('i18n.js');
    /** Locale chooser under test. */
    const { pickLocale } = env.exports;
    assert.equal(pickLocale(['zh-TW']), 'zh');
    assert.equal(pickLocale(['zh-CN']), 'zh');
    assert.equal(pickLocale(['zh']), 'zh');
    assert.equal(pickLocale(['zh-Hant-HK']), 'zh');
    assert.equal(pickLocale(['fr', 'zh-TW', 'en']), 'zh');
    assert.equal(pickLocale(['en-GB', 'zh-TW']), 'en');
    assert.equal(pickLocale(['fr']), 'en');
    assert.equal(pickLocale([]), 'en');
    assert.equal(pickLocale(['en-US'], 'zh'), 'zh');
    assert.equal(pickLocale(['zh-TW'], 'de'), 'zh');
    assert.equal(pickLocale(['zh-TW'], null), 'zh');
});

test('localeUrl keeps query and hash from root, subpaths, and locale folders', async () => {
    /** i18n runtime. */
    const env = await environment('i18n.js');
    /** URL builder under test. */
    const { localeUrl } = env.exports;
    assert.equal(localeUrl('https://example.test/', 'zh'), 'https://example.test/zh/');
    assert.equal(localeUrl('https://example.test/index.html?popup&session=x#a', 'en'),
        'https://example.test/en/?popup&session=x#a');
    assert.equal(localeUrl('https://example.test/app/mini.html?session=x', 'zh', 'mini.html'),
        'https://example.test/app/zh/mini.html?session=x');
    assert.equal(localeUrl('https://example.test/app/en/?session=x', 'zh'),
        'https://example.test/app/zh/?session=x');
    assert.equal(localeUrl('https://example.test/app/zh/index.html', 'en'), 'https://example.test/app/en/');
});

test('t() follows the document language, interpolates, and falls back to English', async () => {
    /** i18n runtime. */
    const env = await environment('i18n.js');
    env.document.documentElement = { lang: 'en' };
    assert.equal(env.exports.t('timer.endsAt', { time: '9:00' }), 'Awake until 9:00');
    assert.equal(env.exports.t('remaining.hours', { h: 2, m: 5 }), '2h 5m remaining');
    env.document.documentElement.lang = 'fr';
    assert.equal(env.exports.t('status.active'), 'Screen caffeinated');
    env.document.documentElement.lang = 'zh-Hant-TW';
    assert.equal(env.exports.t('timer.endsAt', { time: '9:00' }),
        env.exports.messages.zh['timer.endsAt'].replace('{time}', '9:00'));
});

test('every English message has a zh-TW translation with the same placeholders', async () => {
    /** i18n runtime. */
    const env = await environment('i18n.js');
    /** Dictionaries under test. */
    const { en, zh } = env.exports.messages;
    /** @param {string} text Template. @returns {string[]} Sorted placeholder names. */
    const names = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
    assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
    for (const key of Object.keys(en)) {
        assert.deepEqual(names(zh[key]), names(en[key]), key);
    }
});

test('locale pages keep the same element ids', () => {
    for (const page of ['index.html', 'mini.html']) {
        /** @param {string} locale Folder. @returns {string[]} Sorted ids in that page. */
        const ids = locale => [...readFileSync(new URL(`../${locale}/${page}`, import.meta.url), 'utf8')
            .matchAll(/\sid="([^"]+)"/g)].map(match => match[1]).sort();
        assert.deepEqual(ids('zh'), ids('en'), page);
    }
});
