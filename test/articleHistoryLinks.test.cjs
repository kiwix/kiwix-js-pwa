#!/usr/bin/env node
/**
 * Checks that history is on by default in www/js/app.js, and that the links to the recently visited articles are removed from
 * #articleList when the history is cleared or turned off, while ordinary search results are left alone (see kiwix/kiwix-js#1676).
 *
 * Usage: npm test
 */

'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { describe, it, beforeEach } = require('node:test');

const appSource = fs.readFileSync(path.join(__dirname, '..', 'www', 'js', 'app.js'), 'utf8');
const extract = (name) => appSource.match(new RegExp('function ' + name + ' \\(\\) \\{[\\s\\S]*?\\n\\}'))[0];

// A minimal stand-in for #articleList and the elements around it
const link = (attribute) => ({ getAttribute: (name) => name === attribute ? 'A/Blues' : null });
const articleList = {
    children: [],
    get firstChild () { return this.children[0]; },
    removeChild (child) { this.children.splice(this.children.indexOf(child), 1); },
    querySelector (selector) { return this.children.find((c) => c.getAttribute(selector.slice(1, -1)) !== null) || null; }
};
const elements = { articleList: articleList, articleListHeaderMessage: {}, articleListWithHeader: { style: {} }, recordArticleHistoryCheck: {} };
const document = { getElementById: (id) => elements[id] };
const params = {};
const store = {};
const settingsStore = { getItem: (key) => key in store ? store[key] : null };
const articleHistory = { clear: () => {} };

/* eslint-disable-next-line no-new-func */
const fns = new Function('document', 'params', 'settingsStore', 'articleHistory', extract('isArticleHistoryOn') + extract('clearArticleHistory') +
    extract('removeArticleHistoryLinks') + '\nreturn { isArticleHistoryOn: isArticleHistoryOn, clearArticleHistory: clearArticleHistory };')(document, params, settingsStore, articleHistory);

describe('Recently visited articles in the search list', () => {
    beforeEach(() => {
        Object.assign(params, { storeType: 'local_storage', recordArticleHistory: true });
        delete store.recordArticleHistory;
        articleList.children = [link('data-history-path')];
        elements.articleListWithHeader.style.display = '';
    });

    it('is on for a user who has never changed the setting, and off only when the stored value is false', () => {
        assert.equal(fns.isArticleHistoryOn(), true);
        store.recordArticleHistory = 'false';
        assert.equal(fns.isArticleHistoryOn(), false);
    });

    it('removes the links when the history is cleared or turned off, here or in another instance of the app', () => {
        fns.clearArticleHistory();
        assert.deepEqual(articleList.children, []);
        assert.equal(elements.articleListWithHeader.style.display, 'none');
        articleList.children = [link('data-history-path')];
        store.recordArticleHistory = 'false';
        fns.isArticleHistoryOn();
        assert.deepEqual(articleList.children, []);
    });

    it('leaves ordinary search results alone', () => {
        const result = link('dirEntryId');
        articleList.children = [result];
        fns.clearArticleHistory();
        assert.deepEqual(articleList.children, [result]);
        assert.equal(elements.articleListWithHeader.style.display, '');
    });
});
