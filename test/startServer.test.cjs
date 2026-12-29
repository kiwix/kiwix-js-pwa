#!/usr/bin/env node
/**
 * Checks that the Electron app loads its window from the port its own server is bound to, when the first port it
 * tries is taken by another program.
 *
 * Express 5 calls the callback passed to listen() when listening fails, as well as when it succeeds. startServer()
 * in main.cjs must not take the first case for the second, or it loads the window from the wrong port.
 * The test uses the real Express, because it is Express's behaviour that matters here.
 *
 * Usage: npm test
 */

'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { it } = require('node:test');
const express = require('express');

// main.cjs cannot be loaded outside Electron, so take only the source of startServer()
const mainSource = fs.readFileSync(path.join(__dirname, '..', 'main.cjs'), 'utf8');
const startServerSource = mainSource.match(/startServer = (\([^)]*\) => \{[\s\S]*?\n {4}\});/)[1];

it('startServer creates the window once, on the port actually bound, if the first port is taken', { timeout: 5000 }, async function (t) {
    const takenPort = 3900;
    const servers = [http.createServer().listen(takenPort, '127.0.0.1')];
    t.after(() => servers.forEach((s) => s.close()));
    await once(servers[0], 'listening');

    const expressApp = express();
    const server = {
        listen: function (...args) {
            servers.push(expressApp.listen(...args));
            return servers[servers.length - 1];
        }
    };
    const windowPorts = [];
    // eslint-disable-next-line no-eval
    eval(`(function (server, windowPorts) {
        let port, mainWindow, expressServer;
        const connections = new Set(), console = { log () {}, error () {} };
        const store = { set () {}, delete () {} }, app = { quit () {} }, registerListeners = () => {};
        const createWindow = () => { mainWindow = {}; windowPorts.push(port); };
        const startServer = ${startServerSource};
        startServer(${takenPort}, '127.0.0.1');
    })`)(server, windowPorts);

    // Wait for the retry to succeed
    while (servers.length < 2 || !servers[servers.length - 1].listening) await sleep(10);
    const boundPort = servers[servers.length - 1].address().port;

    assert.notEqual(boundPort, takenPort);
    assert.deepEqual(windowPorts, [boundPort]);
});
