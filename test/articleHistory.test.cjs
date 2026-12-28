#!/usr/bin/env node
/**
 * Checks www/js/lib/articleHistory.js, which keeps the optional list of recently visited articles for each archive.
 *
 * Mirrors the equivalent checks in kiwix-js (tests/unit/spec/articleHistory.test.js).
 *
 * Usage: npm test
 */

'use strict';
/* eslint-disable no-unused-vars */

const path = require('path');
const assert = require('node:assert/strict');
const { describe, it, beforeEach } = require('node:test');
const { loadModuleSource } = require('./helpers.cjs');

const ARTICLE_HISTORY_JS = path.join(__dirname, '..', 'www', 'js', 'lib', 'articleHistory.js');
const articleHistorySource = loadModuleSource(ARTICLE_HISTORY_JS);

const storedKey = 'kiwixjs-articleHistory';
const params = {};
// Node has no localStorage, so we give the module a simple one
const store = new Map();
const localStorage = {
    getItem: key => store.has(key) ? store.get(key) : null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key)
};
// Lets a test control the clock that the module reads
const clock = { now: null };
const MockDate = { now: () => clock.now === null ? Date.now() : clock.now++ };
// The module warns when the stored value can't be read, which one test does on purpose
const quietConsole = { warn: () => {} };

/* eslint-disable no-eval */
const articleHistory = eval(`(function (params, localStorage, Date, console) {
    ${articleHistorySource}
    return { maxEntries: maxEntries, maxArchives: maxArchives, setArchive: setArchive, record: record, getEntries: getEntries, clear: clear };
})`)(params, localStorage, MockDate, quietConsole);
/* eslint-enable no-eval */

const paths = () => articleHistory.getEntries().map(e => e.path);
const storedPaths = zim => JSON.parse(localStorage.getItem(storedKey)).archives[zim].entries.map(e => e.path);

