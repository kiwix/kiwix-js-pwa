#!/usr/bin/env node
/**
 * Checks the Table of Contents built by setupTableOfContents() in www/js/app.js (#1046).
 *
 * Validates that setupTableOfContents:
 * - Shows heading text as typed, so that angle brackets (e.g. Uppercase<StringType>) are not parsed as markup,
 *   and keeps heading ids with quotes intact.
 * - Sets the font-size percentages for h1, h2, h3 and h4 headings, and skips headings below h4.
 * - Hides the dropup when there is at most one heading.
 * - Reads the headings from the nested #replay_iframe of classic Zimit archives in ServiceWorker mode.
 * - Closes the ToC when a new article loads.
 * - Doesn't let a click on an entry follow its href="#", which would add an entry to the browser's history.
 *
 * Usage: npm test
 */

'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const APP_JS = path.join(__dirname, '..', 'www', 'js', 'app.js');
const appSource = fs.readFileSync(APP_JS, 'utf8');
const match = appSource.match(/function setupTableOfContents \(\) \{[\s\S]*?\n\}/);
if (!match) {
    throw new Error('Could not find setupTableOfContents in www/js/app.js');
}

// A minimal stand-in for the DOM elements that setupTableOfContents creates and reads
function FakeElement (tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.listeners = {};
    this.textContent = '';
    this.classList = {
        classes: new Set(['btn-default']),
        add: function (cls) { this.classes.add(cls); },
        remove: function (cls) { this.classes.delete(cls); }
    };
}
FakeElement.prototype.appendChild = function (child) {
    this.children.push(child);
    return child;
};
FakeElement.prototype.addEventListener = function (type, handler) {
    this.listeners[type] = handler;
};
FakeElement.prototype.getElementsByTagName = function (tagName) {
    let found = [];
    this.children.forEach(function (child) {
        if (child.tagName === tagName.toUpperCase()) found.push(child);
        found = found.concat(child.getElementsByTagName(tagName));
    });
    return found;
};
Object.defineProperty(FakeElement.prototype, 'innerHTML', {
    get: function () { return this._innerHTML || ''; },
    set: function (val) {
        this._innerHTML = val;
        // Like the real DOM, setting innerHTML replaces the children
        this.children = [];
    }
});

// Builds an article document whose headings the mocked uiUtil.ToC returns
function createArticleDoc (headings) {
    const elements = {};
    headings.forEach(function (h) {
        const el = new FakeElement(h.tagName);
        el.scrolledIntoView = false;
        el.scrollIntoView = function () { this.scrolledIntoView = true; };
        elements[h.id] = el;
    });
    return {
        headings: headings,
        getElementById: function (id) { return elements[id] || null; }
    };
}

function createTocEnvironment (headings, options) {
    options = options || {};
    const articleDoc = createArticleDoc(headings);
    const articleWindow = { scrollBy: function () {}, focus: function () {} };
    let articleContent;
    if (options.zimit) {
        // Classic Zimit in ServiceWorker mode: the outer document only holds the #replay_iframe
        const replayIframe = { contentDocument: articleDoc, contentWindow: articleWindow };
        const wrapperDoc = createArticleDoc([]);
        wrapperDoc.getElementById = function (id) { return id === 'replay_iframe' ? replayIframe : null; };
        articleContent = { contentDocument: wrapperDoc, contentWindow: {} };
    } else {
        articleContent = { contentDocument: articleDoc, contentWindow: articleWindow };
    }
    const dropupElement = new FakeElement('button');
    const ToCList = new FakeElement('ul');
    ToCList.style.display = options.tocOpen ? 'block' : 'none';
    const mockDocument = {
        getElementById: function (id) {
            if (id === 'articleContent') return articleContent;
            if (id === 'dropup') return dropupElement;
            if (id === 'ToCList') return ToCList;
            return null;
        },
        createElement: function (tagName) {
            return new FakeElement(tagName);
        }
    };
    const uiUtil = {
        ToC: function (doc) {
            this.getHeadingObjects = function () {
                return doc.headings.map(function (h) {
                    return { id: h.id, textContent: h.textContent, tagName: h.tagName };
                });
            };
        }
    };
    const util = { closest: function () { return null; } };
    const params = {
        relativeFontSize: options.relativeFontSize || 100,
        relativeUIFontSize: 100
    };
    const window = { innerHeight: 800 };
    const openOrCloseAllSections = function () {};
    const setTimeout = function () {};

    // eslint-disable-next-line no-eval
    const setupTableOfContents = eval('(function (document, uiUtil, util, params, dropup, window, openOrCloseAllSections, setTimeout) {\n' +
        match[0] + '\nreturn setupTableOfContents;\n})')(mockDocument, uiUtil, util, params, dropupElement, window, openOrCloseAllSections, setTimeout);

    setupTableOfContents();

    return {
        articleDoc: articleDoc,
        dropupElement: dropupElement,
        ToCList: ToCList,
        items: ToCList.children,
        links: ToCList.getElementsByTagName('a')
    };
}

