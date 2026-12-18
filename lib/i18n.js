/** Supported locale folders. */
export const LOCALES = ['en', 'zh'];
/** Locale used when nothing else matches. */
export const DEFAULT_LOCALE = 'en';
/** localStorage key holding the locale chosen with the language link. */
export const STORAGE_KEY = 'screen-caffeine-locale';

/** Strings rendered by scripts; static page text lives in each locale's HTML. */
export const messages = {
    en: {
        'title.visible': 'Screen Caffeine',
        'title.hidden': 'Wake Lock inactive — Screen Caffeine',
        'status.active': 'Screen caffeinated',
        'status.requesting': 'Starting…',
        'status.waiting': 'Retrying…',
        'status.hidden': 'Paused',
        'status.ended': 'Timer ended',
        'status.done': 'Job done — screen can sleep',
        'status.error': 'Unable to keep screen awake',
        'status.unsupported': 'Wake lock unavailable',
        'status.pip': 'Mini window on top',
        'status.popup': 'Mini window running',
        'timer.noLimit': 'No time limit',
        'timer.ended': 'Timer ended',
        'timer.endsAt': 'Awake until {time}',
        'timer.done': 'Stopped by the done signal',
        'signal.connecting': 'Connecting…',
        'signal.connected': 'Connected',
        'signal.failed': 'Cannot connect',
        'signal.invalid': 'Enter an address starting with http:// or https://',
        'error.range': 'Use whole hours (0–168) and minutes (0–59).',
        'error.min': 'Set at least one minute.',
        'pending.noLimit': 'Press ✓ to start the timer.',
        'pending.changes': 'Changes not applied.',
        'remaining.hours': '{h}h {m}m remaining',
        'remaining.minutes': '{m}m {s}s remaining'
    },
    zh: {
        'title.visible': '請螢幕喝咖啡',
        'title.hidden': '螢幕喚醒未啟用 — 請螢幕喝咖啡',
        'status.active': '螢幕保持喚醒中',
        'status.requesting': '啟動中…',
        'status.waiting': '重試中…',
        'status.hidden': '已暫停',
        'status.ended': '計時結束',
        'status.done': '工作已完成，螢幕可以休眠了',
        'status.error': '無法讓螢幕保持喚醒',
        'status.unsupported': '螢幕喚醒功能無法使用',
        'status.pip': '小視窗已置頂',
        'status.popup': '小視窗執行中',
        'timer.noLimit': '沒有時間限制',
        'timer.ended': '計時結束',
        'timer.endsAt': '保持喚醒到 {time}',
        'timer.done': '已依完成訊號停止',
        'signal.connecting': '連線中…',
        'signal.connected': '已連線',
        'signal.failed': '無法連線',
        'signal.invalid': '請輸入 http:// 或 https:// 開頭的位址',
        'error.range': '小時請填 0–168 的整數，分鐘請填 0–59 的整數。',
        'error.min': '請至少設定一分鐘。',
        'pending.noLimit': '按 ✓ 才會開始計時。',
        'pending.changes': '變更尚未套用。',
        'remaining.hours': '剩下 {h} 小時 {m} 分鐘',
        'remaining.minutes': '剩下 {m} 分鐘 {s} 秒'
    }
};

/**
 * Map a BCP 47 tag to a supported locale.
 * @param {string} tag Language tag such as `zh-TW`.
 * @returns {string|null} Supported locale or null.
 */
function matchLocale(tag) {
    /** Primary language subtag. */
    const primary = String(tag).toLowerCase().split('-')[0];
    return LOCALES.includes(primary) ? primary : null;
}

/**
 * Choose the locale for the root redirect.
 * @param {readonly string[]} languages Browser preferences, most preferred first.
 * @param {string|null} [stored] Locale remembered from the language link.
 * @returns {string} Supported locale.
 */
export function pickLocale(languages, stored = null) {
    if (LOCALES.includes(stored)) {
        return stored;
    }
    for (const tag of languages ?? []) {
        /** Supported match for this preference. */
        const locale = matchLocale(tag);
        if (locale) {
            return locale;
        }
    }
    return DEFAULT_LOCALE;
}

/**
 * Build the URL of a page in another locale folder, keeping query and hash.
 * Works from the root (`/`) and from inside a locale folder (`/en/`).
 * @param {string} href Current page URL.
 * @param {string} locale Target locale.
 * @param {string} [page] Page file name; the folder index when omitted.
 * @returns {string} Destination URL.
 */
export function localeUrl(href, locale, page = '') {
    /** Current location. */
    const current = new URL(href);
    /** Directory segments of the current path. */
    const segments = current.pathname.split('/').slice(0, -1);
    if (LOCALES.includes(segments.at(-1))) {
        segments.pop();
    }
    /** Destination with the original query and hash. */
    const url = new URL(segments.join('/') + '/' + locale + '/' + page, current.origin);
    url.search = current.search;
    url.hash = current.hash;
    return url.href;
}

/**
 * Locale of the current document.
 * @returns {string} Supported locale.
 */
function currentLocale() {
    return matchLocale(document.documentElement.lang) ?? DEFAULT_LOCALE;
}

/**
 * Translate a script-rendered string.
 * @param {string} key Message key.
 * @param {Record<string, string|number>} [vars] `{name}` replacements.
 * @returns {string} Localized text, English when missing.
 */
export function t(key, vars = {}) {
    /** Template in the current locale or English. */
    const template = messages[currentLocale()][key] ?? messages[DEFAULT_LOCALE][key] ?? key;
    return template.replace(/\{(\w+)\}/g, (match, name) => name in vars ? String(vars[name]) : match);
}

/**
 * Read the remembered locale.
 * @returns {string|null} Stored locale, or null when unavailable.
 */
function readStoredLocale() {
    try {
        return localStorage.getItem(STORAGE_KEY);
    } catch {
        return null;
    }
}

/**
 * Root pages: go to the chosen locale's copy of `page`.
 * @param {string} [page] Page file name; the folder index when omitted.
 */
export function redirectToLocale(page = '') {
    /** Locale from stored choice, then browser preferences. */
    const locale = pickLocale(navigator.languages ?? [navigator.language], readStoredLocale());
    window.location.replace(localeUrl(window.location.href, locale, page));
}

/** Point `#lang-switch` at the same page in its locale, keeping the session, and remember the choice. */
export function setupLanguageSwitch() {
    /** Plain text language link. */
    const link = document.getElementById('lang-switch');
    if (!link) {
        return;
    }
    /** Locale the link leads to. */
    const target = link.dataset.locale;
    /** Refresh the destination so the latest `?session` is kept. */
    const update = () => {
        link.href = localeUrl(window.location.href, target);
    };
    update();
    link.addEventListener('click', () => {
        update();
        try {
            localStorage.setItem(STORAGE_KEY, target);
        } catch (error) {
            console.debug('[Screen Caffeine] Cannot remember language.', error);
        }
    });
}
