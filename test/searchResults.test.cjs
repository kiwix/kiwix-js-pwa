#!/usr/bin/env node
/**
 * Checks the search results list built by populateListOfArticles() in www/js/app.js and
 * createArticleListLinks() in www/js/lib/uiUtil.js (#1066, on-port of kiwix-js #1610).
 *
 * Validates that:
 * - Titles are shown as typed, so that angle brackets (e.g. `<video>`) are not parsed as markup.
 * - Titles of entries with a snippet are bold.
 * - Bold and italics in malformed HTML characters (e.g. '&lt;i>') are still shown as bold and italics [openzim/mwoffliner #1797].
 * - URL-index searches show the namespace and URL of each entry.
 * - Each link keeps its encoded dirEntryId, class and role, and the list is cut to the requested length.
 *
 * Usage: npm test
 */

'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const APP_JS = path.join(__dirname, '..', 'www', 'js', 'app.js');
const UIUTIL_JS = path.join(__dirname, '..', 'www', 'js', 'lib', 'uiUtil.js');
const appSource = fs.readFileSync(APP_JS, 'utf8');
const uiUtilSource = fs.readFileSync(UIUTIL_JS, 'utf8');

function extractFunction (source, name, file) {
    const match = source.match(new RegExp('function ' + name + ' \\([^)]*\\) \\{[\\s\\S]*?\\n\\}'));
    if (!match) {
        throw new Error('Could not find ' + name + ' in ' + file);
    }
    return match[0];
}

const populateListOfArticlesSource = extractFunction(appSource, 'populateListOfArticles', 'www/js/app.js');
const createArticleListLinksMatch = uiUtilSource.match(/function createArticleListLinks \([^)]*\) \{[\s\S]*?\n\}/);
const appendTitleWithMarkupMatch = uiUtilSource.match(/function appendTitleWithMarkup \([^)]*\) \{[\s\S]*?\n\}/);

// Minimal stand-ins for the DOM nodes that the list is built from
function FakeText (data) {
    this.nodeType = 3;
    this.data = data;
}
Object.defineProperty(FakeText.prototype, 'textContent', {
    get: function () { return this.data; }
});

function FakeElement (tagName) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.className = '';
    this.style = {};
    this.parentNode = null;
}
FakeElement.prototype.appendChild = function (child) {
    // Like the real DOM, appending a fragment moves its children
    const nodes = child.tagName === '#FRAGMENT' ? child.children.splice(0) : [child];
    nodes.forEach(function (node) {
        node.parentNode = this;
        this.children.push(node);
    }, this);
    return child;
};
FakeElement.prototype.setAttribute = function (name, value) {
    this.attributes[name] = String(value);
};
FakeElement.prototype.getAttribute = function (name) {
    return name in this.attributes ? this.attributes[name] : null;
};
FakeElement.prototype.addEventListener = function () {};
FakeElement.prototype.descendants = function () {
    let found = [];
    this.children.forEach(function (child) {
        if (child.nodeType === 1) found = found.concat(child, child.descendants());
    });
    return found;
};
// Only supports the selector that populateListOfArticles uses
FakeElement.prototype.querySelectorAll = function (selector) {
    assert.equal(selector, 'a[dirEntryId]');
    return this.descendants().filter(function (el) { return el.tagName === 'A' && el.getAttribute('dirEntryId') !== null; });
};
Object.defineProperty(FakeElement.prototype, 'textContent', {
    get: function () { return this.children.map(function (child) { return child.textContent; }).join(''); },
    set: function (val) { this.children = [new FakeText(String(val))]; }
});
Object.defineProperty(FakeElement.prototype, 'innerHTML', {
    get: function () { return this._innerHTML || ''; },
    set: function (val) {
        this._innerHTML = val;
        // Like the real DOM, setting innerHTML replaces the children
        this.children = [];
    }
});

const fakeDocument = {
    createElement: function (tagName) { return new FakeElement(tagName); },
    createDocumentFragment: function () { return new FakeElement('#fragment'); },
    createTextNode: function (data) { return new FakeText(data); }
};

// The real createArticleListLinks (and its helper) from uiUtil.js, evaluated against the fake document
function loadCreateArticleListLinks () {
    if (!createArticleListLinksMatch || !appendTitleWithMarkupMatch) return undefined;
    // eslint-disable-next-line no-eval
    return eval('(function (document) {\n' + createArticleListLinksMatch[0] + '\n' + appendTitleWithMarkupMatch[0] +
        '\nreturn createArticleListLinks;\n})')(fakeDocument);
}

function dirEntry (title, options) {
    options = options || {};
    return {
        title: title,
        snippet: options.snippet,
        namespace: options.namespace || 'C',
        url: options.url || 'questions/1/' + title.toLowerCase().replace(/\W+/g, '-'),
        toStringId: function () { return '10|C|' + this.url + '|' + this.title; },
        getTitleOrUrl: function () { return this.title || this.url; }
    };
}