describe('setupTableOfContents (#1046)', function () {
    it('shows heading text as typed and keeps heading ids intact', function () {
        const headings = [
            { id: 'heading-intro', textContent: 'Introduction', tagName: 'H1' },
            { id: 'heading-types', textContent: 'Uppercase<StringType>', tagName: 'H2' },
            { id: 'heading-"quote"', textContent: 'Comparison: a < b & c > d', tagName: 'H3' },
            { id: 'heading-ref', textContent: '/// <reference path="..." />', tagName: 'H4' }
        ];
        const env = createTocEnvironment(headings);

        assert.deepEqual(env.links.map(function (a) { return a.textContent; }), headings.map(function (h) { return h.textContent; }));
        assert.deepEqual(env.links.map(function (a) { return a.dataset.headingId; }), headings.map(function (h) { return h.id; }));
        // No heading text is ever written as HTML into the list
        assert.equal(env.ToCList.innerHTML, '');
    });

    it('sets the font size of each entry from its heading level', function () {
        const headings = [
            { id: 'a', textContent: 'A', tagName: 'H1' },
            { id: 'b', textContent: 'B', tagName: 'H2' },
            { id: 'c', textContent: 'C', tagName: 'H3' },
            { id: 'd', textContent: 'D', tagName: 'H4' }
        ];
        assert.deepEqual(createTocEnvironment(headings).items.map(function (li) { return li.style.fontSize; }),
            ['100%', '90%', '80%', '70%']);
        assert.deepEqual(createTocEnvironment(headings, { relativeFontSize: 120 }).items.map(function (li) { return li.style.fontSize; }),
            ['120%', '108%', '96%', '84%']);
    });

    it('skips headings below h4 (h5 and h6)', function () {
        const headings = [
            { id: 'h1', textContent: 'Main', tagName: 'H1' },
            { id: 'h2', textContent: 'Sub', tagName: 'H2' },
            { id: 'h5', textContent: 'Deep Sub 5', tagName: 'H5' },
            { id: 'h6', textContent: 'Deep Sub 6', tagName: 'H6' }
        ];
        const env = createTocEnvironment(headings);
        assert.deepEqual(env.links.map(function (a) { return a.textContent; }), ['Main', 'Sub']);
    });

    it('hides dropup and ToCList when there is at most one heading', function () {
        const envSingle = createTocEnvironment([{ id: 'h1', textContent: 'Only Heading', tagName: 'H1' }]);
        assert.equal(envSingle.ToCList.style.visibility, 'hidden');
        assert.equal(envSingle.dropupElement.style.pointerEvents, 'none');

        const envEmpty = createTocEnvironment([]);
        assert.equal(envEmpty.ToCList.style.visibility, 'hidden');
        assert.equal(envEmpty.dropupElement.style.pointerEvents, 'none');
    });

    it('reads the headings from the nested #replay_iframe of a classic Zimit article', function () {
        const headings = [
            { id: 'x', textContent: 'First', tagName: 'H1' },
            { id: 'y', textContent: 'Second', tagName: 'H2' }
        ];
        const env = createTocEnvironment(headings, { zimit: true });
        assert.equal(env.ToCList.style.visibility, 'visible');
        assert.deepEqual(env.links.map(function (a) { return a.textContent; }), ['First', 'Second']);
    });

    it('closes the ToC when a new article loads', function () {
        const headings = [
            { id: 'x', textContent: 'First', tagName: 'H1' },
            { id: 'y', textContent: 'Second', tagName: 'H2' }
        ];
        assert.equal(createTocEnvironment(headings, { tocOpen: true }).ToCList.style.display, 'none');
        // Also when the new article has no ToC
        assert.equal(createTocEnvironment([], { tocOpen: true }).ToCList.style.display, 'none');
    });

    it('scrolls to the heading on click without following href="#"', function () {
        const headings = [
            { id: 'x', textContent: 'First', tagName: 'H1' },
            { id: 'y', textContent: 'Second', tagName: 'H2' }
        ];
        const env = createTocEnvironment(headings, { tocOpen: true });
        let defaultPrevented = false;
        const link = env.links[1];
        link.listeners.click.call(link, { preventDefault: function () { defaultPrevented = true; } });
        assert.equal(defaultPrevented, true);
        assert.equal(env.articleDoc.getElementById('y').scrolledIntoView, true);
        assert.equal(env.ToCList.style.display, 'none');
    });

    it('opens and closes the ToC from the dropup without following its href="#"', function () {
        const dropupMatch = appSource.match(/dropup\.addEventListener\('click', function \(event\) \{[\s\S]*?\n\}\);/);
        assert.ok(dropupMatch, 'Could not find the dropup click listener in www/js/app.js');
        const ToCList = new FakeElement('ul');
        ToCList.style.display = 'none';
        const dropup = new FakeElement('a');
        const document = { getElementById: function (id) { return id === 'ToCList' ? ToCList : null; } };
        // eslint-disable-next-line no-eval
        eval('(function (document, dropup) {\n' + dropupMatch[0] + '\n})')(document, dropup);

        let prevented = 0;
        const event = { preventDefault: function () { prevented++; } };
        dropup.listeners.click(event);
        assert.equal(ToCList.style.display, 'block');
        dropup.listeners.click(event);
        assert.equal(ToCList.style.display, 'none');
        assert.equal(prevented, 2);
    });
});

