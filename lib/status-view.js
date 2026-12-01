import { t } from '@screen-caffeine/i18n.js';

/** State icon mapping shared by both interfaces; text comes from `status.<state>` messages. */
const icons = {
    active: 'coffee',
    requesting: 'clock',
    waiting: 'clock',
    hidden: 'monitor-off',
    ended: 'clock',
    error: 'triangle-alert',
    unsupported: 'triangle-alert'
};

/**
 * Render this document's state, never the other window's acquisition status.
 * @param {string} state Wake controller status.
 */
export function renderStatus(state) {
    document.getElementById('wake-status').dataset.state = state;
    document.getElementById('status').textContent = t('status.' + state);
    document.getElementById('status-icon').className = 'icon icon-' + icons[state];
}