describe('Article history', () => {
    beforeEach(() => {
        params.storeType = 'local_storage';
        params.keyPrefix = 'kiwixjs-';
        params.recordArticleHistory = true;
        clock.now = null;
        localStorage.removeItem(storedKey);
        articleHistory.setArchive('ray_charles.zim');
    });

    it('records nothing when history is turned off', () => {
        params.recordArticleHistory = false;
        articleHistory.record('A/Ray_Charles', 'Ray Charles');
        assert.equal(articleHistory.getEntries().length, 0);
        assert.equal(localStorage.getItem(storedKey), null);
    });

    it('lists the newest article first and moves a revisited article to the top', () => {
        articleHistory.record('A/Ray_Charles', 'Ray Charles');
        articleHistory.record('A/Blues', 'Blues');
        articleHistory.record('A/Ray_Charles', 'Ray Charles');
        assert.deepEqual(paths(), ['A/Ray_Charles', 'A/Blues']);
        assert.equal(typeof articleHistory.getEntries()[0].time, 'number');
    });

    it('uses the last part of the path when there is no title', () => {
        articleHistory.record('A/Folder/Some_Article', '');
        assert.equal(articleHistory.getEntries()[0].title, 'Some_Article');
    });

    it('keeps at most ' + articleHistory.maxEntries + ' articles', () => {
        for (let i = 0; i < articleHistory.maxEntries + 5; i++) {
            articleHistory.record('A/Article_' + i, 'Article ' + i);
        }
        const entries = articleHistory.getEntries();
        assert.equal(entries.length, articleHistory.maxEntries);
        assert.equal(entries[0].path, 'A/Article_' + (articleHistory.maxEntries + 4));
    });

    it('keeps the list when the same archive is reopened', () => {
        articleHistory.record('A/Ray_Charles', 'Ray Charles');
        articleHistory.setArchive('ray_charles.zim');
        assert.deepEqual(paths(), ['A/Ray_Charles']);
    });

    it('keeps a separate list for each archive and shows only the list of the loaded archive', () => {
        articleHistory.record('A/Ray_Charles', 'Ray Charles');
        articleHistory.setArchive('gutenberg_ro.zim');
        assert.equal(articleHistory.getEntries().length, 0);
        articleHistory.record('A/Carte', 'Carte');
        assert.deepEqual(paths(), ['A/Carte']);
        articleHistory.setArchive('ray_charles.zim');
        assert.deepEqual(paths(), ['A/Ray_Charles']);
    });

    it('keeps the lists of at most ' + articleHistory.maxArchives + ' archives, dropping the least recently used', () => {
        clock.now = 1000;
        for (let i = 0; i < articleHistory.maxArchives; i++) {
            articleHistory.setArchive('archive_' + i + '.zim');
            articleHistory.record('A/Article', 'Article');
        }
        // Use the oldest list again, so that archive_1 becomes the least recently used
        articleHistory.setArchive('archive_0.zim');
        articleHistory.record('A/Another', 'Another');
        articleHistory.setArchive('newest.zim');
        articleHistory.record('A/Article', 'Article');
        articleHistory.setArchive('archive_1.zim');
        assert.equal(articleHistory.getEntries().length, 0);
        articleHistory.setArchive('archive_0.zim');
        assert.equal(articleHistory.getEntries().length, 2);
        articleHistory.setArchive('newest.zim');
        assert.equal(articleHistory.getEntries().length, 1);
        assert.equal(Object.keys(JSON.parse(localStorage.getItem(storedKey)).archives).length, articleHistory.maxArchives);
    });

    it('deletes the lists of all archives from storage when cleared', () => {
        articleHistory.record('A/Ray_Charles', 'Ray Charles');
        articleHistory.setArchive('gutenberg_ro.zim');
        articleHistory.record('A/Carte', 'Carte');
        assert.notEqual(localStorage.getItem(storedKey), null);
        articleHistory.clear();
        assert.equal(articleHistory.getEntries().length, 0);
        assert.equal(localStorage.getItem(storedKey), null);
        articleHistory.setArchive('ray_charles.zim');
        assert.equal(articleHistory.getEntries().length, 0);
    });

    it('keeps what another tab has recorded', () => {
        articleHistory.record('A/Ray_Charles', 'Ray Charles');
        // Another tab adds an article to the stored list
        const stored = JSON.parse(localStorage.getItem(storedKey));
        stored.archives['ray_charles.zim'].entries.unshift({ path: 'A/Jazz', title: 'Jazz', time: Date.now() });
        localStorage.setItem(storedKey, JSON.stringify(stored));
        assert.deepEqual(paths(), ['A/Jazz', 'A/Ray_Charles']);
        articleHistory.record('A/Blues', 'Blues');
        assert.deepEqual(storedPaths('ray_charles.zim'), ['A/Blues', 'A/Jazz', 'A/Ray_Charles']);
    });

    it('does not bring back a history cleared in another tab', () => {
        articleHistory.record('A/Ray_Charles', 'Ray Charles');
        articleHistory.record('A/Jazz', 'Jazz');
        // Another tab clears the history
        localStorage.removeItem(storedKey);
        assert.equal(articleHistory.getEntries().length, 0);
        articleHistory.record('A/Blues', 'Blues');
        assert.deepEqual(storedPaths('ray_charles.zim'), ['A/Blues']);
    });

    it('keeps the list only in memory when localStorage is not in use', () => {
        params.storeType = 'cookie';
        articleHistory.record('A/Ray_Charles', 'Ray Charles');
        assert.equal(articleHistory.getEntries().length, 1);
        assert.equal(localStorage.getItem(storedKey), null);
    });

    it('ignores a stored value that is not a valid list', () => {
        localStorage.setItem(storedKey, '{not json');
        assert.equal(articleHistory.getEntries().length, 0);
        articleHistory.record('A/Ray_Charles', 'Ray Charles');
        assert.deepEqual(storedPaths('ray_charles.zim'), ['A/Ray_Charles']);
    });
});
