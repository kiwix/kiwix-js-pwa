#!/usr/bin/env node
/**
 * Checks that empty reads in www/js/lib/zimfile.js resolve to a Uint8Array, not an ArrayBuffer (#1033).
 *
 * Usage: npm test
 */

'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { stripModuleSyntax } = require('./helpers.cjs');

const ZIMFILE_JS = path.join(__dirname, '..', 'www', 'js', 'lib', 'zimfile.js');
// The multi-line export default block is cut off, since only ZIMFile itself is needed
const zimfileSource = stripModuleSyntax(fs.readFileSync(ZIMFILE_JS, 'utf8').split(/^export default \{/m)[0]);

// Each "file" is a Uint8Array, and FileCache reads straight from the archive parts
const util = {
    readFileSlice: function (file, begin, end) {
        return Promise.resolve(file.subarray(begin, end));
    },
    leftShift: function (int, bits) {
        return int * Math.pow(2, bits);
    }
};
const FileCache = {
    read: function (zimFile, begin, end) {
        return zimFile._readSplitSlice(begin, end);
    }
};

// eslint-disable-next-line no-eval
const ZIMFile = eval('(function (params, appstate, util, FileCache) {\n' + zimfileSource +
    '\nreturn ZIMFile;\n})')({}, {}, util, FileCache);

function part (bytes) {
    const data = Uint8Array.from(bytes);
    data.size = data.length;
    return data;
}

describe('zimfile empty reads (#1033)', function () {
    it('_readSplitSlice resolves to a Uint8Array for empty and multi-part slices', async function () {
        const zimFile = new ZIMFile([part([1, 2, 3]), part([4, 5, 6])]);

        const empty = await zimFile._readSplitSlice(10, 20);
        assert.ok(empty instanceof Uint8Array);
        assert.equal(empty.length, 0);

        const joined = await zimFile._readSplitSlice(1, 5);
        assert.deepEqual(Array.from(joined), [2, 3, 4, 5]);
    });

    it('blob resolves to a Uint8Array when the blob starts beyond the end of its cluster', async function () {
        // Cluster pointer list at 0 (cluster at 16, next cluster at 26), uncompressed cluster with one blob at offset 100
        const archive = new Uint8Array(32);
        archive[0] = 16;
        archive[8] = 26;
        archive[16] = 1;
        archive[17] = 100;
        archive[21] = 104;
        const zimFile = new ZIMFile([part(archive)]);
        zimFile.clusterPtrPos = 0;

        const data = await zimFile.blob(0, 0);
        assert.ok(data instanceof Uint8Array);
        assert.equal(data.length, 0);
    });
});
