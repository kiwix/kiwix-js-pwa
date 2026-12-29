#!/usr/bin/env node
/**
 * Checks that createArticleListLinks() in www/js/lib/uiUtil.js shows search result titles as text (#1066, on-port of kiwix-js #1610).
 *
 * Usage: npm test
 */

'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const uiUtilSource = fs.readFileSync(path.join(__dirname, '..', 'www', 'js', 'lib', 'uiUtil.js'), 'utf8');
const match = uiUtilSource.match(/function createArticleListLinks \([^)]*\) \{[\s\S]*?\n\}/);
if (!match) throw new Error('Could not find createArticleListLinks in www/js/lib/uiUtil.js');

// A minimal stand-in for the DOM nodes that the links are built from
function FakeNode (tagName) {
    this.tagName = tagName;
    this.children = [];
    this.textContent = '';
}
FakeNode.prototype.setAttribute = function () {};
FakeNode.prototype.appendChild = function (child) { this.children.push(child); };
const document = { createElement: (tagName) => new FakeNode(tagName), createDocumentFragment: () => new FakeNode('#fragment') };

// eslint-disable-next-line no-new-func
const createArticleListLinks = new Function('document', match[0] + '\nreturn createArticleListLinks;')(document);
const entry = (title, snippet) => ({ title: title, snippet: snippet, toStringId: () => '0' });

describe('createArticleListLinks', () => {
    it('shows a title with angle brackets as text, with and without a snippet', () => {
        const title = 'In HTML5, why does the <source> tag use src and not href?';
        const [plain, withSnippet] = createArticleListLinks([entry(title), entry(title, 'A snippet')], 2, false).children;
        assert.equal(plain.textContent, title);
        assert.deepEqual(plain.children, []);
        assert.equal(withSnippet.children[0].tagName, 'strong');
        assert.equal(withSnippet.children[0].textContent, title);
    });

    it('removes the malformed tags from a title of an older Wikimedia archive', () => {
        const [link] = createArticleListLinks([entry('&lt;i>Giraffe&lt;/i> (album)')], 1, false).children;
        assert.equal(link.textContent, 'Giraffe (album)');
    });
});
