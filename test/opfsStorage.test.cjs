#!/usr/bin/env node
/**
 * Checks how www/js/lib/cache.js stores archives in the Origin Private File System (#1080).
 *
 * Chromium now reports a quota that is always the current usage plus 10 GiB, whatever space there really is, so that
 * figure must neither be shown to the user nor used to refuse a large archive. If there really isn't enough space, the
 * download fails, and that has to reach the caller: it used to be swallowed and reported as a complete download.
 *
 * Usage: npm test
 */

'use strict';
/* eslint-disable no-unused-vars */

const path = require('path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { loadModuleSource, createMockDocument } = require('./helpers.cjs');

const CACHE_JS = path.join(__dirname, '..', 'www', 'js', 'lib', 'cache.js');
const cacheSource = loadModuleSource(CACHE_JS);

const UTIL_JS = path.join(__dirname, '..', 'www', 'js', 'lib', 'util.js');
// eslint-disable-next-line no-eval
const isPartOfArchive = eval('(function (document, params, appstate, window) {\n' + loadModuleSource(UTIL_JS) +
    '\nreturn isPartOfArchive;\n})')({}, {}, {}, {});

const GiB = 1024 * 1024 * 1024;

/**
 * Builds a sandbox holding the real cache.js source
 *
 * @param {Object} options `estimate` (the browser's storage estimate), `answer` (the user's reply to a dialogue),
 *     `response` (what fetch returns), `write` and `abort` (the methods of the file's stream), `userAgent`,
 *     `files` (the names of the files in the OPFS), `inUse` (the name of one that cannot be deleted)
 * @returns {Object} The functions under test, with the mock `appstate`, `panel`, and lists of `alerts`, `removed` files and `progress`
 */
function createMockEnvironment (options) {
    const progress = [];
    const util = { escapeHtml: String, isPartOfArchive: isPartOfArchive };
    const appstate = {};
    const panel = {};
    const alerts = [];
    const removed = [];
    const document = createMockDocument({ getElementById: function () { return panel; } });
    const navigator = {
        userAgent: options.userAgent,
        storage: {
            estimate: function () { return Promise.resolve(options.estimate || { usage: 0, quota: 0 }); },
            getDirectory: function () {
                return Promise.resolve({
                    keys: async function * () { yield * options.files; },
                    removeEntry: function (name) {
                        if (name === options.inUse) return Promise.reject(new Error('In use'));
                        removed.push(name);
                        return Promise.resolve();
                    }
                });
            }
        }
    };
    const uiUtil = {
        systemAlert: function (message) {
            alerts.push(message);
            return Promise.resolve(options.answer);
        },
        showProgress: function (message, done, total) { progress.push(done / total); }
    };
    const fetch = function () { return Promise.resolve(options.response); };
    const params = {
        pickedFolder: {
            queryPermission: function () { return Promise.resolve('granted'); },
            getFileHandle: function () {
                return Promise.resolve({
                    createWritable: function () {
                        const stream = new WritableStream({ write: options.write, abort: options.abort });
                        // Unlike other streams, those of the File System API can be written to directly
                        stream.write = async function (data) { options.write(data); };
                        return Promise.resolve(stream);
                    }
                });
            },
            removeEntry: function (name) {
                removed.push(name);
                return Promise.resolve();
            }
        }
    };
    const console = { log: function () {}, debug: function () {}, warn: function () {}, error: function () {} };
    // eslint-disable-next-line no-eval
    const cache = eval('(function () {\n' + cacheSource + '\nreturn { populateOPFSStorageQuota: populateOPFSStorageQuota, ' +
        'confirmOPFSSpace: confirmOPFSSpace, downloadArchiveToPickedFolder: downloadArchiveToPickedFolder, importOPFSEntries: importOPFSEntries, ' +
        'deleteOPFSEntry: deleteOPFSEntry, deleteOPFSTemporaryFiles: deleteOPFSTemporaryFiles };\n})()');
    return Object.assign(cache, { appstate: appstate, panel: panel, alerts: alerts, removed: removed, progress: progress });
}

describe('OPFS quota (#1080)', function () {
    it('ignores the artificial quota reported by Chromium', async function () {
        const usage = 112 * GiB + 12345;
        // The second figure is what is reported on a device with a disk smaller than 10 GiB
        for (const artificial of [10 * GiB, 6 * GiB]) {
            const env = createMockEnvironment({ estimate: { usage: usage, quota: usage + artificial } });
            await env.populateOPFSStorageQuota();
            assert.match(env.panel.innerHTML, /112\.00&nbsp;GB/);
            assert.doesNotMatch(env.panel.innerHTML, /Remaining/);
            assert.equal(await env.confirmOPFSSpace(120 * GiB), true);
            assert.equal(env.alerts.length, 0);
        }
    });

    it('shows a real quota, and lets the user decide whether to exceed it', async function () {
        for (const answer of [true, false]) {
            const env = createMockEnvironment({ estimate: { usage: 2.5 * GiB, quota: 10 * GiB }, answer: answer });
            await env.populateOPFSStorageQuota();
            assert.match(env.panel.innerHTML, /Remaining:&nbsp;<b>7\.50&nbsp;GB/);
            assert.equal(await env.confirmOPFSSpace(7 * GiB), true);
            assert.equal(env.alerts.length, 0);
            assert.equal(await env.confirmOPFSSpace(8 * GiB), answer);
            assert.equal(env.alerts.length, 1);
        }
    });
});

describe('downloadArchiveToPickedFolder (#1080)', function () {
    it('rejects and deletes the file if the download fails', async function () {
        const quotaError = new Error('Quota exceeded');
        let cancelled = false;
        const body = new ReadableStream({
            pull: function (controller) { controller.enqueue(new Uint8Array(1024)); },
            cancel: function () { cancelled = true; }
        });
        const outOfSpace = createMockEnvironment({ response: new Response(body), write: function () { throw quotaError; } });
        await assert.rejects(outOfSpace.downloadArchiveToPickedFolder('test.zim', 'https://localhost/test.zim'), quotaError);
        assert.deepEqual(outOfSpace.removed, ['test.zim']);
        assert.equal(cancelled, true, 'the download should stop when writing fails');

        const notFound = createMockEnvironment({ response: new Response('Not found', { status: 404 }) });
        await assert.rejects(notFound.downloadArchiveToPickedFolder('test.zim', 'https://localhost/test.zim'), /status = 404/);
        assert.deepEqual(notFound.removed, ['test.zim']);
    });

    it('writes the whole file without reading ahead of a slow disk', async function () {
        const chunks = 50;
        let sent = 0;
        let written = 0;
        let furthestAhead = 0;
        const body = new ReadableStream({
            pull: function (controller) {
                if (sent === chunks) return controller.close();
                sent++;
                controller.enqueue(new Uint8Array(1024));
            }
        });
        const env = createMockEnvironment({
            response: new Response(body),
            write: function () {
                return new Promise(function (resolve) { setTimeout(resolve, 1); }).then(function () {
                    written++;
                    furthestAhead = Math.max(furthestAhead, sent - written);
                });
            }
        });
        const reports = [];
        const report = function (progress) { reports.push(progress); };
        assert.equal(await env.downloadArchiveToPickedFolder('test.zim', 'https://localhost/test.zim', report), true);
        assert.equal(written, chunks);
        assert.deepEqual(reports, ['completed']);
        assert.equal(env.appstate.transfersInProgress, 0);
        assert.deepEqual(env.removed, []);
        assert.ok(furthestAhead < 10, furthestAhead + ' chunks were held in memory');
    });
});

describe('importOPFSEntries (#467)', function () {
    it('stores the files in slices, reporting progress over all of them', async function () {
        const MiB = 1024 * 1024;
        const first = new File([new Uint8Array(65 * MiB).fill(1), 'end of first'], 'first.zimaa');
        const second = new File(['second'], 'second.zimab');
        for (const userAgent of ['Chrome/159.0', 'Firefox/162.0']) {
            const written = [];
            const env = createMockEnvironment({ userAgent: userAgent, write: function (data) { written.push(data); } });
            await env.importOPFSEntries([first, second]);
            assert.ok(written.length > 2, 'the first file should be written in several slices');
            const result = Buffer.from(await new Blob(written).arrayBuffer());
            assert.ok(result.equals(Buffer.from(await new Blob([first, second]).arrayBuffer())), 'the data should be unchanged');
            assert.equal(env.progress[0], 0);
            assert.equal(env.progress[env.progress.length - 1], 1);
            assert.deepEqual(env.progress, env.progress.slice().sort(), 'progress should never go backwards');
        }
    });

    it('releases the file and rejects if it cannot be read', async function () {
        const readError = new Error('The drive was disconnected');
        const file = { name: 'test.zim', size: 10, slice: function () { return { size: 10, arrayBuffer: function () { return Promise.reject(readError); } }; } };
        let aborted = false;
        const env = createMockEnvironment({ userAgent: 'Firefox/162.0', abort: function () { aborted = true; } });
        const result = env.importOPFSEntries([file]);
        assert.equal(env.appstate.transfersInProgress, 1);
        await assert.rejects(result, readError);
        assert.equal(aborted, true);
        assert.equal(env.appstate.transfersInProgress, 0, 'the user should not be warned about leaving after a failure');
    });
});

describe('Deleting files from the OPFS (#1080)', function () {
    const files = ['wiki_en.zim', 'wiki_en.zim.crswap', 'wiki_en.zim.1.crswap', 'wiki_en_all.zim', 'wiki_en_all.zim.crswap',
        'split.zimaa', 'split.zimab', 'split.zimab.crswap', 'other.txt'];

    it('deletes an archive with all its parts and temporary files, but no other archive', async function () {
        const single = createMockEnvironment({ files: files });
        await single.deleteOPFSEntry('wiki_en.zim');
        assert.deepEqual(single.removed, ['wiki_en.zim', 'wiki_en.zim.crswap', 'wiki_en.zim.1.crswap']);
        const split = createMockEnvironment({ files: files });
        await split.deleteOPFSEntry('split.zimaa');
        assert.deepEqual(split.removed, ['split.zimaa', 'split.zimab', 'split.zimab.crswap']);
    });

    it('deletes only temporary files that are not in use when cleaning up', async function () {
        const env = createMockEnvironment({ files: files, inUse: 'wiki_en.zim.crswap' });
        await env.deleteOPFSTemporaryFiles();
        assert.deepEqual(env.removed, ['wiki_en.zim.1.crswap', 'wiki_en_all.zim.crswap', 'split.zimab.crswap']);
    });
});