// Runs the real populateListOfArticles from app.js and returns the list of results it built
function populate (entries, options) {
    options = options || {};
    const elements = {
        articleListHeaderMessage: new FakeElement('div'),
        articleList: new FakeElement('div'),
        articleListWithHeader: new FakeElement('div')
    };
    const document = Object.assign({}, fakeDocument, {
        getElementById: function (id) { return elements[id] || null; }
    });
    const snippetCalls = [];
    const uiUtil = {
        createArticleListLinks: loadCreateArticleListLinks(),
        createSnippetElements: function (entriesArray, links, length) { snippetCalls.push({ links: links, length: length }); },
        attachArticleListEventListeners: function () {},
        clearSpinner: function () {}
    };
    const reportingSearch = { status: 'complete', type: 'basic', size: options.size || 50, searchUrlIndex: options.searchUrlIndex };
    const appstate = { search: reportingSearch };
    const params = { searchProvider: 'title' };
    const noop = function () {};
    // eslint-disable-next-line no-eval
    const populateListOfArticles = eval('(function (document, uiUtil, appstate, params, findDirEntryFromDirEntryIdAndLaunchArticleRead, searchDirEntriesFromPrefix, setTab) {\n' +
        populateListOfArticlesSource + '\nreturn populateListOfArticles;\n})')(document, uiUtil, appstate, params, noop, noop, noop);

    populateListOfArticles(entries, reportingSearch);

    const list = elements.articleList;
    return { list: list, links: list.querySelectorAll('a[dirEntryId]'), snippetCalls: snippetCalls };
}

const LANGDEV_TITLE = 'In HTML5, why does the `<source>` tag use the `src` attribute in `<video>` and `<audio>` elements, but it uses the `srcset` in a `<picture>` element?';

describe('populateListOfArticles search results (#1066)', function () {
    it('shows titles with angle brackets as typed', function () {
        const titles = [LANGDEV_TITLE, 'Comparison: a < b & c > d', '/// <reference path="..." />', 'Generics: List<T>'];
        const result = populate(titles.map(function (t) { return dirEntry(t); }));

        assert.deepEqual(result.links.map(function (a) { return a.textContent; }), titles);
        // No title is ever written as HTML into the list, so no elements are created from it
        assert.equal(result.list.innerHTML, '');
        result.links.forEach(function (a) {
            assert.deepEqual(a.descendants(), []);
        });
    });

    it('makes the title bold, as text, when the entry has a snippet', function () {
        const result = populate([dirEntry(LANGDEV_TITLE, { snippet: '...<b>In</b> HTML5...' }), dirEntry('No snippet')]);
        const strong = result.links[0].children[0];

        assert.equal(strong.tagName, 'STRONG');
        assert.equal(strong.textContent, LANGDEV_TITLE);
        assert.deepEqual(strong.descendants(), []);
        assert.deepEqual(result.links[1].descendants(), []);
        assert.equal(result.links[1].textContent, 'No snippet');
    });

    it('still shows bold and italics given in malformed HTML characters (openzim/mwoffliner #1797)', function () {
        const result = populate([
            dirEntry('&lt;i>Nature&lt;/i> (journal)'),
            dirEntry('The &lt;b>bold&lt;/b> and the &lt;i>italic&lt;/i>', { snippet: 'snippet' }),
            dirEntry('Not markup: a &lt; b')
        ]);

        const first = result.links[0];
        assert.equal(first.textContent, 'Nature (journal)');
        assert.deepEqual(first.descendants().map(function (el) { return el.tagName; }), ['I']);
        assert.equal(first.children[0].textContent, 'Nature');

        const second = result.links[1];
        assert.equal(second.textContent, 'The bold and the italic');
        assert.deepEqual(second.descendants().map(function (el) { return el.tagName; }), ['STRONG', 'B', 'I']);

        // Anything else is left as it is in the title
        assert.equal(result.links[2].textContent, 'Not markup: a &lt; b');
        assert.deepEqual(result.links[2].descendants(), []);
    });

    it('shows the namespace and URL in a URL-index search', function () {
        const result = populate([dirEntry('<video> title', { namespace: 'C', url: 'questions/<video>' })], { searchUrlIndex: true });

        assert.equal(result.links[0].textContent, 'C/questions/<video>');
        assert.deepEqual(result.links[0].descendants(), []);
    });

    it('keeps the encoded dirEntryId, class and role of each link, and passes the links to createSnippetElements', function () {
        const entry = dirEntry('Who\'s "quoted" <here>?');
        const result = populate([entry]);
        const link = result.links[0];

        assert.equal(link.getAttribute('dirEntryId'), encodeURIComponent(entry.toStringId()));
        assert.equal(decodeURIComponent(link.getAttribute('dirEntryId')), entry.toStringId());
        assert.equal(link.getAttribute('href'), '#');
        assert.equal(link.className, 'list-group-item');
        assert.equal(link.getAttribute('role'), 'option');
        assert.equal(result.snippetCalls.length, 1);
        assert.deepEqual(result.snippetCalls[0].links, result.links);
    });

    it('lists no more entries than the search size', function () {
        const entries = ['One', 'Two', 'Three', 'Four'].map(function (t) { return dirEntry(t); });
        const result = populate(entries, { size: 2 });

        assert.deepEqual(result.links.map(function (a) { return a.textContent; }), ['One', 'Two']);
        assert.equal(result.snippetCalls[0].length, 2);
    });
});
