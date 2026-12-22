#!/usr/bin/env node
/**
 * Checks that in-app library notices for Gutenberg and video ZIMs in www/js/lib/kiwixServe.js
 * only show Restricted-mode search instructions when in Restricted mode, close their <p> tags,
 * and reset white-space wrapping on #dl-panel-body so notices do not require horizontal scrolling.
 *
 * Usage: npm test
 */

'use strict';
/* eslint-disable no-unused-vars */

const path = require('path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { loadModuleSource } = require('./helpers.cjs');

const KIWIX_SERVE_JS = path.join(__dirname, '..', 'www', 'js', 'lib', 'kiwixServe.js');
const kiwixServeSource = loadModuleSource(KIWIX_SERVE_JS);

const SAMPLE_META4 = `<?xml version="1.0" encoding="UTF-8"?>
<metalink xmlns="urn:ietf:params:xml:ns:metalink">
  <file name="gutenberg_en_all_2025-11.zim">
    <size>1048576</size>
    <url priority="1">https://download.kiwix.org/zim/gutenberg/gutenberg_en_all_2025-11.zim</url>
  </file>
</metalink>`;

function makeElement (id) {
    return {
        id: id,
        innerHTML: '',
        href: '',
        value: 'All',
        style: { whiteSpace: 'nowrap', overflowWrap: '', display: '' },
        dataset: {},
        addEventListener: function () {},
        removeAttribute: function () {},
        getElementsByTagName: function () { return []; },
        getElementsByClassName: function () { return []; }
    };
}

function runRequest (url, options) {
    const opts = options || {};
    const panelBody = makeElement('dl-panel-body');
    const panelHeading = makeElement('dl-panel-heading');
    const downloadLinks = makeElement('downloadLinks');
    const serverResponse = makeElement('serverResponse');
    const elements = {
        'dl-panel-body': panelBody,
        'dl-panel-heading': panelHeading,
        downloadLinks: downloadLinks,
        serverResponse: serverResponse,
        preview: makeElement('preview')
    };

    const mockDocument = {
        getElementById: function (id) {
            return elements[id] || null;
        },
        querySelector: function () { return null; },
        querySelectorAll: function () { return []; }
    };

    const mockParams = {
        appType: opts.appType || 'PWA',
        contentInjectionMode: opts.contentInjectionMode || 'serviceworker',
        allowInternetAccess: true,
        packagedFile: '',
        kiwixCatalogCategories: 'https://opds.library.kiwix.org/catalog/v2/categories',
        kiwixCatalogEntries: 'https://opds.library.kiwix.org/catalog/v2/entries?count=-1',
        kiwixLibraryBrowser: 'https://browse.library.kiwix.org',
        kiwixStagingServer: 'https://staging.download.kiwix.org',
        kiwixMirrorServer: 'https://download.kiwix.org',
        kiwixDownloadMirrors: ['https://download.kiwix.org/zim/']
    };

    function MockXHR () {
        this.readyState = 0;
        this.status = 0;
        this.statusText = '';
        this.responseText = '';
        this.onreadystatechange = null;
    }
    MockXHR.prototype.open = function () {};
    MockXHR.prototype.abort = function () {};
    MockXHR.prototype.send = function () {
        this.readyState = 4;
        if (opts.simulateError) {
            this.status = 0;
            this.statusText = '';
        } else {
            this.status = 200;
            this.statusText = 'OK';
            this.responseText = SAMPLE_META4;
        }
        if (this.onreadystatechange) this.onreadystatechange();
    };

    /* eslint-disable no-eval */
    eval(`(function () {
        var document = mockDocument;
        var params = mockParams;
        var window = { location: { protocol: 'https:' } };
        var XMLHttpRequest = MockXHR;
        var util = { escapeHtml: function (s) { return String(s); } };
        var cache = {};
        var uiUtil = {};
        var settingsStore = {};
        var torrentClient = { isAvailable: function () { return false; } };
        var serverResponse = elements.serverResponse;
        var setTimeout = function () { return 0; };
        var clearTimeout = function () {};
        ${kiwixServeSource}
        requestXhttpData(${JSON.stringify(url)});
    })()`);
    /* eslint-enable no-eval */

    return { panelBody, panelHeading, downloadLinks };
}

describe('kiwixServe Gutenberg and video ZIM notices', function () {
    const gutenbergUrl = 'https://download.kiwix.org/zim/gutenberg/gutenberg_en_all_2025-11.zim.meta4';
    const gutenbergBooksUrl = 'https://lb.download.kiwix.org/zim/books/gutenberg_ja_all_2026-11a.zim.meta4';
    const otherBookUrl = 'https://lb.download.kiwix.org/zim/books/litterature-jeunesse-libre.fr_fr_all_2026-11.zim.meta4';
    const videosUrl = 'https://download.kiwix.org/zim/ted/ted_en_all_2025-11.zim.meta4';

    it('hides the Gutenberg Restricted-mode notice in ServiceWorker mode', function () {
        const { panelBody } = runRequest(gutenbergUrl, { contentInjectionMode: 'serviceworker' });
        assert.doesNotMatch(panelBody.innerHTML, /Restricted mode/i);
        assert.doesNotMatch(panelBody.innerHTML, /You can read Gutenberg books in this app/i);
    });

    it('shows a closed-paragraph Gutenberg notice in Restricted mode', function () {
        const { panelBody } = runRequest(gutenbergUrl, { contentInjectionMode: 'jquery' });
        assert.match(panelBody.innerHTML, /<p>You can read Gutenberg books in this app[\s\S]*Restricted mode\.<\/p>/);
    });

    it('matches /zim/books/gutenberg_… links in Restricted mode only', function () {
        const sw = runRequest(gutenbergBooksUrl, { contentInjectionMode: 'serviceworker' });
        assert.doesNotMatch(sw.panelBody.innerHTML, /You can read Gutenberg books in this app/i);

        const jq = runRequest(gutenbergBooksUrl, { contentInjectionMode: 'jquery' });
        assert.match(jq.panelBody.innerHTML, /<p>You can read Gutenberg books in this app[\s\S]*Restricted mode\.<\/p>/);
        assert.equal(jq.panelBody.style.whiteSpace, 'normal');
        assert.equal(jq.panelBody.style.overflowWrap, 'break-word');

        const other = runRequest(otherBookUrl, { contentInjectionMode: 'jquery' });
        assert.doesNotMatch(other.panelBody.innerHTML, /You can read Gutenberg books in this app/i);
    });

    it('wraps prose inside #dl-panel-body when rendering metalink details', function () {
        const { panelBody } = runRequest(gutenbergUrl, { contentInjectionMode: 'jquery' });
        assert.equal(panelBody.style.whiteSpace, 'normal');
        assert.equal(panelBody.style.overflowWrap, 'break-word');
    });

    it('wraps prose inside #dl-panel-body when rendering missing-metalink fallback links', function () {
        const { panelBody } = runRequest(gutenbergUrl, { simulateError: true });
        assert.equal(panelBody.style.whiteSpace, 'normal');
        assert.equal(panelBody.style.overflowWrap, 'break-word');
    });

    it('gates only the Restricted-mode paragraph for UWP video ZIMs', function () {
        const sw = runRequest(videosUrl, { appType: 'UWP', contentInjectionMode: 'serviceworker' });
        assert.match(sw.panelBody.innerHTML, /IMPORTANT: <b>VIDEOS<\/b>/);
        assert.doesNotMatch(sw.panelBody.innerHTML, /Restricted mode/i);

        const jq = runRequest(videosUrl, { appType: 'UWP', contentInjectionMode: 'jquery' });
        assert.match(jq.panelBody.innerHTML, /IMPORTANT: <b>VIDEOS<\/b>/);
        assert.match(jq.panelBody.innerHTML, /<p>Please note if you cannot switch to Service Worker mode[\s\S]*Restricted mode\.<\/p>/);
    });
});
