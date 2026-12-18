import { createWakeController } from '@screen-caffeine/wake-controller.js';
import { createSession } from '@screen-caffeine/session.js';
import { renderStatus } from '@screen-caffeine/status-view.js';
import { isPipMini, setupFullPageLink } from '@screen-caffeine/window-navigation.js';
import { t } from '@screen-caffeine/i18n.js';
import { setupDoneSignal } from '@screen-caffeine/done-signal.js';

/** Shared applied settings retained independently of the opener. */
const session = createSession();
/** Latest applied absolute deadline. */
let deadline = null;
/** Whether a done signal stopped the session. */
let done = false;
/** Read-only remaining-time summary. */
const summary = document.getElementById('schedule-info');
/** Document-local acquisition controller. */
const controller = createWakeController(renderStatus, updateSummary,
    { visible: t('title.visible'), hidden: t('title.hidden') });

/** Show remaining time without extending the shared deadline. */
function updateSummary() {
    if (done) {
        summary.textContent = t('timer.done');
    } else if (deadline === null) {
        summary.textContent = t('timer.noLimit');
    } else if (Date.now() >= deadline) {
        summary.textContent = t('timer.ended');
    } else {
        /** Rounded-up seconds avoid displaying zero before expiry. */
        const seconds = Math.ceil((deadline - Date.now()) / 1000);
        /** Remaining hours, including multi-day schedules. */
        const hours = Math.floor(seconds / 3600);
        /** Remaining minute component. */
        const minutes = Math.floor(seconds % 3600 / 60);
        /** Remaining second component. */
        const remainder = seconds % 60;
        summary.textContent = hours > 0
            ? t('remaining.hours', { h: hours, m: minutes })
            : t('remaining.minutes', { m: minutes, s: remainder });
    }
}

session.subscribe(settings => {
    done = settings.done === true;
    deadline = settings.deadline;
    updateSummary();
    controller.setDone(settings.done === true);
    controller.setDeadline(deadline);
});
// Listens on its own too, so a done signal still arrives after the full page closes.
setupDoneSignal(session);
window.setInterval(updateSummary, 1000);
setupFullPageLink(session);
// Picture-in-Picture stays on top, so it cannot be covered.
document.getElementById('cover-hint').hidden = isPipMini(window.location.href);
controller.start();
