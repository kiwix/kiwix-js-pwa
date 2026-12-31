#!/usr/bin/env node
/**
 * Checks that the cleanup of old IndexedDB databases in www/js/lib/cache.js, which runs on first launch and after an upgrade,
 * leaves alone the database that the ReplayWorker is using in the Service Worker (#1088).
 *
 * Usage: npm test
 */

'use strict';

const path = require('path');
const assert = require('node:assert/strict');
const { it } = require('node:test');
const { loadModuleSource, createMockDocument } = require('./helpers.cjs');

const cacheSource = loadModuleSource(path.join(__dirname, '..', 'www', 'js', 'lib', 'cache.js'));

it('deletes old databases, but not our own or the one the ReplayWorker uses', async () => {
    const deleted = [];
    const indexedDB = {
        databases: () => Promise.resolve([{ name: 'kiwix-assetsCache' }, { name: 'collDB' }, { name: 'oldDB' }]),
        deleteDatabase: (name) => deleted.push(name)
    };
    // eslint-disable-next-line no-new-func
    const idxDB = new Function('params', 'window', 'document', 'indexedDB', cacheSource + '\nreturn idxDB;')(
        { cacheIDB: 'kiwix-assetsCache' }, { indexedDB: indexedDB }, createMockDocument(), indexedDB);
    const count = await new Promise((resolve) => idxDB('deleteNonCurrent', resolve));
    assert.deepEqual(deleted, ['oldDB']);
    assert.equal(count, 1);
});
