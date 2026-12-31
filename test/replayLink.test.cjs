'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { it } = require('node:test');
const { runInNewContext } = require('node:vm');
const { loadModuleSource } = require('./helpers.cjs');

const source = loadModuleSource(path.join(__dirname, '../www/js/app.js'));
const [handler] = source.match(/^function handleClickOnReplayLink \([\s\S]*?^}/m);

async function clickReplayLink ({ href, zimType = 'zimit2', zimitPrefix = '-/', entryPath, pdf }) {
    const location = new URL('https://reader.test/www/index.html');
    const anchor = new URL(href);
    anchor.ownerDocument = { location: new URL('https://100r.co/site/home.html') };
    const lookups = [];
    const warnings = [];
    const opened = [];
    const selectedArchive = {
        file: { name: 'archive.zim' },
        zimType,
        zimitPrefix,
        zimitPseudoContentNamespace: zimType === 'zimit' ? 'A/' : 'C/',
        async getDirEntryByPath (zimUrl, title, callback, followRedirects) {
            lookups.push({ zimUrl, followRedirects });
            return zimUrl === entryPath
                ? { url: zimUrl, getMimetype: () => pdf ? 'application/pdf' : 'text/html', getTitleOrUrl: () => 'About' }
                : null;
        }
    };
    const article = { contentWindow: {}, contentDocument: { getElementById: () => null } };
    let clicks = 0;
    let prevented = false;
    anchor.click = () => { clicks++; };
    const context = {
        window: { location, open: url => opened.push(url) },
        document: { location, getElementById: () => article },
        appstate: { selectedArchive },
        params: { zimType, windowOpener: 'tab', appType: 'PWA' },
        uiUtil: {
            pollSpinner () {},
            systemAlert (message) { throw new Error(message); },
            warnAndOpenExternalLinkInNewTab (ev, link) { warnings.push(link.href); }
        },
        console,
        util: { escapeHtml: value => value },
        clearFindInArticle () {},
        anchor,
        event: { preventDefault () { prevented = true; }, stopPropagation () {} }
    };
    await runInNewContext(handler + '\nhandleClickOnReplayLink(event, anchor);', context);
    return { anchor, clicks, lookups, opened, prevented, warnings };
}

const cases = [
    ['modern Zimit2 restores the replay marker for Hundred Rabbits About', 'https://100r.co/site/about.html', 'C/-/100r.co/site/about.html'],
    ['older Zimit2 keeps its unmarked layout', 'https://tonedear.com/about', 'C/tonedear.com/about', 'zimit2', 'tonedear.com/'],
    ['classic Zimit retains its namespace and escaped path', 'https://based.cooking/some%20recipe/', 'A/based.cooking/some%20recipe/', 'zimit', 'based.cooking/'],
    ['a same-host path already carrying the replay marker keeps one marker', 'https://reader.test/100r.co/site/about.html', 'C/-/100r.co/site/about.html'],
    ['an absolute local archive URL keeps its namespace and marker', 'https://reader.test/archive.zim/C/-/100r.co/site/about.html', 'C/-/100r.co/site/about.html'],
    ['an archive URL presented as an absolute host keeps its namespace and marker', 'https://archive.zim/C/-/100r.co/site/about.html', 'C/-/100r.co/site/about.html'],
    ['a query string remains part of the archive lookup', 'https://100r.co/search?q=about&lang=en', 'C/-/100r.co/search?q=about&lang=en'],
    ['an escaped Zimit2 path is decoded once', 'https://100r.co/site/caf%C3%A9%2520.html', 'C/-/100r.co/site/caf\u00e9%20.html']
];

for (const [name, href, entryPath, zimType, zimitPrefix] of cases) {
    it(name, async function () {
        const result = await clickReplayLink({ href, entryPath, zimType, zimitPrefix });
        assert.deepEqual(result.lookups, [{ zimUrl: entryPath, followRedirects: true }]);
        assert.equal(result.prevented, true);
        assert.equal(result.clicks, 1);
        assert.deepEqual(result.warnings, []);
        assert.equal(result.anchor.href, zimType === 'zimit' ? href : new URL('https://reader.test/archive.zim/' + entryPath).href);
    });
}

it('an uncaptured HTTPS link reaches the external link warning', async function () {
    const href = 'https://example.org/outside';
    const result = await clickReplayLink({ href });
    assert.deepEqual(result.lookups, [{ zimUrl: 'C/-/example.org/outside', followRedirects: true }]);
    assert.equal(result.prevented, true);
    assert.equal(result.clicks, 0);
    assert.deepEqual(result.warnings, [href]);
});

it('an archived PDF opens in a separate tab', async function () {
    const entryPath = 'C/-/100r.co/manual.pdf';
    const result = await clickReplayLink({ href: 'https://100r.co/manual.pdf', entryPath, pdf: true });
    assert.deepEqual(result.opened, ['https://reader.test/archive.zim/' + entryPath]);
    assert.equal(result.clicks, 0);
    assert.deepEqual(result.warnings, []);
});