describe('uiUtil.ToC heading ids', function () {
    const UIUTIL_JS = path.join(__dirname, '..', 'www', 'js', 'lib', 'uiUtil.js');
    const tocMatch = fs.readFileSync(UIUTIL_JS, 'utf8').match(/function TableOfContents \(articleDoc\) \{[\s\S]*?\n\}/);
    if (!tocMatch) {
        throw new Error('Could not find TableOfContents in www/js/lib/uiUtil.js');
    }
    // eslint-disable-next-line no-eval
    const TableOfContents = eval('(function () {\n' + tocMatch[0] + '\nreturn TableOfContents;\n})()');

    function heading (tagName, id, innerHTML, textContent) {
        return { tagName: tagName, id: id, innerHTML: innerHTML, textContent: textContent };
    }

    it('keeps existing ids, and the id of an element inside the heading', function () {
        const headings = [
            heading('H1', 'top', 'Top', 'Top'),
            heading('H2', '', '<span class="mw-headline" id="History">History</span>', 'History')
        ];
        const objs = new TableOfContents({ querySelectorAll: function () { return headings; } }).getHeadingObjects();
        assert.deepEqual(objs.map(function (o) { return o.id; }), ['top', 'History']);
        assert.equal(headings[1].id, '', 'does not change a heading whose inner element has the id');
    });

    it('generates an id for a heading that has none, and sets it on the heading', function () {
        const headings = [
            heading('H1', '', 'An encyclopedia of philosophy', 'An encyclopedia of philosophy'),
            heading('H2', '', 'C++ &amp; Rust: <i>a</i> comparison', '  C++ & Rust: a  comparison ')
        ];
        const objs = new TableOfContents({ querySelectorAll: function () { return headings; } }).getHeadingObjects();
        assert.deepEqual(objs.map(function (o) { return o.id; }), ['pph-0-an-encyclopedia-of-philosophy', 'pph-1-c-rust-a-comparison']);
        assert.deepEqual(headings.map(function (h) { return h.id; }), objs.map(function (o) { return o.id; }));
    });
});
