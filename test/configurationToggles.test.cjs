/**
 * Keyboard and pointer activation of the Configuration panels (#1076).
 * Native buttons dispatch click for Enter, Space and pointer activation.
 */

'use strict';
/* eslint-disable no-unused-vars */

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { loadModuleSource, createMockDocument } = require('./helpers.cjs');

const www = path.join(__dirname, '..', 'www');
const uiUtilSource = loadModuleSource(path.join(www, 'js/lib/uiUtil.js'));

function setup (appCache = true) {
    const toggle = Object.assign(new EventTarget(), { textContent: '▷ Open all' });
    const panels = ['displaySettingsDiv', 'imageSettingsDiv', 'expertSettingsDiv', 'apiStatusDiv'];
    const headings = panels.map(id => {
        const attributes = {};
        return Object.assign(new EventTarget(), {
            parentElement: { id, style: {} },
            nextElementSibling: { style: {} },
            getAttribute: name => attributes[name],
            setAttribute: (name, value) => { attributes[name] = String(value); }
        });
    });
    const mockDocument = createMockDocument({
        querySelectorAll: () => headings,
        getElementById: id => id === 'btnToggleSettings' ? toggle : null
    });

    /* eslint-disable no-eval */
    eval(`(function () {
        var document = mockDocument;
        var window = { innerHeight: 800 };
        var params = { appCache: appCache };
        var appstate = {};
        ${uiUtilSource}
        setupConfigurationToggles();
    })()`);
    /* eslint-enable no-eval */

    function checkPanels (expected) {
        headings.forEach((heading, i) => {
            assert.equal(heading.getAttribute('aria-expanded'), String(expected[i]), panels[i]);
            assert.equal(heading.nextElementSibling.style.display !== 'none', expected[i], panels[i]);
        });
    }
    return { toggle, headings, checkPanels, mockDocument };
}

describe('Configuration panel buttons', function () {
    it('uses native buttons for all panel headings so Tab, Enter and Space work', function () {
        const html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
        const headers = html.match(/<[^>]+class="card-header"[^>]*>/g);
        assert.ok(headers && headers.length);
        for (const header of headers) assert.match(header, /^<button\b[^>]*type="button"/);
    });

    it('toggles all panels once per click and leaves API Status open on Close all', function () {
        const { toggle, checkPanels } = setup();
        toggle.dispatchEvent(new Event('mousedown'));
        checkPanels([true, false, false, true]);
        toggle.dispatchEvent(new Event('click'));
        assert.match(toggle.textContent, /Close all/);
        checkPanels([true, true, true, true]);
        toggle.dispatchEvent(new Event('click'));
        assert.match(toggle.textContent, /Open all/);
        checkPanels([false, false, false, true]);
    });

    it('keeps the focused button in view when a preceding panel collapses', function () {
        const { headings, mockDocument } = setup();
        mockDocument.activeElement = headings[1];
        let scrolled;
        headings[1].scrollIntoView = function (options) { scrolled = options.block; };
        headings[1].dispatchEvent(new Event('click'));
        assert.equal(scrolled, 'nearest');
    });

    it('updates the expanded state of both the activated panel and the one it closes', function () {
        const { headings, checkPanels } = setup();
        checkPanels([true, false, false, true]);
        for (const heading of headings) {
            assert.ok(heading.nextElementSibling.id);
            assert.equal(heading.getAttribute('aria-controls'), heading.nextElementSibling.id);
        }
        headings[1].dispatchEvent(new Event('click'));
        checkPanels([false, true, false, true]);
        headings[1].dispatchEvent(new Event('click'));
        checkPanels([false, false, false, true]);
    });

    it('keeps Troubleshooting open in Developer Mode when another panel opens', function () {
        const { headings, checkPanels } = setup(false);
        headings[1].dispatchEvent(new Event('click'));
        checkPanels([false, true, true, true]);
    });
});
