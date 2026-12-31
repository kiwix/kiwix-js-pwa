// errorLog.cjs: keeps a small local record of uncaught errors in the Electron main process.
// The packaged app has no terminal, so once Electron's error dialogue is dismissed there is otherwise nothing left to go on.
// The log stays on the user's computer: nothing is sent anywhere.
// This module does not load Electron, so that it can be tested in Node.

'use strict';

const fs = require('fs');
const path = require('path');

const LOG_FILE_NAME = 'main-process-errors.log';
const MAX_LOG_SIZE = 256 * 1024; // In bytes: beyond this, the oldest entries are dropped
const MAX_STACK_LENGTH = 16 * 1024; // In characters
const ENTRY_START = '=== ';

/**
 * Appends an entry to the log in the app's data folder, first dropping the older half of the log if the entry would take it
 * over its maximum size. Writes synchronously, because the process may not survive the error, and never throws, so as not to
 * hide that error
 * @param {Object} app Electron's app object
 * @param {*} err The value thrown (usually, but not necessarily, an Error)
 */
function logError (app, err) {
    try {
        const logFile = path.join(app.getPath('userData'), LOG_FILE_NAME);
        const entry = ENTRY_START + new Date().toISOString() + '\n' +
            'App ' + app.getVersion() + ', Electron ' + process.versions.electron + ', ' + process.platform + ' ' + process.arch + '\n' +
            'Memory (bytes): ' + JSON.stringify(process.memoryUsage()) + '\n' +
            String((err && err.stack) || err).slice(0, MAX_STACK_LENGTH) + '\n\n';
        const stats = fs.statSync(logFile, { throwIfNoEntry: false });
        if (stats && stats.size + Buffer.byteLength(entry) > MAX_LOG_SIZE) {
            const recent = fs.readFileSync(logFile).subarray(-MAX_LOG_SIZE / 2).toString();
            // Start from the first whole entry
            const start = recent.indexOf('\n' + ENTRY_START);
            fs.writeFileSync(logFile, start === -1 ? '' : recent.slice(start + 1));
        }
        fs.appendFileSync(logFile, entry);
    } catch (e) {
        // There is nowhere left to report this
    }
}

/**
 * Starts logging uncaught errors in this process. The event used only observes them: Electron still shows its error dialogue,
 * which adding an 'uncaughtException' listener would suppress
 * @param {Object} app Electron's app object
 */
function logUncaughtErrors (app) {
    process.on('uncaughtExceptionMonitor', function (err) { logError(app, err); });
}

module.exports = {
    LOG_FILE_NAME: LOG_FILE_NAME,
    MAX_LOG_SIZE: MAX_LOG_SIZE,
    logError: logError,
    logUncaughtErrors: logUncaughtErrors
};
