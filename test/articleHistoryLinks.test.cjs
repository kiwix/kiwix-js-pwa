#!/usr/bin/env node
/**
 * Checks the parts of www/js/app.js that show the recently visited articles in #articleList, and that keep them in step with the
 * setting and with other instances of the app.
 *
 * Validates that:
 * - History is on for a user who has never changed the setting, and only counts as off if the stored value is 'false'.
 * - The links to the recently visited articles are removed from #articleList when the history is cleared or turned off, including
 *   in another instance of the app and when the list is hidden, so that Enter in the search field can't open a cleared article
 *   (see kiwix/kiwix-js#1676).
 * - Clearing the history lets the article displayed at the time be recorded again.
 * - Ordinary search results are left alone.
 *
 * Usage: npm test
 */

'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { describe, it, beforeEach } = require('node:test');

const APP_JS = path.join(__dirname, '..', 'www', 'js', 'app.js');
const appSource = fs.readFileSync(APP_JS, 'utf8');
const extract = (name) => {
    const match = appSource.match(new RegExp('function ' + name + ' \\(\\) \\{[\\s\\S]*?\\n\\}'));
    if (!match) throw new Error('Could not find ' + name + ' in www/js/app.js');
    return match[0];
};

// A minimal stand-in for the DOM elements that the functions create and read
function FakeElement (tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.style = {};
    this.className = '';
    this.textContent = '';
    this.checked = false;
}
FakeElement.prototype.appendChild = function (child) {
    this.children.push(child);
    return child;
};
FakeElement.prototype.removeChild = function (child) {
    this.children.splice(this.children.indexOf(child), 1);
    return child;
};
Object.defineProperty(FakeElement.prototype, 'firstChild', {
    get: function () { return this.children[0] || null; }
});
FakeElement.prototype.setAttribute = function (name, value) { this.attributes[name] = String(value); };
FakeElement.prototype.getAttribute = function (name) { return name in this.attributes ? this.attributes[name] : null; };
FakeElement.prototype.addEventListener = function () {};
FakeElement.prototype.getBoundingClientRect = function () { return { height: 50 }; };
// Only the selector used by the code under test is supported
FakeElement.prototype.querySelector = function (selector) {
    assert.equal(selector, '[data-history-path]');
    return this.children.find((c) => c.getAttribute && c.getAttribute('data-history-path') !== null) || null;
};

let elements, stored, entries, cleared;
// The functions hold on to this object, so each test resets its properties
const params = {};

const document = {
    getElementById: (id) => elements[id],
    createElement: (tagName) => new FakeElement(tagName),
    createTextNode: (text) => ({ text: text })
};
const settingsStore = { getItem: (key) => key === 'recordArticleHistory' ? stored : null };
const articleHistory = {
    getEntries: () => entries.slice(),
    clear: () => { cleared++; entries = []; }
};
const appstate = { selectedArchive: { isReady: () => true } };
const scrollbox = { style: {} };
const window = { innerHeight: 800 };
const goToHistoryEntry = () => {};

/* eslint-disable no-eval */
const fns = eval(`(function (document, settingsStore, articleHistory, appstate, scrollbox, window, goToHistoryEntry, params) {
    var lastLoadedArticleLocation = '';
    ${extract('isArticleHistoryOn')}
    ${extract('clearArticleHistory')}
    ${extract('removeArticleHistoryLinks')}
    ${extract('showArticleHistory')}
    return {
        isArticleHistoryOn: isArticleHistoryOn, clearArticleHistory: clearArticleHistory, removeArticleHistoryLinks: removeArticleHistoryLinks,
        showArticleHistory: showArticleHistory,
        lastLocation: function (value) { if (value !== undefined) lastLoadedArticleLocation = value; return lastLoadedArticleLocation; }
    };
})`)(document, settingsStore, articleHistory, appstate, scrollbox, window, goToHistoryEntry, params);
/* eslint-enable no-eval */

const historyPaths = () => elements.articleList.children.map((c) => c.getAttribute('data-history-path'));
const listVisible = () => elements.articleListWithHeader.style.display !== 'none';

