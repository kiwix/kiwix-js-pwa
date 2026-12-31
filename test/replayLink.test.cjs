'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { it } = require('node:test');
const { runInNewContext } = require('node:vm');
const { loadModuleSource } = require('./helpers.cjs');

const [handler] = loadModuleSource(path.join(__dirname, '../www/js/app.js')).match(/^function handleClickOnReplayLink \([\s\S]*?^}/m);

// Returns the path that is looked up in the archive when the user clicks on a link
async function getLookupPath (href, zimitPrefix) {
    const location = new URL('https://reader.test/www/index.html');
    const anchor = new URL(href);
    anchor.ownerDocument = { location: new URL('https://100r.co/site/home.html') };
    let lookup;
    const selectedArchive = {
        file: { name: 'archive.zim' },
        zimType: 'zimit2',
        zimitPrefix,
        zimitPseudoContentNamespace: 'C/',
        getDirEntryByPath: async function (zimUrl) { lookup = zimUrl; }
    };
    await runInNewContext(handler + '\nhandleClickOnReplayLink(event, anchor);', {
        window: { location },
        document: { location },
        appstate: { selectedArchive },
        params: { zimType: 'zimit2' },
        uiUtil: { warnAndOpenExternalLinkInNewTab () {} },
        event: { preventDefault () {}, stopPropagation () {} },
        console,
        anchor
    });
    return lookup;
}

it('Zimit2 links keep the replay prefix only in archives that use it', async function () {
    assert.equal(await getLookupPath('https://100r.co/site/about.html', '-/'), 'C/-/100r.co/site/about.html');
    assert.equal(await getLookupPath('https://reader.test/100r.co/site/about.html', '-/'), 'C/-/100r.co/site/about.html');
    assert.equal(await getLookupPath('https://tonedear.com/about', 'tonedear.com/'), 'C/tonedear.com/about');
});
