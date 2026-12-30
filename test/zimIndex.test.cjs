#!/usr/bin/env node
/**
 * Checks that showZIMIndex() in www/js/app.js inserts ZIM Index titles and URLs as text nodes
 * using uiUtil.createArticleListLinks(), so entries containing angle brackets are shown in full
 * instead of being parsed as HTML (same bug class as #1066 / #1067).
 *
 * Usage: npm test
 */

'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const uiUtilSource = fs.readFileSync(path.join(__dirname, '..', 'www', 'js', 'lib', 'uiUtil.js'), 'utf8');
const appSource = fs.readFileSync(path.join(__dirname, '..', 'www', 'js', 'app.js'), 'utf8');

const createLinksMatch = uiUtilSource.match(/function createArticleListLinks \([^)]*\) \{[\s\S]*?\n\}/);
if (!createLinksMatch) throw new Error('Could not find createArticleListLinks in www/js/lib/uiUtil.js');
const showIndexMatch = appSource.match(/function showZIMIndex \([^)]*\) \{[\s\S]*?\n\}/);
if (!showIndexMatch) throw new Error('Could not find showZIMIndex in www/js/app.js');

function FakeNode (tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attrs = {};
    this._textContent = '';
    this.style = {};
    this.dataset = {};
    this.className = '';
    this.classList = { remove: () => {}, add: () => {} };
    this._innerHTML = '';
}
Object.defineProperty(FakeNode.prototype, 'textContent', {
    get () { return this._textContent; },
    set (val) {
        this._textContent = val;
        if (val === '') this.children = [];
    }
});
FakeNode.prototype.setAttribute = function (k, v) { this.attrs[k] = v; };
FakeNode.prototype.appendChild = function (child) {
    if (child.tagName === '#fragment') {
        this.children.push(...child.children);
    } else {
        this.children.push(child);
    }
};
FakeNode.prototype.addEventListener = function () {};
FakeNode.prototype.querySelectorAll = function () { return []; };
Object.defineProperty(FakeNode.prototype, 'innerHTML', {
    get () { return this._innerHTML; },
    set (val) {
        this._innerHTML = val;
        // Record any non-empty HTML injected straight into #zimDirEntryIndex so tests catch raw HTML concatenation
        if (this.id === 'zimDirEntryIndex') {
            this.children = [];
        }
    }
});

function setupHarness (entries, modalDisplay) {
    const docBody = new FakeNode('div');
    const zimIndex = new FakeNode('div');
    zimIndex.id = 'zimDirEntryIndex';
    const modal = new FakeNode('div');
    modal.style.display = modalDisplay;
    const footerBtn = new FakeNode('div');
    footerBtn._innerHTML = '<button></button>';
    const stub = new FakeNode('div');
    const elements = {
        mymodalVariableContent: docBody,
        zimDirEntryIndex: zimIndex,
        myModal: modal,
        extraModalFooterContent: footerBtn,
        articleListWithHeader: stub,
        modalTheme: stub
    };
    const document = {
        createElement: (tagName) => new FakeNode(tagName),
        createDocumentFragment: () => new FakeNode('#fragment'),
        getElementById: (id) => elements[id] || new FakeNode('div'),
        querySelectorAll: () => []
    };
    // eslint-disable-next-line no-new-func
    const createArticleListLinks = new Function('document', createLinksMatch[0] + '\nreturn createArticleListLinks;')(document);
    const uiUtil = {
        createArticleListLinks,
        clearSpinner: () => {},
        systemAlert: () => {}
    };
    const appstate = {
        search: {},
        selectedArchive: {
            isReady: () => true,
            findDirEntriesWithPrefixCaseSensitive: (_search, _opts, cb) => cb(entries, entries.length)
        }
    };
    const params = { maxSearchResultsSize: 25, alphaChar: 'A', omegaChar: 'Z', cssUITheme: 'light' };
    // eslint-disable-next-line no-new-func
    const showZIMIndex = new Function(
        'document', 'uiUtil', 'appstate', 'params', 'util', 'cssUIThemeGetOrSet', 'prefix', 'handleTitleClick',
        showIndexMatch[0] + '\nreturn showZIMIndex;'
    )(document, uiUtil, appstate, params, {}, () => 'light', { value: '' }, () => {});
    return { showZIMIndex, docBody, zimIndex };
}

function makeEntry (title, ns, url) {
    return {
        title,
        namespace: ns || 'A',
        url: url || 'Article',
        getTitleOrUrl: () => title,
        toStringId: () => `${ns || 'A'}/${url || 'Article'}`
    };
}

describe('showZIMIndex (#1066 follow-up)', function () {
    it('shows titles with angle brackets as text when opening the modal', function () {
        const title = 'In HTML5, why does the <source> tag use src and not href?';
        const { showZIMIndex, docBody, zimIndex } = setupHarness([makeEntry(title)], 'none');
        showZIMIndex(0, '');
        assert.ok(!docBody.innerHTML.includes('<source>'), 'title HTML must not be concatenated into innerHTML');
        assert.equal(zimIndex.children.length, 1);
        assert.equal(zimIndex.children[0].textContent, title);
        assert.equal(zimIndex.children[0].attrs.dirEntryId, encodeURIComponent('A/Article'));
    });

    it('replaces existing index entries as text when updating an open modal', function () {
        const title = 'Why is <img src=x onerror=alert(1)> parsed?';
        const { showZIMIndex, zimIndex } = setupHarness([makeEntry(title)], 'block');
        showZIMIndex(25, '');
        assert.equal(zimIndex.innerHTML, '', 'open modal update must not write entry titles via innerHTML');
        assert.equal(zimIndex.children.length, 1);
        assert.equal(zimIndex.children[0].textContent, title);
    });

    it('shows URLs with angle brackets as text in URL index mode', function () {
        const { showZIMIndex, zimIndex } = setupHarness([makeEntry('x', 'A', 'tag_<script>_test')], 'block');
        showZIMIndex(0, 'A/');
        assert.equal(zimIndex.innerHTML, '');
        assert.equal(zimIndex.children.length, 1);
        assert.equal(zimIndex.children[0].textContent, 'A/tag_<script>_test');
    });

    it('clears previous entries before appending new ones', function () {
        const { showZIMIndex, zimIndex } = setupHarness([makeEntry('First')], 'block');
        zimIndex.children.push(new FakeNode('a'));
        zimIndex.textContent = 'stale';
        showZIMIndex(0, '');
        assert.equal(zimIndex.textContent, '');
        assert.equal(zimIndex.children.length, 1);
        assert.equal(zimIndex.children[0].textContent, 'First');
    });
});
