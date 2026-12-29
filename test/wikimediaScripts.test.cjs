#!/usr/bin/env node
/**
 * Checks which scripts removeWikimediaScripts() in www/js/lib/uiUtil.js takes out of an article in a Wikimedia ZIM (#1058).
 *
 * Current archives need startup.js, which loads the script that opens and closes collapsible boxes. In older archives,
 * the MediaWiki scripts can break out of the article iframe, so there they must all still be removed (kiwix-js #972).
 *
 * Usage: npm test
 */

'use strict';
/* eslint-disable no-unused-vars */

const path = require('path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { loadModuleSource, createMockDocument } = require('./helpers.cjs');

const uiUtilSource = loadModuleSource(path.join(__dirname, '..', 'www', 'js', 'lib', 'uiUtil.js'));

function loadRemoveWikimediaScripts () {
    const mockDocument = createMockDocument();
    // eslint-disable-next-line no-eval
    return eval(`(function () {
        var document = mockDocument;
        var params = {};
        var appstate = {};
        var window = { innerHeight: 800 };
        ${uiUtilSource}
        return removeWikimediaScripts;
    })()`);
}

const removeWikimediaScripts = loadRemoveWikimediaScripts();

// The markup of wikipedia_en_all_maxi_2026-08
const configScript = '<script id="mwoffliner-jsConfigVars">document.documentElement.classList.replace(\'client-nojs\', \'client-js\')\n' +
    'RLCONF = {"wgBreakFrames":false,"wgPageName":"Dune"};</script>';
const startupScript = '<script async="" src="./_mw_/startup.js"></script>';
const zimScript = '<script src="./_res_/script.js"></script>';
const webpScript = '<script src="./_webp_/webpHandler.js"></script>';

describe('Scripts removed from articles in Wikimedia ZIMs (#1058)', function () {
    it('keeps startup.js if the archive has turned off the script that breaks out of the iframe', function () {
        assert.equal(removeWikimediaScripts(configScript + startupScript + zimScript), configScript + startupScript + zimScript);
    });

    it('still removes the other scripts from such an archive', function () {
        assert.equal(removeWikimediaScripts(configScript + webpScript + startupScript), configScript + startupScript);
    });

    it('removes all the MediaWiki scripts from an older archive (kiwix-js #972)', function () {
        // The markup of wiktionary_es_all_2025-03, which has wgBreakFrames set to true in jsConfigVars.js
        const scripts = ['jsConfigVars', 'startup', 'jquery,mediawiki', 'mediawiki.base', 'site', 'mediawiki.page.ready'].map(function (name) {
            return '<script src="../-/mw/' + name + '.js"></script>';
        }).join('\n');
        assert.equal(removeWikimediaScripts(scripts).trim(), '');
    });

    it('removes startup.js if the setting is true, or is only mentioned in the text of the article', function () {
        assert.equal(removeWikimediaScripts(configScript.replace('false', 'true') + startupScript), configScript.replace('false', 'true'));
        const text = '<script>var a = 1;</script><p>Set "wgBreakFrames":false in the configuration.</p>';
        assert.equal(removeWikimediaScripts(text + startupScript), text);
    });
});
