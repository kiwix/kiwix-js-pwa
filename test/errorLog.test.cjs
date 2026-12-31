#!/usr/bin/env node
/**
 * Checks the log of uncaught errors kept by the Electron main process (errorLog.cjs): an uncaught error must be recorded
 * without being handled (so that Electron still shows its dialogue), the log must not grow without limit, and a failure to
 * write it must not throw.
 *
 * Usage: npm test
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const { describe, it, beforeEach, afterEach } = require('node:test');
const { LOG_FILE_NAME, MAX_LOG_SIZE, logError } = require('../errorLog.cjs');

describe('errorLog', function () {
    let tmpDir = null;
    let app = null;
    const readLog = function () {
        return fs.readFileSync(path.join(tmpDir, LOG_FILE_NAME), 'utf8');
    };

    beforeEach(function () {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwix-error-log-'));
        app = { getPath: function () { return tmpDir; }, getVersion: function () { return '1.2.3-E'; } };
    });

    afterEach(function () {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('records an uncaught error without handling it', function () {
        const script = 'const app = { getPath: () => ' + JSON.stringify(tmpDir) + ', getVersion: () => "1.2.3-E" };' +
            'require(' + JSON.stringify(require.resolve('../errorLog.cjs')) + ').logUncaughtErrors(app);' +
            'setTimeout(() => { throw new TypeError("test error"); });';
        const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' });
        // Still fatal in Node, as it would be without the log
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /TypeError: test error/);
        assert.match(readLog(), /^=== \d{4}-.*\nApp 1\.2\.3-E, Electron .*\nMemory \(bytes\): \{"rss":\d+.*\nTypeError: test error\n +at /);
    });

    it('drops the oldest entries when the log is full', function () {
        for (let i = 0; i < 40; i++) {
            logError(app, { stack: 'error ' + i + ' ' + 'x'.repeat(10000) });
        }
        const log = readLog();
        assert.ok(Buffer.byteLength(log) <= MAX_LOG_SIZE);
        assert.ok(log.startsWith('=== '));
        assert.ok(!log.includes('error 0 '));
        assert.ok(log.includes('error 38 ') && log.includes('error 39 '));
    });

    it('does not throw if the log cannot be written', function () {
        app.getPath = function () { return path.join(tmpDir, 'missing'); };
        assert.doesNotThrow(function () { logError(app, new Error('test error')); });
    });

    it('records a thrown value that is not an Error', function () {
        logError(app, undefined);
        assert.match(readLog(), /\nundefined\n/);
    });
});
