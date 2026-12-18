import { t } from '@screen-caffeine/i18n.js';

/** State icon mapping shared by both interfaces; text comes from `status.<state>` messages. */
const icons = {
    active: 'coffee',
    requesting: 'clock',
    waiting: 'clock',
    hidden: 'monitor-off',
    ended: 'clock',
    done: 'monitor-off',
    error: 'triangle-alert',
    unsupported: 'triangle-alert',
    pip: 'mini-window',
    popup: 'mini-window'
};

/**
 * Render this document's state, never the other window's acquisition status.
 * `pip` and `popup` (full page only) say that a mini window is open instead.
 * @param {string} state Wake controller status, or `pip` / `popup`.
 */
export function renderStatus(state) {
    document.getElementById('wake-status').dataset.state = state;
    document.getElementById('status').textContent = t('status.' + state);
    document.getElementById('status-icon').className = 'icon icon-' + icons[state];
}