describe('Recently visited articles in the search list', () => {
    beforeEach(() => {
        elements = {
            articleList: new FakeElement('div'),
            articleListHeaderMessage: new FakeElement('span'),
            articleListWithHeader: new FakeElement('div'),
            recordArticleHistoryCheck: new FakeElement('input'),
            top: new FakeElement('div'),
            footer: new FakeElement('div')
        };
        elements.articleListWithHeader.style.display = 'none';
        elements.recordArticleHistoryCheck.checked = true;
        // A user who has never changed the setting
        stored = null;
        entries = [{ path: 'A/Ray_Charles', title: 'Ray Charles', time: 1 }, { path: 'A/Blues', title: 'Blues', time: 2 }];
        cleared = 0;
        Object.keys(params).forEach((k) => delete params[k]);
        Object.assign(params, { storeType: 'local_storage', recordArticleHistory: true, maxSearchResultsSize: 25 });
    });

    it('is on for a user who has never changed the setting', () => {
        assert.equal(fns.isArticleHistoryOn(), true);
        assert.equal(cleared, 0);
        fns.showArticleHistory();
        assert.deepEqual(historyPaths(), ['A/Ray_Charles', 'A/Blues']);
        assert.equal(listVisible(), true);
    });

    it('is still on when the stored value is true', () => {
        stored = 'true';
        assert.equal(fns.isArticleHistoryOn(), true);
        assert.equal(cleared, 0);
    });

    it('is off only when the stored value is false, and then deletes the list and its links', () => {
        fns.showArticleHistory();
        elements.articleListWithHeader.style.display = 'none';
        stored = 'false';
        assert.equal(fns.isArticleHistoryOn(), false);
        assert.equal(params.recordArticleHistory, false);
        assert.equal(elements.recordArticleHistoryCheck.checked, false);
        assert.equal(cleared, 1);
        assert.deepEqual(historyPaths(), []);
    });

    it('removes the links when the history is cleared while the list is hidden', () => {
        fns.showArticleHistory();
        // The user leaves the search field, which hides the list but leaves its links in #articleList
        elements.articleListWithHeader.style.display = 'none';
        fns.clearArticleHistory();
        assert.equal(cleared, 1);
        assert.deepEqual(historyPaths(), []);
        assert.equal(elements.articleListHeaderMessage.textContent, '');
        assert.equal(listVisible(), false);
    });

    it('removes the links of a list cleared in another instance of the app when the search field is used again', () => {
        fns.showArticleHistory();
        elements.articleListWithHeader.style.display = 'none';
        // Another instance clears the history in the shared localStorage, and this one isn't told
        entries = [];
        fns.showArticleHistory();
        assert.deepEqual(historyPaths(), []);
        assert.equal(listVisible(), false);
    });

    it('removes the links when history is turned off in another instance of the app', () => {
        fns.showArticleHistory();
        stored = 'false';
        fns.showArticleHistory();
        assert.deepEqual(historyPaths(), []);
        assert.equal(listVisible(), false);
        assert.equal(cleared, 1);
    });

    it('lets the article displayed when the history is cleared be recorded again', () => {
        fns.lastLocation('http://localhost/dist/ray_charles.zim/A/Ray_Charles');
        fns.clearArticleHistory();
        assert.equal(fns.lastLocation(), '');
    });

    it('leaves ordinary search results alone', () => {
        const result = new FakeElement('a');
        result.setAttribute('dirEntryId', 'A%2FBlues');
        result.className = 'list-group-item';
        elements.articleList.appendChild(result);
        elements.articleListHeaderMessage.textContent = 'Found 1 article';
        elements.articleListWithHeader.style.display = '';
        fns.removeArticleHistoryLinks();
        // Also when the history is empty, e.g. after it has been cleared
        entries = [];
        fns.showArticleHistory();
        assert.deepEqual(elements.articleList.children, [result]);
        assert.equal(elements.articleListHeaderMessage.textContent, 'Found 1 article');
        assert.equal(listVisible(), true);
    });
});
