/*!
 * app.js : The main Kiwix User Interface implementation
 * This file handles the interaction between the Kiwix JS back end and the user
 *
 * Copyright 2013-2024 Jaifroid, Mossroy and contributors
 * Licence GPL v3:
 *
 * This file is part of Kiwix.
 *
 * Kiwix is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public Licence as published by
 * the Free Software Foundation, either version 3 of the Licence, or
 * (at your option) any later version.
 *
 * Kiwix is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public Licence for more details.
 *
 * You should have received a copy of the GNU General Public Licence
 * along with Kiwix (file LICENSE-GPLv3.txt).  If not, see <http://www.gnu.org/licenses/>
 */

'use strict';

/* eslint-disable indent, eqeqeq */

// import styles from '../css/app.css' assert { type: "css" };
// import bootstrap from '../css/bootstrap.min.css' assert { type: "css" };
import zimArchiveLoader from './lib/zimArchiveLoader.js';
import uiUtil from './lib/uiUtil.js';
import popovers from './lib/popovers.js';
import util from './lib/util.js';
import utf8 from './lib/utf8.js';
import cache from './lib/cache.js';
import images from './lib/images.js';
import settingsStore from './lib/settingsStore.js';
import transformStyles from './lib/transformStyles.js';
import transformZimit from './lib/transformZimit.js';
import kiwixServe from './lib/kiwixServe.js';
import torrentClient from './lib/torrentClient.js';
import updater from './lib/updater.js';
import resetApp from './lib/resetApp.js';
import articleHistory from './lib/articleHistory.js';

// Import stylesheets programmatically
// document.adoptedStyleSheets = [styles, bootstrap];

/**
 * Define global state variables:
 */

// The global parameter and app state objects are defined in init.js
/* global params, appstate, assetsCache, electronAPI, Windows, webpMachine, dialog, LaunchParams, launchQueue, abstractFilesystemAccess, MSApp */

// Placeholders for the article container, the article window, the article DOM and some UI elements
var articleContainer = document.getElementById('articleContent');
articleContainer.kiwixType = 'iframe';
var articleWindow = articleContainer.contentWindow;
var articleDocument;
var scrollbox = document.getElementById('scrollbox');
var prefix = document.getElementById('prefix');

// The following variables are used to store the current article and its state

var messageChannelWaiting = false;
var transformedHTML = '';
var transDirEntry = null;

/**
 * @type ZIMArchive
 */
appstate.selectedArchive = null;

// An object to hold the current search and its state (allows cancellation of search across modules)
appstate['search'] = {
    prefix: '', // A field to hold the original search string
    status: '', // The status of the search: ''|'init'|'interim'|'cancelled'|'complete'
    type: '' // The type of the search: 'basic'|'full' (set automatically in search algorithm)
};

// A parameter to determine the Settings Store API in use (we need to nullify before testing
// because params.storeType is also set in a preliminary way in init.js)
params['storeType'] = null;
params['storeType'] = settingsStore.getBestAvailableStorageAPI();

// A parameter to determine whether the webkitdirectory API is available
params['webkitdirectory'] = util.webkitdirectorySupported();

// Signals that the OS launched the app by double-clicking on a ZIM, and that the archive in question is
// therefore already on its way. It tells the startup autoload and getNativeFSHandle() not to restore the
// last-used archive as well, which would otherwise load an archive (and run the source verification
// dialogue) a second time [kiwix-js-pwa #915]. In Electron the path is available synchronously from the
// preload script (the IPC message that actually opens it only arrives once the page has loaded); in the
// PWA it is set by the File Handling API's launchQueue consumer (see @LAUNCH QUEUE below), which runs
// before the autoload because launchQueue.setConsumer() invokes it with any queued files straight away
var launchedWithFile = !!(window.electronAPI && electronAPI.launchFilePath);

// Retrieve UWP launch arguments when the app is started by double-clicking on a file
if (typeof Windows !== 'undefined' && Windows.UI && Windows.UI.WebUI && Windows.UI.WebUI.WebUIApplication) {
    Windows.UI.WebUI.WebUIApplication.addEventListener('activated', function (eventArgs) {
        if (eventArgs.kind === Windows.ApplicationModel.Activation.ActivationKind.file) {
            params.storedFile = eventArgs.files[0].name || '';
            if (params.storedFile) {
                params.pickedFile = eventArgs.files[0];
                params.storedFilePath = eventArgs.files[0].path;
                console.log('App was activated with a file: ' + params.storedFile);
                processPickedFileUWP(params.pickedFile);
            }
        }
    }, false);
}

// At launch, we set the correct content injection mode
// Failsafe for the Windows XP version of NW.js: reset the app to Restricted mode, because it cannot run in SW mode
setContentInjectionMode(params.isNWJSXP ? 'jquery' : params.contentInjectionMode);

// Test caching capability
cache.test(function () {});

// Unique identifier of the article expected to be displayed
appstate.expectedArticleURLToBeDisplayed = '';
// Check if we have managed to switch to PWA mode (if running UWP app)
// DEV: we do this in init.js, but sometimes it doesn't seem to register, so we do it again once the app has fully launched
if (/UWP\|PWA/.test(params.appType) && /^http/i.test(window.location.protocol)) {
    // We are in a PWA, so signal success
    params.localUWPSettings.PWA_launch = 'success';
}
// Make Configuration headings collapsible
uiUtil.setupConfigurationToggles();

/**
 * Resize the IFrame height, so that it fills the whole available height in the window
 * @param {Boolean} reload Allows reload of the app on resize
 */
function resizeIFrame (reload) {
    // console.debug('Resizing iframe...');
    // Re-enable top-level scrolling
    var configuration = document.getElementById('configuration');
    var about = document.getElementById('about');
    var welcomeText = document.getElementById('welcomeText');
    var headerHeight = document.getElementById('top').getBoundingClientRect().height;
    var footerHeight = document.getElementById('footer').getBoundingClientRect().height;
    if (configuration.style.display === 'none' && about.style.display === 'none' &&
        // Don't collapse the scrollbox if user is interacting with search or if welcome text is visible
        prefix !== document.activeElement && !appstate.snippetInteractionFlag &&
        welcomeText.style.display === 'none') {
        scrollbox.style.height = 0;
    } else {
        scrollbox.style.height = window.innerHeight - headerHeight - footerHeight + 'px';
    }
    uiUtil.showSlidingUIElements();
    var ToCList = document.getElementById('ToCList');
    if (typeof ToCList !== 'undefined') {
        ToCList.style.maxHeight = ~~(window.innerHeight * 0.75) + 'px';
    }
    if (window.outerWidth <= 470) {
        document.getElementById('dropupContainer').classList.remove('col-4');
        document.getElementById('dropupContainer').classList.add('col-3');
        if (window.outerWidth <= 360) {
            document.getElementById('btnTop').classList.remove('col-2');
            document.getElementById('btnTop').classList.add('col-1');
        } else {
            document.getElementById('btnTop').classList.remove('col-1');
            document.getElementById('btnTop').classList.add('col-2');
        }
    } else {
        document.getElementById('dropupContainer').classList.remove('col-3');
        document.getElementById('dropupContainer').classList.add('col-4');
        document.getElementById('btnTop').classList.remove('col-1');
        document.getElementById('btnTop').classList.add('col-2');
    }
    if (settingsStore.getItem('reloadDispatched') === 'true') {
        setTimeout(function () {
            settingsStore.removeItem('reloadDispatched');
        }, 1000);
    } else if (reload && params.resetDisplayOnResize) {
        settingsStore.setItem('reloadDispatched', true, Infinity);
        window.location.reload();
        console.log('So long, and thanks for all the fish!');
        return;
    }
    removePageMaxWidth();
    checkToolbar();
}

window.onresize = function () {
    resizeIFrame(true);
    // Check whether fullscreen icon needs to be updated
    setDynamicIcons();
    // We need to load any images exposed by the resize
    var scrollFunc = document.getElementById('articleContent').contentWindow;
    scrollFunc = scrollFunc ? scrollFunc.onscroll : null;
    if (scrollFunc) scrollFunc();
};

// Define behavior of HTML elements

if (params.navButtonsPos === 'top') {
    // User has requested navigation buttons should be at top, so we need to swap them
    var btnBack = document.getElementById('btnBack');
    var btnBackAlt = document.getElementById('btnBackAlt');
    btnBack.id = 'btnBackAlt';
    btnBackAlt.id = 'btnBack';
    btnBackAlt.style.display = 'inline';
    btnBack.style.display = 'none';
    var btnForward = document.getElementById('btnForward');
    var btnForwardAlt = document.getElementById('btnForwardAlt');
    btnForward.id = 'btnForwardAlt';
    btnForwardAlt.id = 'btnForward';
    btnForwardAlt.style.display = 'inline';
    btnForward.style.display = 'none';
    var btnRandom = document.getElementById('btnRandomArticle');
    var btnRandomAlt = document.getElementById('btnRandomArticleAlt');
    btnRandom.id = 'btnRandomArticleAlt';
    btnRandomAlt.id = 'btnRandomArticle';
    btnRandom.style.display = 'none';
    btnRandomAlt.style.display = 'inline';
    var btnToggleTheme = document.getElementById('btnToggleTheme');
    var btnToggleThemeAlt = document.getElementById('btnToggleThemeAlt');
    btnToggleTheme.id = 'btnToggleThemeAlt';
    btnToggleThemeAlt.id = 'btnToggleTheme';
    btnToggleTheme.style.display = 'none';
    btnToggleThemeAlt.style.display = 'inline';
}

// Process pointerup events (used for checking if mouse back / forward buttons have been clicked)
function onPointerUp (e) {
    if (typeof e === 'object') {
        if (e.button === 3) {
            document.getElementById('btnBack').click();
        }
        if (e.button === 4) {
            document.getElementById('btnForward').click();
        }
    }
}

if (/UWP/.test(params.appType)) document.body.addEventListener('pointerup', onPointerUp);

document.getElementById('searchArticles').addEventListener('click', function () {
    if (!appstate.selectedArchive || !appstate.selectedArchive.isReady()) return;
    var val = prefix.value;
    // Do not initiate the same search if it is already in progress
    if (appstate.search.prefix === val && !/^(cancelled|complete)$/.test(appstate.search.status)) return;
    document.getElementById('welcomeText').style.display = 'none';
    document.querySelectorAll('.alert').forEach(function (el) {
        el.style.display = 'none';
    });
    uiUtil.pollSpinner();
    pushBrowserHistoryState(null, val);
    // Initiate the search
    searchDirEntriesFromPrefix(val);
    clearFindInArticle();
    // Re-enable top-level scrolling
    var headerHeight = document.getElementById('top').getBoundingClientRect().height;
    var footerHeight = document.getElementById('footer').getBoundingClientRect().height;
    scrollbox.style.height = window.innerHeight - headerHeight - footerHeight + 'px';
});
document.getElementById('formArticleSearch').addEventListener('submit', function () {
    document.getElementById('searchArticles').click();
});
// Handle keyboard events in the prefix (article search) field
var keyPressHandled = false;
prefix.addEventListener('keydown', function (e) {
// If user presses Escape...
// IE11 returns "Esc" and the other browsers "Escape"; regex below matches both
    if (/^Esc/.test(e.key)) {
        // Hide the article list
        e.preventDefault();
        document.getElementById('articleListWithHeader').style.display = 'none';
        document.getElementById('articleContent').focus();
        document.getElementById('mycloseMessage').click(); // This is in case the modal box is showing with an index search
        keyPressHandled = true;
    }
    // Arrow-key selection code adapted from https://stackoverflow.com/a/14747926/9727685
    // IE11 produces "Down" instead of "ArrowDown" and "Up" instead of "ArrowUp"
    if (/^((Arrow)?(Down|Up|Left|Right)|Enter)$/.test(e.key)) {
        // User pressed Down arrow, Up arrow, Left arrow, Right arrow, or Enter
        // This is needed to prevent processing in the keyup event : https://stackoverflow.com/questions/9951274
        keyPressHandled = true;
         if (/Enter/.test(e.key)) {
            // Don't refresh the page if Enter is pressed even before any search results are selected
            e.preventDefault();
            // Auto-select first search result if none selected yet
            if (!document.querySelector('#articleList .hover')) {
                var firstElement = document.querySelector('#articleList a');
                if (firstElement) {
                    firstElement.classList.add('hover');
                    if (firstElement.firstElementChild) firstElement.firstElementChild.classList.add('hover');
                }
            }
        }
        var activeElement = document.querySelector('#articleList .hover') || document.querySelector('#articleList a');
        if (!activeElement) return;
        // If user presses Enter or Right arrow, read the dirEntry or open snippet
        if (/Enter|Right|Left/.test(e.key)) {
            if (/Enter/.test(e.key) && activeElement.classList.contains('hover') && activeElement.hasAttribute('data-history-path')) {
                goToHistoryEntry(activeElement.getAttribute('data-history-path'));
            } else if (/Enter/.test(e.key) && activeElement.classList.contains('hover') && !activeElement.classList.contains('snippet-container')) {
                var dirEntryId = activeElement.getAttribute('dirEntryId');
                findDirEntryFromDirEntryIdAndLaunchArticleRead(decodeURIComponent(dirEntryId));
            } else if (activeElement.classList.contains('snippet-container')) {
                e.preventDefault();
                // Open the snippet container
                uiUtil.toggleSnippet(activeElement);
            }
            // Allow left/right arrow keys to move around in search text box when not opening snippet
            return;
        }
        e.preventDefault();
        // If user presses ArrowDown...
        // (NB selection is limited to arrow keys and Enter by regex above)
        if (/Down/.test(e.key)) {
            if (activeElement.classList.contains('hover')) {
                activeElement.classList.remove('hover');
                if (activeElement.firstElementChild) activeElement.firstElementChild.classList.remove('hover');
                activeElement = activeElement.nextElementSibling || activeElement;
                if (activeElement.classList.contains('snippet-container')) {
                    activeElement.firstElementChild.classList.add('hover');
                }
                var nextElement = activeElement.nextElementSibling || activeElement;
                if (!uiUtil.isElementInView(window, nextElement, true)) nextElement.scrollIntoView(false);
            }
        }
        // If user presses ArrowUp...
        if (/Up/.test(e.key)) {
            activeElement.classList.remove('hover');
            if (activeElement.firstElementChild) activeElement.firstElementChild.classList.remove('hover');
            activeElement = activeElement.previousElementSibling || activeElement;
            if (activeElement.classList.contains('snippet-container')) {
                activeElement.firstElementChild.classList.add('hover');
            }
            var previousElement = activeElement.previousElementSibling || activeElement;
            if (!uiUtil.isElementInView(window, previousElement, true)) previousElement.scrollIntoView();
            if (previousElement === activeElement) {
                document.getElementById('articleListWithHeader').scrollIntoView();
                document.getElementById('top').scrollIntoView();
            }
        }
        activeElement.classList.add('hover');
    }
});
// Search for titles as user types characters
prefix.addEventListener('keyup', function (e) {
    if (appstate.selectedArchive !== null && appstate.selectedArchive.isReady()) {
        // Prevent processing by keyup event if we already handled the keypress in keydown event
        if (keyPressHandled) {
            keyPressHandled = false;
        } else {
            onKeyUpPrefix(e);
        }
    }
});
// Restore the search results if user goes back into prefix field, or show the recently visited articles if it is empty
prefix.addEventListener('focus', function () {
    var val = prefix.value;
    if (/^\s/.test(val)) {
        // If user had previously had the archive index open, clear it
        prefix.value = '';
    } else if (val !== '') {
        document.getElementById('articleListWithHeader').style.display = '';
    } else {
        showArticleHistory();
    }
    scrollbox.style.position = 'absolute';
    var headerHeight = document.getElementById('top').getBoundingClientRect().height;
    var footerHeight = document.getElementById('footer').getBoundingClientRect().height;
    scrollbox.style.height = window.innerHeight - headerHeight - footerHeight + 'px';
});
// Hide the search results if user moves out of prefix field
prefix.addEventListener('blur', function () {
    // We need to wait one tick for the activeElement to receive focus
    setTimeout(function () {
         // Check if a snippet was just interacted with
        if (appstate.snippetInteractionFlag) {
            appstate.snippetInteractionFlag = false;
            return; // Don't hide the search results
        }
        if (!(/^articleList|searchSyntaxLink/.test(document.activeElement.id) ||
        /^list-group|snippet-container/.test(document.activeElement.className))) {
            scrollbox.style.height = 0;
            document.getElementById('articleListWithHeader').style.display = 'none';
            appstate.tempPrefix = '';
            uiUtil.clearSpinner();
        }
    }, 100);
});

listenForKeyboardEvents(window);

// Handle listeners for print dialogue
function printArticle (doc) {
    uiUtil.printCustomElements(doc);
    uiUtil.systemAlert('<b>Document will now reload to restore the DOM after printing...</b>').then(function () {
        printCleanup();
    });
    // innerDocument.execCommand("print", false, null);
    // if (typeof window.nw !== 'undefined' || typeof window.fs === 'undefined') {
        doc.defaultView.print();
    // } else {
    //     // We are in an Electron app and need to use export to browser to print
    //     params.preloadingAllImages = false;
    //     // Add a window.print() script to the html
    //     document.getElementById('articleContent').contentDocument.head.innerHTML +=
    //         '\n<script type="text/javascript">window.onload=function() {\n' +
    //         '    alert("After you press OK, you will be asked to choose a printer.\\n" +\n' +
    //         '        "If you want to test the formatting, we suggest you print to\\n" +\n' +
    //         '        "PDF or XPS. You could then open the PDF and select specific pages.");\n' +
    //         '    window.print();\n' +
    //         '};<\/script>';
    //     //html = html.replace(/(<\/head>\s*)/i, '<script type="text/javascript">window.onload=window.print();<\/script>\n$1');
    //     uiUtil.extractHTML();
    // }
};
document.getElementById('printDesktopCheck').addEventListener('click', function (e) {
    // Reload article if user wants to print a different style
    params.cssSource = e.target.checked ? 'desktop' : 'mobile';
    params.printIntercept = true;
    params.printInterception = false;
    var btnContinue = document.getElementById('printapproveConfirm');
    var btnCancel = document.getElementById('printdeclineConfirm');
    btnCancel.disabled = true;
    btnContinue.disabled = true;
    btnContinue.innerHTML = 'Please wait';
    goToArticle(params.lastPageVisit.replace(/@kiwixKey@.+/, ''));
});
document.getElementById('printImageCheck').addEventListener('click', function (e) {
    // Reload article if user wants to print images
    if (e.target.checked && !params.allowHTMLExtraction) {
        params.printIntercept = true;
        params.printInterception = false;
        params.allowHTMLExtraction = true;
        var btnContinue = document.getElementById('printapproveConfirm');
        var btnCancel = document.getElementById('printdeclineConfirm');
        btnCancel.disabled = true;
        btnContinue.disabled = true;
        btnContinue.innerHTML = 'Please wait';
        goToArticle(params.lastPageVisit.replace(/@kiwixKey@.+/, ''));
    }
});

function printCleanup () {
    if (!params.printInterception) {
        // We don't need a radical cleanup because there was no printIntercept
        removePageMaxWidth();
        setTab();
        setArticleZoom(params.relativeFontSize);
        params.cssTheme = settingsStore.getItem('cssTheme') || 'light';
        if (document.getElementById('cssWikiDarkThemeDarkReaderCheck').checked) {
            // It seems darkReader has been auto-turned on, so we need to respect that
            params.cssTheme = 'darkReader';
        }
        switchCSSTheme();
        return;
    }
    params.printIntercept = false;
    params.printInterception = false;
    // Immediately restore temporarily changed values
    params.allowHTMLExtraction = settingsStore.getItem('allowHTMLExtraction') === 'true';
    goToArticle(params.lastPageVisit.replace(/@kiwixKey@.+/, ''));
    setTimeout(function () { // Restore temporarily changed value after page has reloaded
        params.rememberLastPage = settingsStore.getItem('rememberLastPage') === 'true';
        if (!params.rememberLastPage) {
            settingsStore.setItem('lastPageVisit', '', Infinity);
            params.lastPageHTML = '';
            // DEV: replace this with cache.clear when you have repaired that method
            cache.setArticle(params.lastPageVisit.replace(/.+@kiwixKey@/, ''), params.lastPageVisit.replace(/@kiwixKey@.+/, ''), '', function () {});
        }
    }, 5000);
}
// End of listeners for print dialogues

function printIntercept () {
    params.printInterception = params.printIntercept;
    params.printIntercept = false;
    document.getElementById('btnAbout').classList.add('active');
    var btnContinue = document.getElementById('printapproveConfirm');
    var btnCancel = document.getElementById('printdeclineConfirm');
    btnCancel.disabled = false;
    btnContinue.disabled = false;
    btnContinue.innerHTML = 'Continue';
    var printModalContent = document.getElementById('print-modal-content');
    openOrCloseAllSections(true);
    printModalContent.classList.remove('dark');
    var determinedTheme = params.cssUITheme;
    determinedTheme = determinedTheme === 'auto' ? cssUIThemeGetOrSet('auto', true) : determinedTheme;
    if (determinedTheme !== 'light') {
        printModalContent.classList.add('dark');
    }
    // If document is in wrong style, or images are one-time BLOBs, reload it
    // var innerDoc = window.frames[0].frameElement.contentDocument;
    var innerDoc = document.getElementById('articleContent').contentDocument;
    if (appstate.isReplayWorkerAvailable) {
        innerDoc = innerDoc ? innerDoc.getElementById('replay_iframe').contentDocument : null;
    }
    if (!innerDoc) {
        return uiUtil.systemAlert('Sorry, we could not find a document to print! Please load one first.', 'Warning');
    }
    if (params.contentInjectionMode === 'serviceworker') {
        // Re-establish lastPageVisit because it is not always set, for example with dynamic loads, in SW mode
        params.lastPageVisit = articleWindow.location.href.replace(/^.+\/([^/]+\.[zZ][iI][mM]\w?\w?)\/([CA]\/.*$)/, function (m0, zimName, zimURL) {
            return decodeURIComponent(zimURL) + '@kiwixKey@' + decodeURIComponent(zimName);
        });
    }
    var printDesktopCheck = document.getElementById('printDesktopCheck').checked;
    var printImageCheck = document.getElementById('printImageCheck').checked;
    var styleIsDesktop = !/href\s*=\s*["'][^"']*?(?:minerva|mobile)/i.test(innerDoc.head.innerHTML);
    // if (styleIsDesktop != printDesktopCheck || printImageCheck && !params.allowHTMLExtraction || params.contentInjectionMode == 'serviceworker') {
    if (appstate.wikimediaZimLoaded && (styleIsDesktop !== printDesktopCheck || (printImageCheck && !params.allowHTMLExtraction))) {
        // We need to reload the document because it doesn't match the requested style or images are one-time BLOBs
        params.cssSource = printDesktopCheck ? 'desktop' : 'mobile';
        params.rememberLastPage = true; // Re-enable caching to speed up reloading of page
        // params.contentInjectionMode = 'jquery'; //Much easier to count images in Restricted mode
        params.allowHTMLExtraction = true;
        params.printIntercept = true;
        params.printInterception = false;
        btnCancel.disabled = true;
        btnContinue.disabled = true;
        btnContinue.innerHTML = 'Please wait';
        // Show the modal so the user knows that printing is being prepared
        document.getElementById('printModal').style.display = 'block';
        goToArticle(params.lastPageVisit.replace(/@kiwixKey@.+/, ''));
        return;
    }
    // Pre-load all images in case user wants to print them
    if (params.imageDisplay) {
        document.getElementById('printImageCheck').disabled = false;
        if (printImageCheck) {
            btnCancel.disabled = true;
            btnContinue.disabled = true;
            btnContinue.innerHTML = 'Loading images...';
            // Callback for when all images are loaded
            params.printImagesLoaded = function () {
                // Images have finished loading, so enable buttons
                btnCancel.disabled = false;
                btnContinue.disabled = false;
                btnContinue.innerHTML = 'Continue';
            };
            if (params.contentInjectionMode === 'jquery') {
                images.prepareImagesJQuery(articleWindow, true);
            } else {
                images.prepareImagesServiceWorker(articleWindow, true);
            }
        }
    } else {
        document.getElementById('printImageCheck').checked = false;
        document.getElementById('printImageCheck').disabled = true;
    }
    // Remove max page-width restriction
    if (params.removePageMaxWidth !== true) {
        var tempPageMaxWidth = params.removePageMaxWidth;
        params.removePageMaxWidth = true;
        removePageMaxWidth();
        params.removePageMaxWidth = tempPageMaxWidth;
    }
    // Reset zoom level to 100%
    setArticleZoom(100);
    // Put doc into light mode
    params.cssTheme = 'light';
    switchCSSTheme();
    uiUtil.systemAlert(' ', '', true, null, 'Continue', null, 'printModal').then(function (result) {
        // Restore temporarily changed values
        params.cssSource = settingsStore.getItem('cssSource') || 'auto';
        params.cssTheme = settingsStore.getItem('cssTheme') || 'light';
        if (result) printArticle(innerDoc);
        else printCleanup();
    });
}

// Establish some variables with global scope
var localSearch = {};
var timeoutFIAKeyup = null;

// The navbar keeps clear of the Window Controls Overlay by default (see the html:not(.no-wco) rules in
// app.css), so we only have to mark the document when the master switch turns that adaptation off
if (!params.useWindowControlsOverlay) document.documentElement.classList.add('no-wco');

function clearFindInArticle () {
    if (document.getElementById('row2').style.display === 'none') return;
    if (typeof localSearch !== 'undefined' && localSearch.remove) {
        localSearch.remove();
    }
    document.getElementById('findInArticle').value = '';
    document.getElementById('matches').innerHTML = 'Full: 0';
    document.getElementById('partial').innerHTML = 'Partial: 0';
    document.getElementById('row2').style.display = 'none';
    document.getElementById('findText').classList.remove('active');
}

// Helper function to perform the actual search with debouncing
function findInArticleInitiate (val) {
    // Ensure nothing happens if only one or two ASCII values have been entered (search is not specific enough)
    // if no value has been entered (clears highlighting if user deletes all values in search field)
    if (!/^\s*[A-Za-z\s]{1,2}$/.test(val)) {
        localSearch.scrollFrom = 0;
        localSearch.lastScrollValue = val;
        localSearch.setMatchType('open');
        // Change matchType to 'left' if we are dealing with an ASCII language and a space has been typed
        if (/\s/.test(val) && /(?:^|[\s\b])[A-Za-z]+(?:[\b\s]|$)/.test(val)) localSearch.setMatchType('left');
        localSearch.apply(val);
        if (val.length) {
            var fullTotal = localSearch.countFullMatches(val);
            var partialTotal = localSearch.countPartialMatches();
            fullTotal = fullTotal > partialTotal ? partialTotal : fullTotal;
            document.getElementById('matches').innerHTML = '<a id="scrollLink" href="#">Full: ' + fullTotal + '</a>';
            document.getElementById('partial').innerHTML = 'Partial: ' + partialTotal;
            // Auto-scroll: TODO - consider making this an option
            localSearch.scrollFrom = localSearch.scrollToFullMatch(val, localSearch.scrollFrom);
        } else {
            document.getElementById('matches').innerHTML = 'Full: 0';
            document.getElementById('partial').innerHTML = 'Partial: 0';
        }
    }
}

// Helper function to debounce keyup events
function findInArticleKeyup (val) {
    // Use a timeout, so that very quick typing does not cause a lot of overhead
    if (timeoutFIAKeyup) {
        window.clearTimeout(timeoutFIAKeyup);
    }
    timeoutFIAKeyup = window.setTimeout(function () {
        findInArticleInitiate(val);
    }, 500);
}

// Set up the keyup event listener for the search input (attached once)
var findInArticle = document.getElementById('findInArticle');
findInArticle.addEventListener('keyup', function (e) {
    // If user pressed Alt-F or Ctrl-F, exit
    if ((e.altKey || e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') return;
    var val = this.value;
    // If user pressed enter / return key
    if (val && (e.key === 'Enter' || e.keyCode === 13)) {
        if (localSearch.scrollToFullMatch) {
            localSearch.scrollFrom = localSearch.scrollToFullMatch(val, localSearch.scrollFrom);
        }
        return;
    }
    // If value hasn't changed, exit
    if (localSearch.lastScrollValue && val === localSearch.lastScrollValue) return;
    findInArticleKeyup(val);
});

// Set up event delegation for the scrollLink (which is dynamically created)
document.getElementById('matches').addEventListener('click', function (e) {
    if (e.target && e.target.id === 'scrollLink') {
        e.preventDefault();
        var val = findInArticle.value;
        if (localSearch.scrollToFullMatch && val) {
            localSearch.scrollFrom = localSearch.scrollToFullMatch(val, localSearch.scrollFrom);
        }
    }
});

// Set up the click event listener for the findText button
document.getElementById('findText').addEventListener('click', function () {
    if (!appstate.selectedArchive || !appstate.selectedArchive.isReady()) return;
    var searchDiv = document.getElementById('row2');
    if (searchDiv.style.display !== 'none') {
        // Hide the search bar
        setNavbarHeight(params.navbarHeight, params.relativeUIFontSize);
        setTab();
        // Return sections to original state
        openOrCloseAllSections();
        // Return params.hideToolbars to its original state
        checkToolbar();
        return;
    }
    // Set the height of the navbar to accommodate the search bar
    setNavbarHeight(params.navbarHeight + 35, params.relativeUIFontSize);
    var innerDocument = document.getElementById('articleContent').contentDocument;
    if (appstate.isReplayWorkerAvailable) {
        innerDocument = innerDocument ? innerDocument.getElementById('replay_iframe').contentDocument : null;
    }
    innerDocument = innerDocument ? innerDocument.body : null;
    if (!innerDocument || innerDocument.innerHTML.length < 10) return;
    setTab('findText');
    searchDiv.style.display = 'block';
    // Show the toolbar
    params.hideToolbars = false;
    checkToolbar();
    findInArticle.focus();
    // We need to open all sections to search
    openOrCloseAllSections(true);
    // TODO: MatchType should be language specific
    localSearch = new util.Hilitor(innerDocument);
});

document.getElementById('btnRandomArticle').addEventListener('click', function () {
    // In Restricted mode, only load random content in iframe (not tab or window)
    appstate.target = 'iframe';
    setTab('btnRandomArticle');
    // Re-enable top-level scrolling
    goToRandomArticle();
});

document.getElementById('btnToggleTheme').addEventListener('click', function () {
    var determinedTheme = cssUIThemeGetOrSet(params.cssUITheme, true);
    var desiredTheme = determinedTheme === 'light' ? 'dark' : 'light';
    var themeToggle = document.getElementById('cssUIDarkThemeCheck');
    // This is a tri-state switch, so we may need to click up to three times
    themeToggle.click();
    determinedTheme = cssUIThemeGetOrSet(params.cssUITheme, true);
    if (determinedTheme !== desiredTheme) {
        themeToggle.click();
    }
    determinedTheme = cssUIThemeGetOrSet(params.cssUITheme, true);
    if (determinedTheme !== desiredTheme) {
        themeToggle.click();
    }
});

document.getElementById('btnRescanDeviceStorage').addEventListener('click', function () {
    var returnDivs = document.getElementsByClassName('returntoArticle');
    for (var i = 0; i < returnDivs.length; i++) {
        returnDivs[i].innerHTML = '';
    }
    params.rescan = true;
    // Deprecated: Reload any ZIM files in local storage (which the usar can't otherwise select with the filepicker)
    // loadPackagedArchive();
    if (storages.length) {
        searchForArchivesInStorage();
    } else {
        displayFileSelect();
    }
    // Check if we are in an Android app, and if so, auto-select use of OPFS if there is no set value in settingsStore for useOPFS
    if ((/Android/.test(params.appType) || /Firefox/.test(navigator.userAgent)) && !params.useOPFS && !settingsStore.hasItem('useOPFS')) {
        // This will only run first time app is run on Android
        setTimeout(function () {
            uiUtil.systemAlert('<p>We are switching to the Private File System (OPFS).</p>' +
                '<p><b><i>If asked, please accept a one-time Storage permission prompt.</i></b></p>' +
                '<i>More info</i>: the OPFS provides significant benefits such as: <b>faster file system access</b>; ' +
                '<b>no permission prompts</b>; <b>automatic reload of archive on app start</b>.</p>',
                'Switching to OPFS', true, 'Use classic file picker')
            .then(function (response) {
                if (response) {
                    document.getElementById('useOPFSCheck').click();
                } else {
                    settingsStore.setItem('useOPFS', false, Infinity);
                }
            });
        }, 2000);
    } else if (!settingsStore.hasItem('useOPFS')) {
        // This ensures that there is an explicit setting for useOPFS, which in turn allows us to tell if the
        // app is running for the first time (so we don't keep prompting the user to use the OPFS)
        settingsStore.setItem('useOPFS', false, Infinity);
    }
    // Since we may have changed the storage type, we should recalculate the max search size
    uiUtil.dynamicallySetMaxSearchResults();
});
// Bottom bar :
// @TODO Since bottom bar now hidden in Settings and About the returntoArticle code cannot be accessed;
// consider adding it to top home button instead
document.getElementById('btnBack').addEventListener('click', function () {
    if (document.getElementById('articleContent').style.display === 'none') {
        document.getElementById('returntoArticle').click();
        return;
    }
    clearFindInArticle();
    history.back();
});
document.getElementById('btnForward').addEventListener('click', function () {
    clearFindInArticle();
    history.forward();
});
document.getElementById('btnZoomin').addEventListener('click', function () {
    params.relativeFontSize = Math.min(200, params.relativeFontSize + 5);
    setArticleZoom(params.relativeFontSize, true);
});
document.getElementById('btnZoomout').addEventListener('click', function () {
    params.relativeFontSize = Math.max(50, params.relativeFontSize - 5);
    setArticleZoom(params.relativeFontSize, true);
});
let zoomLabelTimeout;
function setArticleZoom (zoomLevel, set) {
    const root = articleDocument.documentElement || articleDocument;
    const percentageFontSize = zoomLevel + '%';
    // Set CSS fontSize and zoom if supported
    // Note that the zoom property is supported in Firefox since May 2024, but it doesn't
    // scale the font size at least in Wikipedia pages, so we need to set fontSize as well
    root.style.fontSize = percentageFontSize;
    if ('zoom' in root.style) {
        root.style.zoom = percentageFontSize;
    }
    // If we are setting a value from the UI, update the display and settings
    if (set) {
        // Update zoom label
        const lblZoom = document.getElementById('lblZoom');
        lblZoom.innerHTML = percentageFontSize;
        lblZoom.style.cssText = 'position:absolute;right:' + window.innerWidth / 4 + 'px;bottom:50px;z-index:50;';
        // Clear and set timeout to hide zoom label
        if (zoomLabelTimeout) clearTimeout(zoomLabelTimeout);
        zoomLabelTimeout = setTimeout(function () {
            lblZoom.innerHTML = '';
        }, 2500);
            settingsStore.setItem('relativeFontSize', zoomLevel, Infinity);
            document.getElementById('articleContent').contentWindow.focus();
    }
}
setRelativeUIFontSize(params.relativeUIFontSize);
document.getElementById('relativeUIFontSizeSlider').addEventListener('change', function () {
    setRelativeUIFontSize(this.value);
});

// Helper function to calculate navbar height
function setNavbarHeight (height, relativeUIFontSize) {
    const navbar = document.getElementById('navbar');
    let scaledHeight = height * (relativeUIFontSize / 100);
    const titleBarHeight = uiUtil.windowControlsOverlayIsVisible()
        ? navigator.windowControlsOverlay.getTitlebarAreaRect().height : 0;
    if (titleBarHeight) {
        scaledHeight = params.showTitleBar
            // Our emulated title bar sits above the search row, so the navbar has to accommodate both
            ? scaledHeight + titleBarHeight
            // Otherwise the navbar is doubling as the title bar, so it must be at least as tall as the
            // window buttons drawn over it, or they visibly overhang the article below
            : Math.max(scaledHeight, titleBarHeight);
    }
    navbar.style.height = scaledHeight + 'px';
}

uiUtil.setTitleBarState();

document.getElementById('showTitleBarCheck').addEventListener('change', function (e) {
    params.showTitleBar = e.target.checked;
    settingsStore.setItem('showTitleBar', params.showTitleBar, Infinity);
    uiUtil.setTitleBarState();
    setNavbarHeight(params.navbarHeight, params.relativeUIFontSize);
    resizeIFrame();
});

// The user can show or hide the title bar at any moment, and the overlay geometry also changes when the
// window is resized, snapped, or moved to a monitor with a different scaling, so re-apply the height on
// each change (the width is handled entirely in CSS). The event fires very frequently while dragging,
// hence the debounce.
if (params.useWindowControlsOverlay && navigator.windowControlsOverlay) {
    let wcoTimeout;
    navigator.windowControlsOverlay.addEventListener('geometrychange', function () {
        clearTimeout(wcoTimeout);
        wcoTimeout = setTimeout(function () {
            uiUtil.setTitleBarState();
            // The find-in-article row adds 35px to the base navbar height (see the findText handler)
            const findRowShowing = document.getElementById('row2').style.display !== 'none';
            setNavbarHeight(params.navbarHeight + (findRowShowing ? 35 : 0), params.relativeUIFontSize);
            resizeIFrame();
        }, 200);
    });
}

function setRelativeUIFontSize (value) {
    value = ~~value;
    document.getElementById('spinnerVal').innerHTML = value + '%';
    document.getElementById('search-article').style.fontSize = value + '%';
    document.getElementById('relativeUIFontSizeSlider').value = value;
    setNavbarHeight(params.navbarHeight, value);
    var forms = document.querySelectorAll('.form-control');
    var i;
    for (i = 0; i < forms.length; i++) {
        forms[i].style.fontSize = ~~(value * 14 / 100) + 'px';
    }
    var buttons = document.getElementsByClassName('btn');
    for (i = 0; i < buttons.length; i++) {
        // Some specific buttons need to be smaller
        buttons[i].style.fontSize = /Archive|RefreshApp|Reset2/.test(buttons[i].id) ? ~~(value * 10 / 100) + 'px' : ~~(value * 14 / 100) + 'px';
    }
    var heads = document.querySelectorAll('h1, h2, h3, h4');
    for (i = 0; i < heads.length; i++) {
        var multiplier = 1;
        var head = heads[i].tagName;
        multiplier = head === 'H4' ? 1.4 : head === 'H3' ? 1.9 : head === 'H2' ? 2.3 : head === 'H1' ? 2.8 : multiplier;
        heads[i].style.fontSize = ~~(value * 0.14 * multiplier) + 'px';
    }
    document.getElementById('displaySettingsDiv').scrollIntoView();
    // prefix.style.height = ~~(value * 14 / 100) * 1.4285 + 14 + "px";
    if (value !== params.relativeUIFontSize) {
        params.relativeUIFontSize = value;
        settingsStore.setItem('relativeUIFontSize', value, Infinity);
    }
}

document.getElementById('btnHomeBottom').addEventListener('click', function () {
    document.getElementById('btnHome').click();
});

// Deal with the Windows Mobile / Tablet back button
if (typeof Windows !== 'undefined' &&
    typeof Windows.UI !== 'undefined' &&
    typeof Windows.ApplicationModel !== 'undefined') {
    var onBackRequested = function (eventArgs) {
        window.history.back();
        eventArgs.handled = true;
    };
    Windows.UI.Core.SystemNavigationManager.getForCurrentView()
        .appViewBackButtonVisibility =
        Windows.UI.Core.AppViewBackButtonVisibility.visible;
    Windows.UI.Core.SystemNavigationManager.getForCurrentView()
        .addEventListener('backrequested', onBackRequested);
}

document.getElementById('btnTop').addEventListener('click', function () {
    var header = document.getElementById('top');
    var iframe = document.getElementById('articleContent');
    // If the toolbar is hidden, show it instead of jumping to top
    if (!/\(0p?x?\)/.test(header.style.transform)) {
        header.style.transform = 'translateY(0)';
        // Release the emulated title bar, which hideSlidingUIElements holds down against the header
        document.getElementById('wcoTitleBar').style.transform = '';
    } else {
        if (!params.hideToolbars) iframe.style.transform = 'translateY(-1px)';
        iframe.contentWindow.scrollTo({
            top: '0',
            behavior: 'smooth'
        });
        document.getElementById('search-article').scrollTop = 0;
    }
    iframe.contentWindow.focus();
});
// Top menu :
document.getElementById('btnHome').addEventListener('click', function () {
    // In Restricted mode, only load landing page in iframe (not tab or window)
    appstate.target = 'iframe';
    setTab('btnHome');
    document.getElementById('search-article').scrollTop = 0;
    const articleContent = document.getElementById('articleContent');
    const articleContentDoc = articleContent ? articleContent.contentDocument : null;
    while (articleContentDoc.firstChild) articleContentDoc.removeChild(articleContentDoc.firstChild);
    uiUtil.clearSpinner();
    document.getElementById('welcomeText').style.display = '';
    if (appstate.selectedArchive !== null && appstate.selectedArchive.isReady()) {
        document.getElementById('welcomeText').style.display = 'none';
        goToMainArticle();
    }
});

var currentArchive = document.getElementById('currentArchive');
var currentArchiveLink = document.getElementById('currentArchiveLink');
var openCurrentArchive = document.getElementById('openCurrentArchive');
var archiveFilesLegacy = document.getElementById('archiveFilesLegacy');
var archiveDirLegacy = document.getElementById('archiveDirLegacy');
// The files in the folder most recently picked with the legacy folder picker or dropped on the app. We cannot rely on
// archiveDirLegacy.files for this, because a dropped folder's files can only be put back into that picker with a
// DataTransfer object, which browsers that support the legacy picker do not all have
var legacyFolderFiles = [];
if (!params.webkitdirectory) {
    archiveDirLegacy.style.display = 'none';
}

function setTab (activeBtn) {
    if (params.themeChanged) {
        params.themeChanged = false;
        // If we are changing theme, we need to reload the last page
        if (params.lastPageVisit) {
            goToArticle(params.lastPageVisit.replace(/@[^@].+$/, ''));
        } else {
            goToMainArticle();
        }
    }
    // Highlight the selected section in the navbar
    setActiveBtn(activeBtn);
    clearFindInArticle();
    // Re-enable bottom toolbar display
    document.getElementById('footer').style.display = 'block';
    // Re-enable top-level scrolling
    document.getElementById('top').style.position = 'relative';
    // Use the "light" navbar if the content is "light" (otherwise it looks shite....)
    var determinedTheme = cssUIThemeGetOrSet(params.cssUITheme);
    var determinedWikiTheme = params.cssTheme === 'auto' ? determinedTheme : params.cssTheme === 'inverted' ? 'dark' : params.cssTheme;
    if (determinedWikiTheme !== determinedTheme) {
        if ((determinedWikiTheme === 'light' && (!activeBtn || activeBtn === 'btnHome' || activeBtn === 'findText')) ||
            (determinedWikiTheme === 'dark' && activeBtn && activeBtn !== 'btnHome' && activeBtn !== 'findText')) {
            cssUIThemeGetOrSet('light');
        } else {
            cssUIThemeGetOrSet('dark');
        }
    } else {
        cssUIThemeGetOrSet(determinedTheme);
    }
    if (typeof Windows === 'undefined' && typeof window.showDirectoryPicker !== 'function' && !window.dialog && !params.webkitdirectory) {
        // If not UWP, File System Access API, webkitdirectory API or Electron methods, hide the folder picker
        document.getElementById('archiveFiles').style.display = 'none';
        document.getElementById('archiveFilesLabel').style.display = 'none';
    }
    // Display OPFS checkbox if the browser supports the full API
    if (navigator && navigator.storage && ('getDirectory' in navigator.storage) && ('estimate' in navigator.storage)) {
        document.getElementById('displayOPFS').style.display = '';
    }
    document.getElementById('archiveFilesLegacyDiv').style.display = 'none';
    document.getElementById('chooseArchiveFromLocalStorage').style.display = 'block';
    document.getElementById('libraryArea').style.borderColor = '';
    document.getElementById('libraryArea').style.borderStyle = '';
    if (params.packagedFile && params.storedFile && params.storedFile !== params.packagedFile) {
        currentArchiveLink.innerHTML = params.storedFile.replace(/\.zim(\w\w)?$/i, '');
        currentArchiveLink.dataset.archive = params.storedFile;
        currentArchive.style.display = 'block';
        openCurrentArchive.style.display = (params.pickedFile || params.pickedFolder) ? 'none' : '';
        document.getElementById('downloadLinksText').style.display = 'none';
        document.getElementById('usage').style.display = 'none';
    }
    if (params.storedFile && params.storedFile === params.packagedFile) {
        if (/wikipedia.en.(100|ray.charles)/i.test(params.packagedFile)) document.getElementById('usage').style.display = 'inline';
        document.getElementById('downloadLinksText').style.display = 'block';
        currentArchive.style.display = 'none';
    }
    var update = document.getElementById('update');
    if (update) document.getElementById('logUpdate').innerHTML = update.innerHTML.match(/<ul[^>]*>[\s\S]+/i);
    var features = document.getElementById('features');
    if (features) document.getElementById('logFeatures').innerHTML = features.innerHTML;
    // Show the selected content in the page
    document.getElementById('about').style.display = 'none';
    document.getElementById('configuration').style.display = 'none';
    document.getElementById('formArticleSearch').style.display = '';
    if (!activeBtn || activeBtn === 'btnHome') {
        // Only collapse scrollbox if we have an archive loaded
        if (appstate.selectedArchive !== null && appstate.selectedArchive.isReady()) {
            scrollbox.style.height = 0;
            document.getElementById('search-article').style.overflowY = 'hidden';
        } else {
            // No archive loaded - show welcome text and size scrollbox appropriately
            document.getElementById('welcomeText').style.display = '';
            resizeIFrame();
        }
        setTimeout(function () {
            if (appstate.target === 'iframe' && appstate.selectedArchive) {
                // Note that it is too early to display the zimit iframe due to possible loading of darkReader and other css issues
                if (articleContainer && articleContainer.style && articleDocument) {
                    articleContainer.style.display = '';
                }
                if (articleWindow) articleWindow.focus();
            }
        }, 400);
    }
    setDynamicIcons(activeBtn);
    const articleList = document.getElementById('articleList');
    const articleListHeaderMessage = document.getElementById('articleListHeaderMessage');
    while (articleList.firstChild) articleList.removeChild(articleList.firstChild);
    while (articleListHeaderMessage.firstChild) articleListHeaderMessage.removeChild(articleListHeaderMessage.firstChild);
    document.getElementById('articleListWithHeader').style.display = 'none';
    prefix.value = '';
    // Hide welcome text unless we're on home page with no archive
    if (activeBtn !== 'btnHome' && activeBtn !== null && activeBtn !== undefined) {
        // We're on Configuration or About page - always hide welcome text
        document.getElementById('welcomeText').style.display = 'none';
    } else if (appstate.selectedArchive !== null && appstate.selectedArchive.isReady()) {
        // We're on home page but have an archive - hide welcome text
        document.getElementById('welcomeText').style.display = 'none';
    }
    if (params.beforeinstallpromptFired) {
        var divInstall1 = document.getElementById('divInstall1');
        if (activeBtn !== 'btnConfigure' && !params.installLater && (params.pagesLoaded === 3 || params.pagesLoaded === 9)) {
            divInstall1.style.display = 'block';
            setTimeout(function () {
                // If installLater is now true, then the user clicked the Later button and the timeout in init.js will hide the display
                if (!params.installLater) {
                    divInstall1.style.display = 'none';
                    resizeIFrame();
                }
            }, 9000);
        } else {
            divInstall1.style.display = 'none';
        }
    }
    // Check for upgrade of PWA
    if (activeBtn === 'btnConfigure') checkPWAUpdate(true);
    // Resize iframe
    setTimeout(resizeIFrame, 100);
}

// Set the dynamic icons in the navbar
function setDynamicIcons (btn) {
    var btnAbout = document.getElementById('btnAbout');
    if (params.lockDisplayOrientation) {
        if (uiUtil.appIsFullScreen()) {
            btnAbout.innerHTML = '<i class="fas fa-compress"></i>';
            btnAbout.title = 'Exit fullscreen';
        } else {
            btnAbout.innerHTML = '<i class="fas fa-expand"></i>';
            btnAbout.title = 'Return to fullscreen';
        }
    } else {
        // Check if we're on Home page (not in Configuration or About)
        var configuration = document.getElementById('configuration');
        var about = document.getElementById('about');
        var isHomePage = configuration.style.display === 'none' && about.style.display === 'none';
        if ((isHomePage && !btn) || btn === 'btnHome' || btn === 'findText') {
            btnAbout.innerHTML = '<i class="fas fa-print"></i>';
            btnAbout.title = 'Ctrl-P: Print';
        } else {
            btnAbout.innerHTML = '<i class="fas fa-info-circle"></i>';
            btnAbout.title = 'About';
        }
    }
}

/**
 * Checks whether a PWA update is ready to load, and if so, informs the user or reloads the app according to the user's settings
 * DEV: Because the Service Worker calls skipWaiting(), a new version takes control of this page as soon as it is fully installed, so
 * we compare our version with that of the controlling worker. We can't rely on the names of the caches, because the new cache exists
 * from the start of the installation, and the old one can still be there after an update
 * @param {Boolean} noreload If true, the user will be asked to reload the app, even if automatic updates are turned on (but a
 *     packaged app will still reload itself: see below)
 */
function checkPWAUpdate (noreload) {
    // A user who has just upgraded a packaged app (Electron or NW.js) expects to see the new version, so we load it without asking, even
    // if a newer release was found (the old code may have found the very release that was just installed), unless we already asked
    var updateNow = function () {
        return params.autoUpdatePWA && /Electron/.test(params.appType) && !kiwixServe.isDownloading() && !document.getElementById('reloadNowLink');
    };
    if (/PWA/.test(params.appType) && (!params.upgradeNeeded || updateNow())) {
        resetApp.getCacheNames(function (names) {
            // There are no names if no Service Worker is in control, and another check may have completed while we were waiting
            if (!names || params.upgradeNeeded && !updateNow()) return;
            var version = names.app.replace(cache.APPCACHE.replace(params.appVersion, ''), '');
            // DEV: Don't test which version is higher, because we also have to load the new code if a release is rolled back
            if (version === params.appVersion) {
                settingsStore.removeItem('lastPWAUpdate');
                return;
            }
            var loadOrInstall = params.PWAInstalled ? 'install' : 'load';
            // We should check if user has allowed immediate update of PWA
            loadOrInstall = params.autoUpdatePWA ? 'load' : loadOrInstall;
            // Reloading would stop a download that is in progress
            if (!updateNow() && (noreload || kiwixServe.isDownloading())) loadOrInstall = 'deploy';
            if (loadOrInstall === 'load' && params.autoUpdatePWA) {
                // If we already reloaded for this version and still don't match the worker, reloading again won't help (e.g. in developer
                // mode, when our code comes from the server and the worker has not been updated yet)
                if (settingsStore.getItem('lastPWAUpdate') === version) {
                    console.warn('The app was reloaded to update it to v' + version + ', but it is still running v' + params.appVersion);
                    return;
                }
                settingsStore.setItem('lastPWAUpdate', version, Infinity);
            }
            params.upgradeNeeded = true;
            uiUtil.showUpgradeReady(version, loadOrInstall);
        });
    }
    if (params.upgradeNeeded) {
        var upgradeAlert = document.getElementById('upgradeAlert');
        if (upgradeAlert) upgradeAlert.style.display = 'block';
    }
}

// Electron callback listener if an update is found by main.js
if (window.electronAPI) {
    electronAPI.on('update-available', function (data) {
        console.log('Upgrade is available or in progress:' + data);
        params.upgradeNeeded = true;
        if (data.percent) {
            var percent = data.percent.toFixed(1);
            uiUtil.showUpgradeReady(percent, 'progress');
        } else {
            uiUtil.showUpgradeReady(data.version, 'install');
        }
    });
    electronAPI.on('get-store-value', function (key, value) {
        if (value && key === 'expressPort') {
            params.expressPort = value;
            uiUtil.setExpressServerUI(value);
        }
    });
    electronAPI.on('dl-received', function (received, total) {
        kiwixServe.reportDownloadProgress(received, total);
    });
    electronAPI.on('get-launch-file-path', function (fullPath) {
        if (fullPath) {
            fullPath = fullPath.replace(/\\/g, '/');
            var pathParts = fullPath.match(/^(.+[/\\])([^/\\]+)$/i);
            if (pathParts) {
                params.rescan = false;
                console.debug('[ElectronAPI] App was launched with the following file path: ' + fullPath);
                var archiveFolder = pathParts[1], archiveFile = pathParts[2];
                params.storedFile = archiveFile;
                // This is needed to prevent the app from trying to load the previous storedFilePath when the File System Access API is available
                params.storedFilePath = null;
                scanNodeFolderforArchives(archiveFolder, function (archivesInFolder) {
                    // console.debug('archivesInFolder: ' + JSON.stringify(archivesInFolder));
                    setLocalArchiveFromArchiveList(archiveFile);
                });
                return;
            }
        }
        console.debug('[ElectronAPI] No file was launched with the app');
    });
}

// Check for GitHub and Electron updates
var updateCheck = document.getElementById('updateCheck');
params.isUWPStoreApp = /UWP/.test(params.appType) && Windows.ApplicationModel && Windows.ApplicationModel.Package &&
    !/Association.Kiwix/.test(Windows.ApplicationModel.Package.current.id.publisher) || window.electronAPI && window.electronAPI.isMicrosoftStoreApp;
// If Internet access is allowed, or it's a UWP Store app, or it's HTML5 (i.e., not Electron/NWJS or UWP) ...
if (params.allowInternetAccess || params.isUWPStoreApp || /HTML5/.test(params.appType)) {
    updateCheck.style.display = 'none'; // ... hide the update check link
    if (params.isUWPStoreApp) console.debug('Hiding update check link because this is a UWP Store app.');
}
params.isAppxOrMSIX = window.electronAPI && window.electronAPI.isAppxOrMSIX;
// Function to check for updates from GitHub
function checkUpdateServer () {
    if (!params.allowInternetAccess || params.upgradeNeeded) {
        console.warn('The GitHub update check was blocked because ' + (params.upgradeNeeded ? 'a PWA upgrade is needed.'
            : 'the user has not allowed Internet access.'));
        return;
    }
    // If it's plain HTML5 (not Electron/NWJS or UWP), don't check for updates
    if (/HTML5/.test(params.appType)) return;
    if (params.isUWPStoreApp) return; // It's a UWP app installed from the Store, so it will self update
    // Electron updates
    if (window.electronAPI) {
        var electronVersion = navigator.userAgent.replace(/^.*Electron.([\d.]+).*/i, '$1');
        // Auto-update is embargoed for the deprecated-platform builds. Their Electron is pinned to an
        // old major precisely so the app still runs on Windows 7/8/8.1 or macOS 10.13 to 11, but every
        // package the updater could offer them is built against a modern Electron that needs a newer
        // OS - installing one would leave the user unable to launch the app at all. They are still told
        // about the new release by the GitHub check below, and can install it by hand if their system
        // has moved on since. The published channel files carry the same embargo for clients already in
        // the field (minimumSystemVersion; see scripts/publish-github-release.cjs); this guard is what
        // stops future builds from even asking.
        var isUpdateableElectronVersion = ![params.win7ElectronVersion, params.macLegacyElectronVersion].some(function (embargoed) {
            return embargoed && electronVersion.startsWith(embargoed);
        });
        var baseApp = (params.packagedFile && /wikivoyage/.test(params.packagedFile)) ? 'wikivoyage'
            : (params.packagedFile && /wikimed|mdwiki/.test(params.packagedFile)) ? 'wikimed'
                : 'electron';
        if (baseApp === 'electron' && isUpdateableElectronVersion && !params.isAppxOrMSIX) {
            console.log('Launching Electron auto-updater...');
            electronAPI.checkForUpdates();
        } else {
            console.log('Auto-update: ' + (params.isAppxOrMSIX ? 'APPX/MSIX packages cannot be'
              : isUpdateableElectronVersion ? 'Packaged apps with large ZIM archives are not currently'
              : 'Versions for deprecated operating systems cannot be') + ' auto-updated.');
        }
    }
    // GitHub updates
    console.log('Checking for updates from Releases...');
    updater.getLatestUpdates(function (tag, url, releases) {
        var updateSpan = document.getElementById('updateStatus');
        if (!tag) {
            var upToDate = '[&nbsp;<b><i>Latest&nbsp;version</i></b>&nbsp;]';
            updateCheck.style.display = 'inline';
            updateCheck.innerHTML = upToDate;
            updateSpan.innerHTML = upToDate;
            console.log('No new update was found.');
            return;
        }
        console.log('We found this update: [' + tag + '] ' + url, releases);
        updateSpan.innerHTML = '[ <b><i><a href="#alertBoxPersistent">New update!</a></i></b> ]';
        params.upgradeNeeded = true;
        uiUtil.showUpgradeReady(tag.replace(/^v/, ''), 'download', url);
    });
}

// Do update checks 10s after startup
setTimeout(function () {
    if (/PWA/.test(params.appType)) {
        console.log('Internally checking for updates to the PWA...');
        checkPWAUpdate();
        // An update that takes longer to install will take control later, but we shouldn't reload if the user is already reading
        if (navigator.serviceWorker) {
            navigator.serviceWorker.addEventListener('controllerchange', function () {
                checkPWAUpdate(!!appstate.selectedArchive);
            });
        }
    }
    // Delay GitHub checks so that any needed PWA update can be notified first
    setTimeout(checkUpdateServer, 2000);
}, 8000);

function setActiveBtn (activeBtn) {
    document.getElementById('btnHome').classList.remove('active');
    document.getElementById('btnRandomArticle').classList.remove('active');
    document.getElementById('btnConfigure').classList.remove('active');
    document.getElementById('btnAbout').classList.remove('active');
    if (activeBtn) {
        var activeID = document.getElementById(activeBtn);
        if (activeID) activeID.classList.add('active');
    }
}

document.getElementById('btnConfigure').addEventListener('click', function () {
    var config = document.getElementById('configuration');
    // If Configuration is already displayed, we are "unclicking" the button...
    if (config.style.display !== 'none') {
        setTab();
    } else {
        document.querySelectorAll('.alert').forEach(function (el) {
            el.style.display = 'none';
        });
        // Highlight the selected section in the navbar
        setTab('btnConfigure');
        // Hide footer toolbar
        document.getElementById('footer').style.display = 'none';
        // Show the selected content in the page
        document.getElementById('configuration').style.display = '';
        document.getElementById('articleContent').style.display = 'none';
        document.getElementById('downloadLinks').style.display = 'none';
        document.getElementById('serverResponse').style.display = 'none';
        document.getElementById('myModal').style.display = 'none';
        // If a completed torrent is still seeding in the background, show its status so the user
        // can monitor it here (the line above hid it; this restores it only while seeding)
        kiwixServe.showSeedingStatus();
        refreshAPIStatus();
        // Re-enable top-level scrolling
        scrollbox.style.height = window.innerHeight - document.getElementById('top').getBoundingClientRect().height + 'px';
        document.getElementById('search-article').style.overflowY = 'auto';
        // If user hadn't previously picked a folder or a file, resort to the local storage folder (UWP functionality)
        if (params.localStorage && !params.pickedFolder && !params.pickedFile) {
            params.pickedFolder = params.localStorage;
        }
        // If user had previously picked a file using Native FS, offer to re-open
        if ((typeof window.showOpenFilePicker === 'function' || params.useOPFS) && !(params.pickedFile || params.pickedFolder)) {
            getNativeFSHandle();
        }
    }
});

function getNativeFSHandle (callback) {
    if (params.useOPFS && navigator && navigator.storage && 'getDirectory' in navigator.storage) {
        // We should be able to get the folder from the OPFS entry
        console.debug('Getting the OPFS directory entry');
        return navigator.storage.getDirectory().then(function (handle) {
            if (callback) callback(handle);
            else return processNativeDirHandle(handle);
        }).catch(function (err) {
            console.warn('Unable to get the OPFS directory entry: ' + err);
            if (callback) callback(null);
        });
    }
    console.debug('Getting the last serialized file or folder entry');
    cache.idxDB('pickedFSHandle', function (val) {
        // A file handed to us by the OS supersedes any stored handle, so bail out before we verify permission
        // (which can prompt the user) or load an archive that is already being loaded [kiwix-js-pwa #915].
        // Callers that supply a callback are responding to a user gesture, so they are not affected
        if (launchedWithFile && !callback) {
            console.debug('Ignoring the stored file system handle because the app was launched with a file');
            return;
        }
        // Self-heal: if something other than a file system handle was stored (e.g. a path
        // string), remove it and proceed as if no handle had been stored, or else every app
        // launch would fail to restore the picked file or folder
        if (val && typeof val.queryPermission !== 'function') {
            console.warn('Removing an invalid stored file system handle:', val);
            cache.idxDB('delete', 'pickedFSHandle', function () {});
            val = null;
        }
        if (val) {
            var handle = val;
            return cache.verifyPermission(handle, false).then(function (accessible) {
                if (accessible) {
                    openCurrentArchive.style.display = 'none';
                    if (callback) {
                        callback(handle);
                        return;
                    }
                    if (handle.kind === 'file') {
                        return processNativeFileHandle(handle);
                    } else if (handle.kind === 'directory') {
                        return processNativeDirHandle(handle);
                    }
                } else {
                    openCurrentArchive.style.display = 'inline';
                    if (callback) {
                        callback(handle);
                    } else {
                        searchForArchivesInPreferencesOrStorage();
                    }
                }
            }).catch(function (err) {
                uiUtil.systemAlert('We could not verify permission for the requested file handle. Please try picking your archive again.', 'Verification failure!');
                console.error(err);
            });
        } else {
            console.warn('No file or folder handle was previously stored in indexedDB');
            if (callback) {
                callback(val);
            } else if (window.fs) {
                // We have failed to load a picked archive via the File System API, but if params.storedFilePath exists, then the archive
                // was launched with Electron APIs, so we can get the folder that way
                if (params.storedFile && params.storedFilePath) params.pickedFolder = params.pickedFolder = params.storedFilePath.replace(/[^\\/]+$/, '');
                scanNodeFolderforArchives(params.pickedFolder, function () {
                    // We now have the list of archives in the dropdown, so we try to select the storedFile
                    setLocalArchiveFromArchiveList(params.storedFile);
                });
            } else {
                console.warn('Unable to get a file or folder handle from indexedDB');
                // Go to Configuration if it is not already open
                setTimeout(function () {
                    if (document.getElementById('configuration').style.display === 'none') document.getElementById('btnConfigure').click();
                }, 250);
            }
        }
    });
}

document.getElementById('btnAbout').addEventListener('click', function () {
    var btnAboutElement = document.getElementById('btnAbout');
    // Don't allow this button to be clicked if button is being used as exit fullscreen button
    if (/fa-(expand|compress)/.test(btnAboutElement.innerHTML)) return;
    // Deal with use of button for printing
    if (/fa-print/.test(btnAboutElement.innerHTML)) {
        printIntercept();
        return;
    }
    // Check if we're 'unclicking' the button
    var searchDiv = document.getElementById('about');
    if (searchDiv.style.display !== 'none') {
        setTab();
        return;
    }
    setAbout();
});
var selectFired = false;
var archiveList = document.getElementById('archiveList');
archiveList.addEventListener('keydown', function (e) {
    e.preventDefault();
    if (/^Enter$/.test(e.key)) {
        selectArchive(e);
    } else if (/^ArrowDown$/.test(e.key)) {
        if (archiveList.selectedIndex === archiveList.length - 1) archiveList.selectedIndex = 0;
        else archiveList.selectedIndex++;
    } else if (/^ArrowUp$/.test(e.key)) {
        if (archiveList.selectedIndex === 0) archiveList.selectedIndex = archiveList.length - 1;
        else archiveList.selectedIndex--;
    }
});
archiveList.addEventListener('change', selectArchive);
archiveList.addEventListener('click', function (e) {
    // Esnsure the clicked item is selected in the dropdown
    if (e.target.value) archiveList.value = e.target.value;
    // Only accept the click if there is one archive in the list
    if (archiveList.length === 1) selectArchive(e);
});
archiveList.addEventListener('mousedown', function () {
    // Unselect any selected option so that the user can select the same option again
    if (archiveList.length > 1 && ~archiveList.selectedIndex) archiveList.selectedIndex = -1;
});
currentArchiveLink.addEventListener('click', function (e) {
    e.target.value = archiveList.value = currentArchiveLink.dataset.archive;
    selectArchive(e);
});
openCurrentArchive.addEventListener('click', function (e) {
    e.target.value = archiveList.value = currentArchiveLink.dataset.archive;
    selectArchive(e);
});

function selectArchive (list) {
    if (selectFired) return;
    // If nothing was selected, user will have to click again
    if (!list.target.value) return;
    selectFired = true;
    // Watchdog: selectFired debounces the duplicate change/click events fired by the list, but
    // if an archive load fails in a code path that never resets the flag, the list would become
    // permanently unresponsive, so reset it after ample time for any load to have completed
    setTimeout(function () {
        selectFired = false;
    }, 10000);
    var selected = list.target.value;
    // Void any previous picked file to prevent it launching
    params.storedFile = selected;
    if (params.pickedFile && params.pickedFile.name !== selected) {
        params.pickedFile = '';
    }
    if (params.useOPFS && params.deleteOPFSEntry) {
        // User requested deletion of an OPFS entry, seek confirmation first
        var message = 'Are you sure you want to delete the OPFS entry for ' + selected;
        if (/\.zimaa$/i.test(selected)) message += ' <b>and all its parts</b>';
        message += '?';
        return uiUtil.systemAlert(message, 'Delete OPFS entries', true, null, 'Delete ZIM')
            .then(function (confirmed) {
            if (confirmed) {
                cache.deleteOPFSEntry(selected).then(function () {
                    settingsStore.removeItem('lastSelectedArchive');
                    params.rescan = true;
                    processNativeDirHandle(params.pickedFolder);
                });
            }
            document.getElementById('btnDeleteOPFSEntry').click();
            selectFired = false;
        });
    }
    if (params.useOPFS && params.exportOPFSEntry) {
        // User requested export of an OPFS entry
        // First check that user is not trying to export a split ZIM archive (which is impossible)
        if (/\.zimaa$/i.test(selected)) {
            selectFired = false;
            return uiUtil.systemAlert('It is unfortunately not possible to export all the parts of a split ZIM archive using this app. ' +
                'For split ZIMs, you are limited to opening or deleting the archive (and its parts).');
        }
        // Show the spinner while the OPFS entry is exported
        uiUtil.pollSpinner('Exporting OPFS entry...', true);
        document.getElementById('btnExportOPFSEntry').click();
        return cache.exportOPFSEntry(selected).then(function (exported) {
            uiUtil.clearSpinner();
            selectFired = false;
            if (exported) {
                uiUtil.systemAlert('The OPFS entry for ' + selected + ' was successfully exported to the selected folder.');
            } else {
                uiUtil.systemAlert('The OPFS entry for ' + selected + ' could not be exported.');
            }
        });
    }
    // Show the spinner because on some sytems loading the archive is slow
    uiUtil.pollSpinner('Loading archive...', 9000);
    var resetUI = function () {
        document.getElementById('openLocalFiles').style.display = 'none';
        document.getElementById('rescanStorage').style.display = 'block';
        document.getElementById('usage').style.display = 'none';
        selectFired = false;
    };
    // We need to handle the case where the user dragged and dropped multiple files into the app
    if (archiveFilesLegacy.files.length > 0) {
        // Let's see if the selected file is available in the legacy archive file list
        var fileFound = false;
        for (var i = 0; i < archiveFilesLegacy.files.length; i++) {
            if (archiveFilesLegacy.files[i].name === selected) {
                fileFound = true;
                break;
            }
        }
        if (fileFound) {
            params.pickedFile = archiveFilesLegacy.files[i];
            setTimeout(resetUI, 100);
            return setLocalArchiveFromFileList([params.pickedFile], true);
        }
    }
    var selectViaFSHandles = function () {
        // A folder read with the legacy reader because the File System Access API refused it has no stored handle
        // (we delete it on the drop), so its files have to take precedence here, or we would tell the user that no
        // handle could be retrieved while holding everything needed to open the archive
        if ((window.showOpenFilePicker || params.useOPFS) && !legacyFolderFiles.length) {
            return getNativeFSHandle(function (handle) {
                resetUI();
                if (!handle) {
                    if (window.fs && params.storedFilePath) {
                        // Fall back to using the Electron APIs
                        params.pickedFolder = params.storedFilePath.replace(/[^\\/]+$/, '');
                        return setLocalArchiveFromArchiveList(selected);
                    }
                    console.error('No handle was retrieved');
                    document.getElementById('openLocalFiles').style.display = 'block';
                    document.getElementById('rescanStorage').style.display = 'none';
                    return uiUtil.systemAlert('We could not get a handle to the previously picked file or folder!<br>' +
                        'This is probably because the contents of the folder have changed. Please try picking it again.');
                }
                if (handle.kind === 'directory') {
                    params.pickedFolder = handle;
                    return setLocalArchiveFromArchiveList(params.storedFile);
                } else if (handle.kind === 'file') {
                    return handle.getFile().then(function (file) {
                        params.pickedFile = file;
                        params.pickedFile.handle = handle;
                        return setLocalArchiveFromArchiveList(selected);
                    }).catch(function (err) {
                        console.error('Unable to read previously picked file!', err);
                        uiUtil.systemAlert('We could not retrieve the previously picked file or folder!<br>Please try picking it again.');
                        document.getElementById('openLocalFiles').style.display = 'block';
                        document.getElementById('rescanStorage').style.display = 'none';
                    });
                }
            });
        } else if (typeof MSApp === 'undefined' && !window.fs && params.webkitdirectory) {
            // If we don't have any picked files or directories...
            if (!legacyFolderFiles.length && !archiveFilesLegacy.files.length) {
                appstate.waitForFileSelect = selected;
                // No files are set, so we need to ask user to select the file or directory again
                if (params.pickedFolder || params.archiveListFromFolder || document.getElementById('archiveList').options.length > 1) {
                    archiveDirLegacy.click();
                } else {
                    archiveFilesLegacy.click();
                }
            } else {
                console.debug('Files are set, attempting to select ' + selected);
                params.pickedFile = selected;
                if (legacyFolderFiles.length) {
                    // A file read from a dropped folder has no webkitRelativePath, so there is no folder to record
                    params.pickedFolder = (legacyFolderFiles[0].webkitRelativePath || '').replace(/\/[^/]*$/, '');
                    params.pickedFile = '';
                }
                setLocalArchiveFromArchiveList(selected);
            }
        } else {
            setLocalArchiveFromArchiveList(selected);
        }
        setTimeout(resetUI, 0);
    };
    // In Electron or NWJS, prefer to load the archive with Node fs methods whenever the current
    // folder is known by a real path (e.g. it was picked with the native folder dialogue, which
    // returns a path rather than a handle, or restored from a stored path at launch): loading
    // through a File System Access handle is less reliable in these frameworks (Chromium File
    // snapshots can be invalidated on Windows by concurrent access to the underlying file).
    // DEV: do not substitute a stored path when params.pickedFolder is an FSA handle: the stored
    // path may point to a different folder containing a same-named (e.g. partially downloaded)
    // copy of the selected archive, which would then be loaded silently in place of the right one
    if (window.fs && !params.useOPFS && params.pickedFolder && typeof params.pickedFolder === 'string') {
        var folderPath = params.pickedFolder.replace(/[\\/]+$/, '');
        // A bare drive letter ('W:') is drive-relative in Node, so ensure a root slash
        if (/^[A-Za-z]:$/.test(folderPath)) folderPath += '/';
        window.fs.stat(folderPath.replace(/\/$/, '') + '/' + selected, function (err, stats) {
            if (!err && stats) {
                console.debug('Loading ' + selected + ' with Node fs from verified folder path: ' + folderPath);
                setLocalArchiveFromArchiveList(selected);
                setTimeout(resetUI, 0);
            } else {
                // The selected archive is not at the known path: fall back to handles
                selectViaFSHandles();
            }
        });
        return;
    }
    selectViaFSHandles();
}

// Legacy file picker is used as a fallback when all other pickers are unavailable
archiveFilesLegacy.addEventListener('change', function (files) {
    var filesArray = Array.from(files.target.files);
    // Construct a list of filenames joined with <li> tags
    var filenamesList = '';
    var filesSize = 0;
    filesArray.forEach(function (file) {
        filesSize += file.size;
        filenamesList += '<li>' + file.name + '</li>';
    });
    if (params.useOPFS) {
        // Abort if user didn't select any files
        if (filesArray.length === 0) return;
        // Check the size of the files does not exceed the quota
        if (filesSize > appstate.OPFSQuota) {
            return uiUtil.systemAlert('<p>The total size of the selected files is <b>' + (filesSize / 1024 / 1024 / 1024).toFixed(2) +
            ' GB</b>, which<br />exceeds the estimated OPFS quota of <b>' + (appstate.OPFSQuota / 1024 / 1024 / 1024).toFixed(2) + ' GB</b>!',
            'OPFS Quota Exceeded', null, null, null, 'Cancel');
        }
        return uiUtil.systemAlert('<p>Do you want to add these files to the Private File System?<p><ul>' + filenamesList + '</ul>',
        'Add to OPFS', true, null, 'Add to OPFS').then(function (confirmed) {
            if (!confirmed) return;
            // User has chosen a file or files to store in the Origin Private File System
            // This operation can take a long time, so show opsPanel
            uiUtil.pollOpsPanel('<i class="fas fa-sync-alt fa-spin"></i>&emsp;<b>Please wait:</b> Importing files to OPFS...', true);
            return cache.importOPFSEntries(filesArray).then(function () {
                uiUtil.systemAlert('<p>The selected files were successfully added to the OPFS!</p><p><b>We will now reload the app, so that the file(s) can be accessed at full speed.</b></p>')
                .then(function () {
                    // Set the app to load this file on startup
                    settingsStore.setItem('lastSelectedArchive', filesArray[0].name, Infinity);
                    window.location.reload();
                });
                uiUtil.pollOpsPanel();
                processNativeDirHandle(params.pickedFolder);
                cache.populateOPFSStorageQuota();
            }).catch(function (err) {
                console.error('Unable to import files to OPFS!', err);
                var message = '<p>We could not import the selected files to the OPFS!</p><p>Reason: ' + util.escapeHtml(err.message) + '</p>';
                if (/iOS/.test(params.appType) || /^((?!chrome|android).)*safari/i.test(navigator.userAgent)) message = '<p>Unfortunately, Safari and iOS browsers do not currently support importing files into the OPFS. Please disable the OPFS and use other file selection options.</p><p>Error message: ' + util.escapeHtml(err.message) + '</p>';
                uiUtil.pollOpsPanel();
                uiUtil.systemAlert(message, 'OPFS import error').then(function () {
                    // Delete each of the files that failed to import
                    filesArray.forEach(function (file) {
                        cache.deleteOPFSEntry(file.name);
                    });
                });
            });
        });
    }
    uiUtil.pollSpinner('Loading archive...', 9000);
    params.pickedFolder = null;
    // A picked file supersedes any folder picked or dropped before it, so forget that folder's files and the fact
    // that the archive list came from it: otherwise setLocalArchiveFromArchiveList() would look for this file among
    // the folder's files, and a reload would reopen the folder picker in place of this one
    legacyFolderFiles = [];
    params.archiveListFromFolder = false;
    settingsStore.setItem('archiveListFromFolder', false, Infinity);
    params.pickedFile = null;
    if (params.storedFile === params.packagedFile) {
        params.storedFile = null;
        params.storedFilePath = null;
    }
    if (filesArray.length === 1) {
        params.pickedFile = filesArray[0];
        params.storedFile = params.pickedFile.name.replace(/\.zim\w\w$/i, '.zimaa');
    }
    if (params.webkitdirectory) {
        settingsStore.setItem('pickedFolder', '', Infinity);
        processFilesArray(filesArray);
    }
    var selected = params.storedFile;
    if (appstate.waitForFileSelect) {
        selected = appstate.waitForFileSelect;
        appstate.waitForFileSelect = null;
        // Select the selected file in the dropdown list of archives
        document.getElementById('archiveList').value = selected;
        console.debug('Files are set, attempting to select ' + selected);
    }
    if (!window.fs && (params.webkitdirectory || params.useOPFS)) {
        // populateDropDownListOfArchives([params.pickedFile], true);
        setLocalArchiveFromArchiveList(selected);
    } else {
        setLocalArchiveFromFileList(files.target.files);
    }
});
// But in preference, use UWP, File System Access API
document.getElementById('archiveFile').addEventListener('click', function () {
    if (typeof Windows !== 'undefined' && typeof Windows.Storage !== 'undefined') {
        // UWP FilePicker
        pickFileUWP();
    } else if (typeof window.showOpenFilePicker === 'function' || params.useOPFS) {
        if (params.useOPFS) {
            // We need to pick a file and store it in the OPFS, so we use the legacy picker
            archiveFilesLegacy.click();
        } else {
            // File System Access API file picker
            pickFileNativeFS();
        }
    } else if (window.fs && window.dialog) {
        // Electron file picker if showOpenFilePicker is not available
        dialog.openFile();
    } else {
        // Legacy file picker
        archiveFilesLegacy.click();
    }
});
// Legacy webkitdirectory file picker is used as a fallback when File System Access API is unavailable
archiveDirLegacy.addEventListener('change', function (files) {
    if (files.target.files.length) {
        scanLegacyFolderforArchives(Array.from(files.target.files));
    } else {
        appstate.waitForFileSelect = null;
        console.log('User cancelled directory picker, or chose a directory with no files');
    }
});
document.getElementById('archiveFiles').addEventListener('click', function (e) {
    if (typeof Windows !== 'undefined' && typeof Windows.Storage !== 'undefined') {
        // UWP FolderPicker
        pickFolderUWP();
    } else if (typeof window.showOpenFilePicker === 'function') {
        // Native File System API folder picker
        pickFolderNativeFS();
    } else if (window.fs && window.dialog) {
        // Electron fallback
        appstate.dirDialogPurpose = 'archives';
        dialog.openDirectory();
    } else if (params.webkitdirectory) {
        // Legacy webkitdirectory file picker
        archiveDirLegacy.click();
    }
});
document.getElementById('useOPFSCheck').addEventListener('change', function (e) {
    var checkStorageType = function () {
        // Requesting persistent storage (but we'll proceed anyway if the OPFS is available, even if persistence is not granted)
        if (e.target.checked) {
            return cache.requestPersistentStorage();
        } else {
            return Promise.resolve(false);
        }
    };
    if (e.target.checked && /Electron/i.test(params.appType)) {
        checkStorageType = function () {
            return uiUtil.systemAlert('<p>There is no advantage to using the Origin Private File System for Electron or NWJS apps.</p><p>Do you still want to use it?</p>',
            'Use OPFS?', true, null, 'Use OPFS');
        };
    }
    return checkStorageType().then(function (confirmed) {
        if (confirmed) {
            params.useOPFS = e.target.checked;
            setOPFSUI();
            if (params.useOPFS) {
                params.storedFile = null;
                params.storedFilePath = null;
                params.pickedFile = null;
                params.pickedFolder = null;
                settingsStore.removeItem('lastSelectedArchive');
                params.rescan = true;
                loadOPFSDirectory();
            } else {
                populateDropDownListOfArchives([], true);
            }
        } else {
            e.target.checked = false;
            params.useOPFS = false;
            settingsStore.setItem('useOPFS', false, Infinity);
            setOPFSUI();
        }
    });
});
function loadOPFSDirectory () {
    if (navigator && navigator.storage && ('getDirectory' in navigator.storage)) {
        console.debug('Loading the OPFS directory');
        return navigator.storage.getDirectory().then(function (dir) {
            params.pickedFolder = dir;
            processNativeDirHandle(dir);
            setOPFSUI();
        }).catch(function (err) {
            console.error('Unable to get Origin Private File System!', err);
            uiUtil.systemAlert('<p>We could not access the Origin Private File System!</p><p>Please try picking a folder instead.</p><p>Reported error: ' + util.escapeHtml(err) + '</p>');
            params.useOPFS = false;
            setOPFSUI();
        });
    } else {
        params.useOPFS = false;
        settingsStore.setItem('useOPFS', false, Infinity);
        setOPFSUI();
        return uiUtil.systemAlert('<p>Your browser does not support the Origin Private File System!</p><p>Please try picking a folder instead.</p>');
    }
}
function setOPFSUI () {
    var useOPFS = document.getElementById('useOPFSCheck');
    var archiveFile = document.getElementById('archiveFile');
    var archiveFileCol = document.getElementById('archiveFileCol');
    var archiveFileLabel = document.getElementById('archiveFileLabel');
    var archiveFiles = document.getElementById('archiveFiles');
    var archiveFilesCol = document.getElementById('archiveFilesCol');
    var archiveFilesLabel = document.getElementById('archiveFilesLabel');
    var btnDeleteOPFSEntry = document.getElementById('btnDeleteOPFSEntry');
    var btnExportOPFSEntry = document.getElementById('btnExportOPFSEntry');
    var OPFSQuota = document.getElementById('OPFSQuota');
    var determinedTheme = params.cssUITheme == 'auto' ? cssUIThemeGetOrSet('auto', true) : params.cssUITheme;
    if (params.useOPFS) {
        settingsStore.setItem('useOPFS', true, Infinity);
        useOPFS.checked = true;
        archiveFiles.style.display = 'none';
        archiveFilesLabel.style.display = 'none';
        archiveFileLabel.classList.remove('col-6');
        archiveFileLabel.classList.add('col-12');
        archiveFileLabel.innerHTML = '<p><b>Select file(s) to add to OPFS</b>:</p>';
        archiveFile.value = 'Add file(s)';
        archiveFile.title = 'Select a single file or multiple files to add to the Origin Private File System. In total, they must not exceed the estimated quota displayed in the OPFS quota panel.';
        archiveFileCol.classList.remove('col-6');
        archiveFileCol.classList.add('col-5');
        archiveFilesCol.classList.remove('col-6');
        archiveFilesCol.classList.add('col-7');
        archiveList.style.background = determinedTheme === 'dark' ? 'darkslategray' : 'lightcyan';
        OPFSQuota.style.display = '';
        btnDeleteOPFSEntry.style.display = '';
        if ('showOpenFilePicker' in window) btnExportOPFSEntry.style.display = '';
        cache.populateOPFSStorageQuota();
    } else {
        useOPFS.checked = false;
        archiveFileCol.classList.remove('col-5');
        archiveFileCol.classList.add('col-6');
        archiveFilesCol.classList.remove('col-7');
        archiveFilesCol.classList.add('col-6');
        archiveList.style.background = '';
        if (typeof Windows === 'undefined' && typeof window.showOpenFilePicker !== 'function' && !window.dialog && !params.webkitdirectory) {
            archiveFileLabel.innerHTML = '<p><b>Pick ZIM archive(s)</b>:</p>';
            archiveFileLabel.classList.remove('col-6');
            archiveFileLabel.classList.add('col-12');
            archiveFile.title = 'Select one or more files you wish to access during this session from your device\'s storage. You may load as many files as you wish, and they will be added to the selection list above.';
            archiveFile.value = 'Select file(s)';
        } else {
            archiveFiles.style.display = '';
            archiveFilesLabel.style.display = '';
            archiveFileLabel.innerHTML = '<p><b>Pick a single unsplit archive</b>:</p>';
            archiveFileLabel.classList.remove('col-12');
            archiveFileLabel.classList.add('col-6');
            archiveFile.title = 'Select a single file from your device\'s storage. For split or multiple files, place the files in a directory and use the "Select folder" button instead.';
            archiveFile.value = 'Select file';
        }
        OPFSQuota.style.display = 'none';
        btnDeleteOPFSEntry.style.display = 'none';
        btnExportOPFSEntry.style.display = 'none';
    }
    // Enabling or disabling the OPFS affects the maximum number of search results we should return
    uiUtil.dynamicallySetMaxSearchResults();
}

// Set the OPFS UI on app launch
setOPFSUI();

document.getElementById('btnExportOPFSEntry').addEventListener('click', function () {
    params.exportOPFSEntry = !params.exportOPFSEntry;
    var determinedTheme = params.cssUITheme == 'auto' ? cssUIThemeGetOrSet('auto', true) : params.cssUITheme;
    if (params.exportOPFSEntry) {
        params.deleteOPFSEntry = false;
        archiveList.style.background = determinedTheme === 'dark' ? 'darkgoldenrod' : 'yellow';
    } else {
        setOPFSUI();
    }
    // Synchronize the OPFS file list
    if (params.pickedFolder && params.pickedFolder.kind === 'directory') {
        params.rescan = true;
        processNativeDirHandle(params.pickedFolder);
    }
});
document.getElementById('btnDeleteOPFSEntry').addEventListener('click', function () {
    params.deleteOPFSEntry = !params.deleteOPFSEntry;
    var determinedTheme = params.cssUITheme == 'auto' ? cssUIThemeGetOrSet('auto', true) : params.cssUITheme;
    if (params.deleteOPFSEntry) {
        params.exportOPFSEntry = false;
        archiveList.style.background = determinedTheme === 'dark' ? 'firebrick' : 'pink';
    } else {
        setOPFSUI();
    }
    // Synchronize the OPFS file list
    if (params.pickedFolder && params.pickedFolder.kind === 'directory') {
        params.rescan = true;
        processNativeDirHandle(params.pickedFolder);
    }
});
document.getElementById('btnRefresh').addEventListener('click', function () {
    // Refresh list of archives
    params.rescan = true;
    var btnArchiveFiles = document.getElementById('archiveFiles');
    var btnArchiveFile = document.getElementById('archiveFile');
    // Deselect any selected archive in the archiveList
    archiveList.selectedIndex = -1;
    if (!params.storedFile && !params.pickedFolder) {
        if (params.useOPFS || window.showOpenFilePicker) {
            getNativeFSHandle(function (fsHandle) {
                if (fsHandle && fsHandle.kind === 'directory') {
                    if (params.useOPFS) params.rescan = false;
                    processNativeDirHandle(fsHandle);
                    if (params.useOPFS) cache.populateOPFSStorageQuota();
                } else {
                    btnArchiveFiles.click();
                }
            });
        } else {
            uiUtil.systemAlert('You need to pick a file or folder before you can rescan it!');
        }
    } else if (params.storedFile && !params.pickedFolder) {
        console.debug('Could not automatically reload ' + params.pickedFile);
        if (!~params.storedFile.indexOf(params.packagedFile)) {
            if (archiveList.length > 1 && (params.webkitdirectory || 'showDirectoryPicker' in window)) {
                btnArchiveFiles.click();
            } else {
                btnArchiveFile.click();
            }
        } else uiUtil.systemAlert('You need to pick a file or folder before you can rescan it!');
    } else if ((window.showOpenFilePicker || params.useOPFS) && params.pickedFolder && params.pickedFolder.kind === 'directory') {
        // Note we check the type of pickedFolder above, not just the API availability, because in
        // Electron pickedFolder may be a path string (e.g. from the folder dialogue) even though
        // the File System Access API is available
        processNativeDirHandle(params.pickedFolder);
        if (params.useOPFS) cache.populateOPFSStorageQuota();
    } else if (typeof Windows !== 'undefined') {
        scanUWPFolderforArchives(params.pickedFolder);
    } else if (window.fs) {
        scanNodeFolderforArchives(params.pickedFolder);
    } else if (params.webkitdirectory) {
        document.getElementById('archiveFiles').click();
    }
});
document.getElementById('downloadTrigger').addEventListener('click', function () {
    kiwixServe.requestXhttpData(kiwixServe.getLibraryStartUrl());
});
document.querySelectorAll('input[name="contentInjectionMode"][type="radio"]').forEach(function (element) {
    element.addEventListener('change', function () {
        var returnDivs = document.getElementsByClassName('returntoArticle');
        for (var i = 0; i < returnDivs.length; i++) {
            returnDivs[i].innerHTML = '';
        }
        // Do the necessary to enable or disable the Service Worker
        setContentInjectionMode(this.value);

        // Set below if the user has to be asked whether they trust the loaded archive. The article reload
        // at the foot of this handler must wait for that answer, because declining switches the app back
        // to Restricted mode, and reloading first would load the archive in Service Worker mode regardless
        var verifyingArchive = null;

        /** DEV: PLEASE NOTE THAT "jQuery mode" HAS NOW CHANGED to "Restricted mode", but we still use "jquery" in code */

        // Actions that must be completed after switch to Restricted mode
        if (this.value === 'jquery') {
            // Hide the source verification option
            document.getElementById('enableSourceVerificationCheck').style.display = 'none';
            // If we're in a PWA UWP app, warn the user that this does not disable the PWA
            if (/^http/i.test(window.location.protocol) && /UWP\|PWA/.test(params.appType) &&
                params.allowInternetAccess === 'true') {
                uiUtil.systemAlert(
                    '<p>Please note that switching content injection mode does not revert to local code.</p>' +
                    '<p>If you wish to exit the PWA, you will need to turn off "Allow Internet access?" above.</p>'
                );
            }
        }
        if (this.value === 'serviceworker' && window.location.protocol !== 'ms-appx-web:') {
            document.getElementById('enableSourceVerificationCheck').style.display = '';
            if (params.sourceVerification && appstate.selectedArchive && appstate.selectedArchive.isReady() && appstate.selectedArchive.file._files[0].name !== params.packagedFile &&
              !settingsStore.getItem('trustedZimFiles').includes(appstate.selectedArchive.file.name)) {
                verifyingArchive = verifyLoadedArchive(appstate.selectedArchive);
            }
            if (params.manipulateImages || params.allowHTMLExtraction) {
                if (!appstate.wikimediaZimLoaded) {
                    var message = 'Please note that we are disabling "Image manipulation" and/or "Download or open current article" features, as these options ' +
                    'can interfere with ZIMs that have active content. You may turn them back on, but be aware that they are only ' +
                    'recommended for use with Wikimedia ZIMs.';
                    uiUtil.systemAlert(message);
                    if (params.manipulateImages) document.getElementById('manipulateImagesCheck').click();
                    if (params.allowHTMLExtraction) document.getElementById('allowHTMLExtractionCheck').click();
                }
            }
        }
        // Reload the currently displayed article straight away, so that anchor click handling
        // (which differs between Restricted and Service Worker mode) is applied to the page that
        // is already open, instead of only taking effect on the next navigation. NB if the user is
        // being asked whether they trust the archive, this must not run until they have answered:
        // params.contentInjectionMode is only switched back to 'jquery' when they decline, so an
        // immediate reload would load the archive in Service Worker mode whatever the answer
        var reloadCurrentArticle = function () {
            if (appstate.selectedArchive && appstate.selectedArchive.isReady()) {
                if (params.lastPageVisit) {
                    goToArticle(params.lastPageVisit.replace(/@[^@].+$/, ''));
                } else {
                    goToMainArticle();
                }
            }
            params.themeChanged = false;
        };
        if (verifyingArchive) {
            verifyingArchive.then(reloadCurrentArticle);
        } else {
            reloadCurrentArticle();
        }
    });
});
document.getElementById('allowInternetAccessCheck').addEventListener('change', function () {
    document.getElementById('serverResponse').style.display = 'none';
    params.allowInternetAccess = this.checked;
    if (!this.checked) {
        document.getElementById('downloadLinks').style.display = 'none';
        if (/^http/i.test(window.location.protocol)) {
            var message;
            if (!/PWA/.test(params.appType)) {
                message = '<p>You are accessing Kiwix JS from a remote server, and it is not possible to disable Internet access fully without exiting the app.</p>' +
                    '<p>Please visit <a href="https://kiwix.github.io/kiwix-js-pwa/app" target="_blank">Kiwix JS UWP/Electron/NWJS</a> to find an app version that will run fully offline.</p>';
                uiUtil.systemAlert(message);
                this.checked = true;
                params.allowInternetAccess = true;
                return;
            } else if (!/UWP|Electron/.test(params.appType)) {
                uiUtil.systemAlert("This PWA can run offline, but to be absolutely sure that it won't contact the server to update itself, you should shut " +
                    'off the Internet connection on your computer. By design, the PWA spec allows an offline app to check whether the Service Worker ' +
                    'code has changed, and this app cannot override that completely.');
            } else if (/UWP/.test(params.appType)) {
                message = '<p>This will switch to using locally packaged code only. Configuration settings may be lost.</p>' +
                    '<p><b>WARNING:</b> App will re-load in Restricted mode!</p>';
                var that = this;
                var launchLocal = function () {
                    settingsStore.setItem('allowInternetAccess', false, Infinity);
                    var uriParams = '?allowInternetAccess=false&contentInjectionMode=jquery';
                    // Commented line below causes crash when there are too many archives
                    // uriParams += '&listOfArchives=' + encodeURIComponent(settingsStore.getItem('listOfArchives'));
                    // NB only send these when we have a value: an empty value now clears the setting on the
                    // receiving side (see the parser in init.js), and we do not want to void a pointer there
                    // merely because this instance has none
                    uriParams += params.storedFile ? '&lastSelectedArchive=' + encodeURIComponent(params.storedFile) : '';
                    uriParams += params.lastPageVisit ? '&lastPageVisit=' + encodeURIComponent(params.lastPageVisit) : '';
                    // Void the PWA_launch signal so that user will be asked again next time
                    params.localUWPSettings.PWA_launch = '';
                    window.location.href = 'ms-appx-web:///www/index.html' + uriParams;
                    console.warn('Beam me down, Scotty!');
                };
                uiUtil.systemAlert(message, 'Information', true, 'Cancel', 'Reload app').then(function (response) {
                    if (response) {
                        launchLocal();
                    } else {
                        that.checked = true;
                        params.allowInternetAccess = true;
                        document.getElementById('btnConfigure').click();
                    }
                });
            }
        }
    } else {
        // We can check for updates if the user has allowed Internet access
        checkUpdateServer();
    }
    settingsStore.setItem('allowInternetAccess', params.allowInternetAccess, Infinity);
    library.style.borderColor = '';
    library.style.borderStyle = '';
    // Turn on BitTorrent seeding if the value in Settings is set to true, and the user has allowed Internet access
    if (torrentClient.isAvailable()) {
        if (params.allowInternetAccess) {
            // Restore the value, which we may have temporarily changed to false when the user disabled Internet access
            params.keepTorrentSeeding = settingsStore.getItem('keepTorrentSeeding') === 'true';
        } else {
            // Temporarily disable seeding if the user has disabled Internet access
            params.keepTorrentSeeding = false;
        }
        keepTorrentSeedingCheck.checked = params.keepTorrentSeeding; // Don't click the value, because that would change the stored value in Settings if temporarily disabled
        kiwixServe.clearSeedingStatus();
        torrentClient.setSeeding(params.keepTorrentSeeding);
    }
});
document.getElementById('cssCacheModeCheck').addEventListener('change', function () {
    params.cssCache = this.checked;
    settingsStore.setItem('cssCache', params.cssCache, Infinity);
    params.themeChanged = true;
    // If we've disabled CSS caching, we need to set cssSource to use the default ZIM style
    if (!params.cssCache && params.cssSource !== 'auto') {
        uiUtil.systemAlert('Use of ZIM-provided Wikimedia stylesheets will reset the ZIM style (mobile, desktop) to the default.',
            'Warning!', true).then(function (rtn) {
            if (rtn) {
                document.getElementById('cssModeAutoRadio').click();
            } else {
                params.cssCache = true;
                document.getElementById('cssCacheModeCheck').checked = params.cssCache;
                settingsStore.setItem('cssCache', params.cssCache, Infinity);
                params.themeChanged = false;
            }
        });
    }
});
document.getElementById('navButtonsPosCheck').addEventListener('change', function (e) {
    params.navButtonsPos = e.target.checked ? 'top' : 'bottom';
    settingsStore.setItem('navButtonsPos', params.navButtonsPos, Infinity);
    uiUtil.systemAlert('This setting will be applied on next app launch');
});
document.getElementById('imageDisplayModeCheck').addEventListener('change', function (e) {
    if (!this.checked) {
        uiUtil.systemAlert('Please note that some images may still display if the ZIM type requires it (e.g. Zimit ZIMs, PhET, Gutenberg).');
    }
    params.imageDisplay = this.checked;
    params.imageDisplayMode = this.checked ? 'progressive' : 'manual';
    params.themeChanged = params.imageDisplay; // Only reload page if user asked for all images to be displayed
    settingsStore.setItem('imageDisplay', params.imageDisplay, Infinity);
});
document.getElementById('manipulateImagesCheck').addEventListener('click', function () {
    params.manipulateImages = this.checked;
    settingsStore.setItem('manipulateImages', params.manipulateImages, Infinity);
    if (this.checked && !params.displayHiddenBlockElements && !params.noWarning) {
        if (/UWP/.test(params.appType)) {
            uiUtil.systemAlert('<p><b>WORKAROUND FOR UWP APP:</b> To save an image to disk, please select the ' +
                '"Download or open current article" option below, load the article you require, and export it to a browser window by clicking the breakout icon.</p>' +
                '<p>You will then be able to right-click or long-press images in the exported page and save them.</p>');
        } else if (params.isNWJS) {
            uiUtil.systemAlert('Unfortunately there is currently no way to save an image to disk in the NWJS version of this app.<br>You can do this in the PWA version: please visit https://pwa.kiwix.org.');
        } else if (params.contentInjectionMode === 'serviceworker' && appstate.selectedArchive &&
            !/wikipedia|wikivoyage|mdwiki|wiktionary/i.test(appstate.selectedArchive.file.name)) {
            uiUtil.systemAlert('Please be aware that Image manipulation can interfere with non-Wikimedia ZIMs (particularly ZIMs that have active content). If you cannot access the articles in such a ZIM, please turn this setting off.');
        } else if (/PWA/.test(params.appType) && params.contentInjectionMode === 'jquery') {
            uiUtil.systemAlert('Be aware that this option may interfere with active content if you switch to Service Worker mode.');
        }
    }
    params.themeChanged = true;
});
['btnReset', 'btnReset2'].forEach(function (id) {
    document.getElementById(id).addEventListener('click', function () {
        resetApp.reset();
    });
});
document.getElementById('btnRefreshApp').addEventListener('click', function () {
    window.location.reload();
});
document.getElementById('bypassAppCacheCheck').addEventListener('change', function () {
    // DEV: This setting used to be refused outside Service Worker mode, but Restricted mode does not unregister the
    // Service Worker here: it only stops it intercepting requests for ZIM assets, so the app's own code is still
    // served from the app cache, which is exactly what this setting bypasses (see setContentInjectionMode below).
    // The old guard therefore blocked a bypass that does work, and because it rejected the change in both
    // directions, it also made Developer mode impossible to turn off without first returning to Service Worker
    // mode. Worse, its this.checked = false was written for the turn-on case only, so on the turn-off path the box
    // was already unticked and the line did nothing: the checkbox showed Developer mode off while params.appCache
    // said it was still on, until the next launch put the tick back [kiwix-js-pwa #926, cf. kiwix-js #1465]
    params.appCache = !this.checked;
    settingsStore.setItem('appCache', params.appCache, Infinity);
    // Apply the assets cache rule stated in init.js at the moment the mode changes, not merely at the next boot,
    // or the app sits in the very state that rule exists to prevent (Developer Mode on, assets still cached) for
    // the rest of the session. NB we clamp params only: the stored preference is left alone so that it comes back
    // when Developer Mode is switched off [kiwix-js-pwa #926]
    params.assetsCache = cache.assetsCacheAllowed();
    resetApp.reset('cacheAPI');
    // This will also send any new values to Service Worker
    refreshCacheStatus();
});
if (window.electronAPI) {
    // DEV to find the callback for this call, search for electronAPI.on('get-store-value' above
    electronAPI.getStoreValue('expressPort');
    document.getElementById('expressPortInput').addEventListener('change', function (e) {
        // Ensure the port is a number and the value matches a permitted value
        var proposedPort = parseInt(e.target.value);
        if (proposedPort !== e.target.value && (proposedPort < 1024 || proposedPort > 65535)) {
            e.target.value = params.expressPort;
            setTimeout(function () {
                uiUtil.systemAlert('Please enter a valid port number between 1024 and 65535!');
            }, 250);
        } else {
            params.expressPort = proposedPort;
            electronAPI.setStoreValue('expressPort', params.expressPort);
            setTimeout(function () {
                uiUtil.systemAlert('Please note that the new port setting will only be applied after restarting the app.');
            }, 250);
        }
    });
    // Set the Zoom values for the window
    electronAPI.setZoomLimits(1, 3);

    // External access toggle handler
    var externalAccessCheckbox = document.getElementById('externalAccessCheckbox');

    // Get initial state when app loads
    electronAPI.getExternalAccessState().then(function (result) {
        externalAccessCheckbox.checked = result.enabled;
        console.log('Initial external access binding:', result.binding);
        uiUtil.setExpressServerUI(params.expressPort, result.localIP);
    });

    // Handle checkbox toggle
    externalAccessCheckbox.addEventListener('change', function (e) {
        var enable = e.target.checked;
        if (enable) {
            // Show warning before enabling external access
            var warningMessage = '<p>⚠️ Warning⚠️</p>' +
            '<p>You are about to allow other devices on your network to access this app!</p>' +
            '<p>Only enable this on trusted networks (home/office). Never enable on public WiFi or unsecured hotspots.' +
            'This feature will automatically turn OFF when you restart the app.</p>' +
            '<p>Are you sure you want to continue?</p>';
            uiUtil.systemAlert(warningMessage, 'Enable External Access?', true, 'Cancel', 'Continue')
                .then(function (confirmed) {
                    if (confirmed) {
                        // User confirmed - proceed with enabling
                        performToggle(true, e);
                    } else {
                        // User cancelled - revert checkbox
                        e.target.checked = false;
                    }
                });
        } else {
            // Disabling doesn't need confirmation
            performToggle(false, e);
        }
    });

    // Helper function to perform the actual toggle
    function performToggle (enable, event) {
        electronAPI.toggleExternalAccess(enable).then(function (result) {
            if (result.success) {
                console.log('External access toggled. New binding:', result.binding);
                var appAccessURI = 'http://' + (result.localIP || 'localhost') + ':' + params.expressPort;
                uiUtil.setExpressServerUI(params.expressPort, result.localIP);
                var message = enable
                    ? 'External access enabled. Other devices on your network can now access this app at <a href="' + appAccessURI + '" target="_blank">' + appAccessURI + '</a>'
                    : 'External access disabled. App is now only accessible from localhost.';
                setTimeout(function () {
                    uiUtil.systemAlert(message, 'Server Access Status');
                }, 250);
            } else {
                event.target.checked = !enable; // Revert checkbox on error
            }
        }).catch(function (err) {
            console.error('Error toggling external access:', err);
            event.target.checked = !enable; // Revert checkbox on error
        });
    }
}
document.getElementById('libzimSearchType').addEventListener('change', function (e) {
    params.libzimSearchType = e.target.checked ? 'searchWithSnippets' : 'search';
    settingsStore.setItem('libzimSearchType', params.libzimSearchType, Infinity);
    uiUtil.dynamicallySetMaxSearchResults();
});

document.getElementById('disableDragAndDropCheck').addEventListener('change', function () {
    params.disableDragAndDrop = !!this.checked;
    settingsStore.setItem('disableDragAndDrop', params.disableDragAndDrop, Infinity);
    uiUtil.systemAlert('<p>We will now attempt to reload the app to apply the new setting.</p>' +
        '<p>(If you cancel, then the setting will only be applied when you next start the app.)</p>', 'Reload app', true).then(function (result) {
        if (result) {
            window.location.reload();
        }
    });
});
// Source verification only makes sense in SW mode, as doing the same in jQuery mode is redundant.
// NB test the start of the mode string, as init.js does when reading params.sourceVerification back: the
// parenthesized ('serviceworker' || 'serviceworkerlocal') this replaces short-circuited to its first operand,
// so it was only ever an exact match on 'serviceworker'
document.getElementById('enableSourceVerificationCheck').style.display = /^serviceworker/.test(params.contentInjectionMode) ? 'block' : 'none';
document.getElementById('enableSourceVerificationCheck').addEventListener('change', function () {
    params.sourceVerification = this.checked;
    settingsStore.setItem('sourceVerification', this.checked, Infinity);
});
document.getElementById('autoUpdatePWACheck').addEventListener('change', function () {
    params.autoUpdatePWA = this.checked;
    settingsStore.setItem('autoUpdatePWA', params.autoUpdatePWA, Infinity);
});
document.getElementById('hideActiveContentWarningCheck').addEventListener('change', function () {
    params.hideActiveContentWarning = this.checked;
    settingsStore.setItem('hideActiveContentWarning', params.hideActiveContentWarning, Infinity);
    refreshCacheStatus();
});
document.getElementById('useLibzimReaderCheck').addEventListener('change', function (e) {
    if (params.debugLibzimASM === 'disable') {
        uiUtil.systemAlert('You cannot use the libzim reader if you have disabled it in the dropdown above!');
        this.checked = false;
        params.useLibzim = false;
    } else if (this.checked && params.useLegacyZimitSupport) {
        // The libzim reader serves Zimit content untransformed, so legacy Zimit pages navigate the app in a loop
        uiUtil.systemAlert('You cannot use the libzim reader together with legacy Zimit support. Please turn off legacy Zimit support first.');
        this.checked = false;
        params.useLibzim = false;
    } else {
        params.useLibzim = e.target.checked;
    }
    // The user has now made an explicit choice, so it overrides any temporary switch made in handleUnsupportedReplayWorker
    appstate.libzimSuspended = false;
    settingsStore.setItem('useLibzim', params.useLibzim, Infinity);
    refreshAPIStatus();
});
document.getElementById('useLegacyZimitSupportCheck').addEventListener('change', function (e) {
    // A libzim reader the app has turned off for the current archive is still the user's saved choice
    if (e.target.checked && (params.useLibzim || appstate.libzimSuspended)) {
        e.target.checked = false;
        return uiUtil.systemAlert('You cannot use legacy Zimit support together with the experimental libzim reader. Please turn off the libzim reader first.');
    }
    if (navigator.serviceWorker.controller) {
        params.useLegacyZimitSupport = e.target.checked;
        refreshAPIStatus();
        return uiUtil.systemAlert('<p>We need to reload the app to apply the new setting</p>', 'Reload app', true)
        .then(function (input) {
            if (input) {
                settingsStore.setItem('useLegacyZimitSupport', params.useLegacyZimitSupport, Infinity);
                console.log('Sending message to Service Worker to ' + (params.useLegacyZimitSupport ? 'deisable' : 'enable') + ' Zimit support...');
                navigator.serviceWorker.controller.postMessage({
                    action: params.useLegacyZimitSupport ? 'disableReplayWorker' : 'enableReplayWorker'
                });
                window.location.reload();
            } else {
                // Revert the checkbox
                e.target.checked = !e.target.checked;
                params.useLegacyZimitSupport = e.target.checked;
                refreshAPIStatus();
            }
        });
    }
});

// Function to restore the fullscreen/orientation lock state on user click in-app
// This is necessary because the browser will not restore the state without a user gesture
var refreshFullScreen = function (evt) {
    // console.debug('refreshFullScreen starting');
    // Don't react if user is selecting an archive or setting the lock orientation
    if (/archiveFilesLegacy|lockDisplayOrientationDrop/.test(evt.target.id)) return;
    // Don't react when picking archive or directory with the File System Access API (because entering fullscreen blocks the permissions prompt)
    if (evt.target.parentElement && evt.target.parentElement.id === 'archiveList' && window.showDirectoryPicker) return;
    if (params.lockDisplayOrientation && (evt.target.id === 'btnAbout' ||
        (evt.target.parentElement && evt.target.parentElement.id === 'btnAbout'))) {
        if (uiUtil.appIsFullScreen()) {
            // Cancel fullscreen mode
            uiUtil.lockDisplayOrientation().then(function () {
                setDynamicIcons();
            });
            params.lockDisplayOrientation = '';
            settingsStore.setItem('lockDisplayOrientation', '', Infinity);
            document.getElementById('lockDisplayOrientationDrop').value = '';
        } else {
            // Enter fullscreen mode
            uiUtil.lockDisplayOrientation(params.lockDisplayOrientation).then(function () {
                setDynamicIcons();
                resizeIFrame();
            }).catch(function () {
                setDynamicIcons();
                resizeIFrame();
            });
        }
    } else {
        if (params.lockDisplayOrientation) uiUtil.lockDisplayOrientation(params.lockDisplayOrientation).catch(function () {});
    }
};
// Add event listener to the app UI
document.getElementById('search-article').addEventListener('mouseup', refreshFullScreen);
// Set the UI for the current fullscreen/orientation lock state
document.getElementById('lockDisplayOrientationDrop').value = params.lockDisplayOrientation || '';

document.getElementById('lockDisplayOrientationDrop').addEventListener('change', function (event) {
    var that = this;
    if (event.target.value) {
        return uiUtil.lockDisplayOrientation(event.target.value).then(function (rtn) {
            if (rtn === 'unsupported') {
                uiUtil.systemAlert('The Screen Orientation Lock API is not supported on this device!');
                that.value = params.lockDisplayOrientation || '';
            } else {
                params.lockDisplayOrientation = event.target.value || '';
                settingsStore.setItem('lockDisplayOrientation', params.lockDisplayOrientation, Infinity);
                if (rtn === 'click') {
                    uiUtil.systemAlert((!params.PWAInstalled && /iOS/.test(params.appType)
                        ? '<p>In Safari on iOS, consider adding this app to your homescreen (Share --&gt Add to Home), which will give a better experience than full-screen mode.</p>' : '') +
                         '<p>Please click the &nbsp;<i class="fas fa-expand"></i>&nbsp; button top-right to enter full-screen mode.</p>'
                    );
                }
            }
            setDynamicIcons();
        }).catch(function (err) {
            // Note that in desktop contexts, the API might reject, but could still work
            if (err.name === 'NotSupportedError') {
                params.lockDisplayOrientation = event.target.value || '';
                settingsStore.setItem('lockDisplayOrientation', params.lockDisplayOrientation, Infinity);
                that.value = params.lockDisplayOrientation || '';
                if (params.lockDisplayOrientation) {
                    uiUtil.systemAlert('<p>The following error was received (this is expected on Desktop devices):</p>' +
                    '<blockquote><code>' + err.toString() + '</code></blockquote>' +
                    "<p>If screen lock doesn't work, please change setting back to 'Normal' or try a different option.</p>");
                }
            } else {
                uiUtil.systemAlert((!params.PWAInstalled && /iOS/.test(params.appType)
                ? '<p>In Safari on iOS, consider adding this app to your homescreen (Share --&gt Add to Home) isntead.</p>' : '') +
                 '<p>There was an error setting the requested screen state:</p><blockquote><code>' + err.toString() + '</code></blockquote>');
                that.value = params.lockDisplayOrientation || '';
            }
            setDynamicIcons();
        });
    } else {
        params.lockDisplayOrientation = '';
        settingsStore.setItem('lockDisplayOrientation', '', Infinity);
        uiUtil.lockDisplayOrientation().then(function () {
            setDynamicIcons();
        }).catch(function () {
            console.log('Error locking screen orientation');
        });
    }
});
document.getElementById('debugLibzimASMDrop').addEventListener('change', function (event) {
    var that = this;
    var message = '<p>App will reload to apply the new setting.</p>';
    if (event.target.value) {
        message += '<p><i>Please be aware that leaving this override setting on can have anomalous effects, ' +
        'e.g. the app will no longer check whether the OS supports full-text searching and searches may fail silently.</i></p>';
    }
    uiUtil.systemAlert(message,
        'Developer option!', true).then(function (confirm) {
        if (confirm) {
            params.debugLibzimASM = event.target.value || false;
            // If user disabled use of libzim for search, also turn off libzim for reading
            if (params.debugLibzimASM === 'disable' && params.useLibzim) {
                document.getElementById('useLibzimReaderCheck').click();
            }
            settingsStore.setItem('debugLibzimASM', params.debugLibzimASM, Infinity);
            window.location.reload();
        } else {
            that.value = params.debugLibzimASM || '';
        }
    });
});
document.getElementById('openExternalLinksInNewTabsCheck').addEventListener('change', function () {
    params.openExternalLinksInNewTabs = this.checked;
    settingsStore.setItem('openExternalLinksInNewTabs', params.openExternalLinksInNewTabs, Infinity);
    params.themeChanged = true;
});
// In-app BitTorrent download settings (only shown where the capability exists, i.e. Electron/NWJS)
var keepTorrentSeedingCheck = document.getElementById('keepTorrentSeedingCheck');
if (torrentClient.isAvailable()) {
    document.getElementById('torrentSettingsDiv').style.display = 'block';
    if (!params.allowInternetAccess) { params.keepTorrentSeeding = false; }
    keepTorrentSeedingCheck.checked = params.keepTorrentSeeding;
    // Communicate the stored setting to the torrent backend
    torrentClient.setSeeding(params.keepTorrentSeeding);
    keepTorrentSeedingCheck.addEventListener('change', function () {
        if (params.allowInternetAccess) {
            params.keepTorrentSeeding = this.checked;
            settingsStore.setItem('keepTorrentSeeding', params.keepTorrentSeeding, Infinity);
            // Turning this off also stops any torrent that is currently seeding
            torrentClient.setSeeding(params.keepTorrentSeeding);
            // ... and clears the now-stale "Seeding ..." status line the stopped torrent left behind
            if (!params.keepTorrentSeeding) kiwixServe.clearSeedingStatus();
        } else {
            uiUtil.systemAlert('You must allow Internet access to use the torrent seeding feature!');
            this.checked = false;
            params.keepTorrentSeeding = false;
            // settingsStore.setItem('keepTorrentSeeding', params.keepTorrentSeeding, Infinity);
            // Because the user has not allowed Internet access, they may not wish to disable torrent seeding for future sessions, so we don't save the setting.
            // This allows the user to quickly enable Internet access with the seeding re-enabled according to the Settings Store value, without having to re-enable it manually.
        }
    });
}
document.getElementById('tabOpenerCheck').addEventListener('click', function () {
    params.windowOpener = this.checked ? 'tab' : false;
    if (!params.windowOpener && !params.noWarning) {
        uiUtil.systemAlert('Please note that due to the Content Secuirty Policy, external links and PDFs always open in a new tab or window, regardless of this setting.');
    }
    if (params.windowOpener && /UWP\|PWA/.test(params.appType) && params.contentInjectionMode === 'jquery') {
        if (!params.noWarning) {
            uiUtil.systemAlert('<p>In this UWP app, opening a new browsable window only works in Service Worker mode.</p>' +
            '<p>Your system appears to support SW mode, so please try switching to it in Expert Settings below.</p>' +
            '<p>If your system does not support SW mode, then use the more basic "Download or open current article" feature below.</p>');
        }
        params.windowOpener = false;
    } else if (params.windowOpener && /iOS|UWP$/.test(params.appType)) {
        if (!params.noWarning) {
            uiUtil.systemAlert('<p>This option is not currently supported ' + (/iOS/.test(params.appType)
            ? 'on iOS devices because programmatic opening of windows is forbidden. However, the native long-press feature may work.</p>'
            : 'in UWP apps that cannot use Service Worker mode.</p><p>Please try the more basic "Download or open current article" feature below instead.</p>'));
        }
        params.windowOpener = false;
    }
    settingsStore.setItem('windowOpener', params.windowOpener, Infinity);
    if (params.windowOpener && params.allowHTMLExtraction) {
        if (!params.noWarning) uiUtil.systemAlert('Enabling this option disables the more basic "Download or open current article" option below.');
        document.getElementById('allowHTMLExtractionCheck').click();
    }
    setWindowOpenerUI();
    params.themeChanged = true;
});
document.getElementById('winOpenerCheck').addEventListener('click', function () {
    var tabCheck = document.getElementById('tabOpenerCheck');
    params.windowOpener = this.checked ? 'window' : tabCheck.checked ? 'tab' : false;
    settingsStore.setItem('windowOpener', params.windowOpener, Infinity);
    setWindowOpenerUI();
});
document.getElementById('dblRightClickCheck').addEventListener('click', function () {
    var tabCheck = document.getElementById('tabOpenerCheck');
    params.rightClickType = this.checked ? 'double' : tabCheck.checked ? 'single' : false;
    settingsStore.setItem('rightClickType', params.rightClickType, Infinity);
    setWindowOpenerUI();
});
function setWindowOpenerUI () {
    var woHelp = document.getElementById('winOpenerHelp');
    var newWin = document.getElementById('openInNewWindow');
    var tabCheck = document.getElementById('tabOpenerCheck');
    var winCheck = document.getElementById('winOpenerCheck');
    var rtClickType = document.getElementById('dblRightClickCheck');
    if (params.rightClickType === 'double') rtClickType.checked = true;
    if (params.windowOpener === 'window') {
        newWin.style.display = 'block';
        woHelp.style.display = 'block';
        tabCheck.checked = true;
        winCheck.checked = true;
        woHelp.innerHTML = 'If blocked, allow popups permanently for this app and try again. May not work in mobile contexts.';
        if (params.rightClickType === 'double') woHelp.innerHTML += '<br />Single right-click will open context menu, double right-click will open new window.';
    } else if (params.windowOpener === 'tab') {
        tabCheck.checked = true;
        winCheck.checked = false;
        newWin.style.display = 'block';
        woHelp.style.display = 'block';
        woHelp.innerHTML = '';
        woHelp.innerHTML = 'In some cases a window may open regardless of this setting. May not work in mobile contexts.';
        if (params.rightClickType === 'double') woHelp.innerHTML += '<br />Single right-click will open context menu, double right-click will open new tab.';
    } else { // The options are turned off
        tabCheck.checked = false;
        winCheck.checked = false;
        rtClickType.checked = false;
        woHelp.style.display = 'none';
        newWin.style.display = 'none';
    }
}
document.getElementById('showPopoverPreviewsCheck').addEventListener('change', function (e) {
    params.showPopoverPreviews = e.target.checked;
    settingsStore.setItem('showPopoverPreviews', params.showPopoverPreviews, Infinity);
    params.themeChanged = true;
});
document.getElementById('recordArticleHistoryCheck').addEventListener('change', function (e) {
    params.recordArticleHistory = e.target.checked;
    settingsStore.setItem('recordArticleHistory', params.recordArticleHistory, Infinity);
    // For privacy, turning history off also deletes the list that has been kept so far
    if (!params.recordArticleHistory) clearArticleHistory();
});
document.getElementById('btnClearArticleHistory').addEventListener('click', function () {
    clearArticleHistory();
});
// The user may turn history off or clear it in another tab or instance of the app, so we keep the setting and any list of recently
// visited articles in step with it. The links are removed even when the list is hidden, as otherwise Enter in the search field
// would still open the first one
window.addEventListener('storage', function (e) {
    if (e.key !== null && e.key !== params.keyPrefix + 'recordArticleHistory' && e.key !== params.keyPrefix + 'articleHistory') return;
    isArticleHistoryOn();
    if (!params.recordArticleHistory || !articleHistory.getEntries().length) {
        // The history has been cleared or turned off there, so the article displayed here can be recorded again
        lastLoadedArticleLocation = '';
        removeArticleHistoryLinks();
    } else if (document.getElementById('articleListWithHeader').style.display !== 'none' && document.querySelector('#articleList [data-history-path]')) {
        showArticleHistory();
    }
});
document.getElementById('allowHTMLExtractionCheck').addEventListener('click', function (e) {
    params.allowHTMLExtraction = e.target.checked;
    var alertMessage = '';
    if (params.allowHTMLExtraction) {
        if (params.windowOpener) alertMessage = '<p>Enabling this option disables the more advanced tab/window opening option above.</p>';
        if (/iOS/.test(params.appType)) {
            alertMessage = '<p><b>This option will only work if you turn off popup blocking in your iOS browser settings.</b><p>';
        }
        if (params.contentInjectionMode === 'serviceworker') {
            alertMessage = '<p>Please be aware that the "Download or open current article" functionality can interfere badly with non-Wikimedia ZIMs (particularly ZIMs that have active content). ' +
            'If you cannot access the articles in such a ZIM, please turn this setting off.</p>' + alertMessage;
        } else if (/PWA/.test(params.appType)) {
            alertMessage += '<p>Be aware that this option may interfere with active content if you switch to Service Worker mode.</p>';
        }
        uiUtil.systemAlert(alertMessage);
        params.windowOpener = false;
        settingsStore.setItem('windowOpener', params.windowOpener, Infinity);
        setWindowOpenerUI();
    }
    settingsStore.setItem('allowHTMLExtraction', params.allowHTMLExtraction, Infinity);
    params.themeChanged = true;
});
document.getElementById('alphaCharTxt').addEventListener('change', function () {
    params.alphaChar = this.value.length === 1 ? this.value : params.alphaChar;
    this.value = params.alphaChar;
    settingsStore.setItem('alphaChar', params.alphaChar, Infinity);
});
document.getElementById('omegaCharTxt').addEventListener('change', function () {
    params.omegaChar = this.value.length === 1 ? this.value : params.omegaChar;
    this.value = params.omegaChar;
    settingsStore.setItem('omegaChar', params.omegaChar, Infinity);
});
var titleSearchRangeVal = document.getElementById('titleSearchRangeVal');
document.getElementById('titleSearchRange').addEventListener('change', function (e) {
    settingsStore.setItem('maxSearchResultsSize', e.target.value, Infinity);
    params.maxSearchResultsSize = ~~e.target.value;
    titleSearchRangeVal.innerHTML = e.target.value;
});
document.getElementById('titleSearchRange').addEventListener('input', function (e) {
    titleSearchRangeVal.innerHTML = e.target.value;
});
document.getElementById('hideToolbarsCheck').addEventListener('click', function () {
    // This code implements a tri-state checkbox
    // DEV: You cannot use jQuery to add the click event listener above: it doesn't work properly!
    if (this.readOnly) this.checked = this.readOnly = false;
    else if (!this.checked) this.readOnly = this.indeterminate = true;
    // How to reverse the order of the checkbox
    // if (this.readOnly) { this.checked = true; this.readOnly = false; }
    // else if (this.checked) this.readOnly = this.indeterminate = true;
    params.hideToolbars = this.indeterminate ? 'top' : this.checked;
    document.getElementById('hideToolbarsState').innerHTML = params.hideToolbars === 'top' ? 'top only' : params.hideToolbars ? 'both' : 'never';
    settingsStore.setItem('hideToolbars', params.hideToolbars, Infinity);
    checkToolbar();
});
document.getElementById('interceptBeforeUnloadCheck').addEventListener('change', function () {
    params.interceptBeforeUnload = this.checked;
    settingsStore.setItem('interceptBeforeUnload', params.interceptBeforeUnload, Infinity);
});
Array.prototype.slice.call(document.querySelectorAll('.aboutLink')).forEach(function (link) {
    link.addEventListener('click', function () {
        setAbout();
    });
});

// Function to set the About page view
function setAbout () {
    // Highlight the selected section in the navbar
    setTab('btnAbout');
    // Hide footer toolbar
    document.getElementById('footer').style.display = 'none';
    // Show the selected content in the page
    document.getElementById('about').style.display = '';
    document.getElementById('articleContent').style.display = 'none';
    document.querySelectorAll('.alert').forEach(function (el) {
        el.style.display = 'none';
    });
    // Re-enable top-level scrolling
    scrollbox.style.height = window.innerHeight - document.getElementById('top').getBoundingClientRect().height + 'px';
    document.getElementById('search-article').style.overflowY = 'auto';
}

var iframe = document.getElementById('articleContent');

function checkToolbar () {
    if (document.getElementById('row2').style.display === 'none') {
        // Check state of toolbar (this returns it to its original state if it was changed by find-in-article)
        params.hideToolbars = settingsStore.getItem('hideToolbars');
        params.hideToolbars = params.hideToolbars === null ? true : params.hideToolbars === 'true' ? true : params.hideToolbars === 'false' ? false : params.hideToolbars;
    }

    // Get the contentWindow of the iframe to operate on
    var thisArticleWindow = articleWindow;
    if (articleWindow.document && articleWindow.document.getElementById('replay_iframe')) {
        thisArticleWindow = articleContainer.contentWindow.document.getElementById('replay_iframe').contentWindow;
    }

    // Remove and add the scroll event listener to the new article window
    // Note that IE11 doesn't support wheel or touch events on the iframe, but it does support keydown and scroll
    thisArticleWindow.removeEventListener('scroll', uiUtil.scroller);
    thisArticleWindow.removeEventListener('touchstart', uiUtil.scroller);
    thisArticleWindow.removeEventListener('touchend', uiUtil.scroller);
    thisArticleWindow.removeEventListener('wheel', uiUtil.scroller);
    thisArticleWindow.removeEventListener('keydown', uiUtil.scroller);
    if (params.hideToolbars) {
        thisArticleWindow.addEventListener('scroll', uiUtil.scroller);
        thisArticleWindow.addEventListener('touchstart', uiUtil.scroller);
        thisArticleWindow.addEventListener('touchend', uiUtil.scroller);
        thisArticleWindow.addEventListener('wheel', uiUtil.scroller);
        thisArticleWindow.addEventListener('keydown', uiUtil.scroller);
    }
}

// Set up hook into Windows ViewManagement uiSettings if needed
var uiSettings = null;
initializeUISettings();

function initializeUISettings () {
    var checkAuto = params.cssUITheme == 'auto' || params.cssTheme == 'auto';
    // Support for UWP
    if (checkAuto && typeof Windows !== 'undefined' && Windows.UI && Windows.UI.ViewManagement) {
        uiSettings = new Windows.UI.ViewManagement.UISettings();
        uiSettings.oncolorvalueschanged = function () {
            params.cssTheme = settingsStore.getItem('cssTheme');
            if (params.cssUITheme == 'auto') cssUIThemeGetOrSet('auto');
            if (params.cssTheme == 'auto') switchCSSThemeEverywhere();
        };
    }
    // Support for other contexts (Firefox, Chromium, Electron, NWJS)
    if (checkAuto && window.matchMedia('(prefers-color-scheme)').media !== 'not all') {
        uiSettings = window.matchMedia('(prefers-color-scheme:dark)');
        uiSettings.onchange = function () {
            params.cssTheme = settingsStore.getItem('cssTheme');
            if (params.cssUITheme == 'auto') cssUIThemeGetOrSet('auto');
            if (params.cssTheme == 'auto') switchCSSThemeEverywhere();
        };
    }
}
// Code below is needed on startup to show or hide the inverted and DarkReader theme checkboxes;
// similar code also runs in switchCSSTheme(), but that is not evoked on startup
if (params.cssTheme == 'auto') document.getElementById('darkInvert').style.display = cssUIThemeGetOrSet('auto', true) == 'light' ? 'none' : 'block';
if (params.cssTheme == 'auto') document.getElementById('darkLegacy').style.display = cssUIThemeGetOrSet('auto', true) == 'light' ? 'none' : 'block';
if (params.cssTheme == 'auto') document.getElementById('darkDarkReader').style.display = params.contentInjectionMode === 'serviceworker' ? cssUIThemeGetOrSet('auto', true) == 'light' ? 'none' : 'block' : 'none';
document.getElementById('cssUIDarkThemeCheck').addEventListener('click', function () {
    params.cssThemeOriginal = params.cssTheme;
    // This code implements a tri-state checkbox
    if (this.readOnly) this.checked = this.readOnly = false;
    else if (!this.checked) this.readOnly = this.indeterminate = true;
    // Code below shows how to invert the order
    // if (this.readOnly) {
    //     this.checked = true; this.readOnly = false;
    // } else if (this.checked) this.readOnly = this.indeterminate = true;
    params.cssUITheme = this.indeterminate ? 'auto' : this.checked ? 'dark' : 'light';
    if (!uiSettings) initializeUISettings();
    settingsStore.setItem('cssUITheme', params.cssUITheme, Infinity);
    document.getElementById('cssUIDarkThemeState').innerHTML = params.cssUITheme;
    cssUIThemeGetOrSet(params.cssUITheme);
    // Make subsequent check valid if params.cssTheme is "invert" rather than "dark"
    if (params.cssUITheme != params.cssTheme) document.getElementById('cssWikiDarkThemeCheck').click();
    // If the darkReader theme has been turned off or on (and this is a change), then we need to reload the page
    if (params.cssTheme !== params.cssThemeOriginal && (params.cssTheme === 'darkReader' || params.cssThemeOriginal === 'darkReader')) {
        params.themeChanged = true;
        params.lastPageVisit = '';
    }
    params.cssThemeOriginal = null;
});
document.getElementById('cssWikiDarkThemeCheck').addEventListener('click', function () {
    if (this.readOnly) this.checked = this.readOnly = false;
    else if (!this.checked) this.readOnly = this.indeterminate = true;
    // Invert order:
    // if (this.readOnly) {
    //     this.checked = true; this.readOnly = false;
    // } else if (this.checked) this.readOnly = this.indeterminate = true;
    params.cssTheme = this.indeterminate ? 'auto' : this.checked ? 'dark' : 'light';
    if (!uiSettings) initializeUISettings();
    var determinedValue = params.cssTheme;
    if (params.cssTheme == 'auto') determinedValue = cssUIThemeGetOrSet('auto', true);
    if (determinedValue == 'light') document.getElementById('footer').classList.remove('darkfooter');
    // NB We do not untick the (now hidden) inversion checkbox on light, so that the user's choice of dark theme is still
    // there when dark is turned back on, e.g. with the theme button in the toolbar
    if (determinedValue == 'dark') document.getElementById('footer').classList.add('darkfooter');
    document.getElementById('darkInvert').style.display = determinedValue == 'light' ? 'none' : 'block';
    document.getElementById('darkLegacy').style.display = determinedValue == 'light' ? 'none' : 'block';
    document.getElementById('darkDarkReader').style.display = params.contentInjectionMode === 'serviceworker' ? determinedValue == 'light' ? 'none' : 'block' : 'none';
    params.cssTheme = document.getElementById('cssWikiDarkThemeInvertCheck').checked && determinedValue == 'dark' ? 'invert' : params.cssTheme;
    // DarkReader is the default dark theme for Zimit archives, but it can only run in ServiceWorker mode
    document.getElementById('cssWikiDarkThemeDarkReaderCheck').checked = determinedValue == 'dark' ? params.contentInjectionMode === 'serviceworker' &&
        appstate.selectedArchive && /zimit/.test(appstate.selectedArchive.zimType) : false;
    params.cssTheme = document.getElementById('cssWikiDarkThemeDarkReaderCheck').checked ? 'darkReader' : params.cssTheme;
    document.getElementById('cssWikiDarkThemeState').innerHTML = params.cssTheme;
    settingsStore.setItem('cssTheme', params.cssTheme, Infinity);
    switchCSSThemeEverywhere();
    params.cssThemeOriginal = null;
});
document.getElementById('cssWikiDarkThemeInvertCheck').addEventListener('change', function () {
    if (this.checked) {
        params.cssTheme = 'invert';
        document.getElementById('cssWikiDarkThemeDarkReaderCheck').checked = false;
        const customDarkThemeCheckbox = document.getElementById('cssWikiDarkThemeLegacyCheck');
        if (customDarkThemeCheckbox.checked) customDarkThemeCheckbox.click();
    } else {
        var darkThemeCheckbox = document.getElementById('cssWikiDarkThemeCheck');
        params.cssTheme = darkThemeCheckbox.indeterminate ? 'auto' : darkThemeCheckbox.checked ? 'dark' : 'light';
    }
    settingsStore.setItem('cssTheme', params.cssTheme, Infinity);
    document.getElementById('cssWikiDarkThemeState').innerHTML = params.cssTheme;
    switchCSSThemeEverywhere();
    params.cssThemeOriginal = null;
});
document.getElementById('cssWikiDarkThemeLegacyCheck').addEventListener('change', function () {
    if (this.checked) {
        params.cssTheme = 'dark';
        params.customDarkTheme = true;
        document.getElementById('cssWikiDarkThemeDarkReaderCheck').checked = false;
        document.getElementById('cssWikiDarkThemeInvertCheck').checked = false;
    } else {
        var darkThemeCheckbox = document.getElementById('cssWikiDarkThemeCheck');
        params.customDarkTheme = false;
        params.cssTheme = darkThemeCheckbox.indeterminate ? 'auto' : darkThemeCheckbox.checked ? 'dark' : 'light';
    }
    settingsStore.setItem('cssTheme', params.cssTheme, Infinity);
    settingsStore.setItem('customDarkTheme', params.customDarkTheme, Infinity);
    document.getElementById('cssWikiDarkThemeState').innerHTML = params.cssTheme;
    switchCSSThemeEverywhere();
    params.cssThemeOriginal = null;
});
document.getElementById('cssWikiDarkThemeDarkReaderCheck').addEventListener('change', function () {
    params.cssThemeOriginal = params.cssTheme;
    if (this.checked) {
        params.cssTheme = 'darkReader';
        document.getElementById('cssWikiDarkThemeInvertCheck').checked = false;
        const customDarkThemeCheckbox = document.getElementById('cssWikiDarkThemeLegacyCheck');
        if (customDarkThemeCheckbox.checked) customDarkThemeCheckbox.click();
    } else {
        var darkThemeCheckbox = document.getElementById('cssWikiDarkThemeCheck');
        params.cssTheme = darkThemeCheckbox.indeterminate ? 'auto' : darkThemeCheckbox.checked ? 'dark' : 'light';
    }
    settingsStore.setItem('cssTheme', params.cssTheme, Infinity);
    document.getElementById('cssWikiDarkThemeState').innerHTML = params.cssTheme;
    switchCSSThemeEverywhere();
    // If the darkReader theme has been turned off or on (and this is a change), then we need to reload the page
    if (params.cssTheme !== params.cssThemeOriginal && (params.cssTheme === 'darkReader' || params.cssThemeOriginal === 'darkReader')) {
        params.themeChanged = true;
        params.lastPageVisit = '';
    }
    params.cssThemeOriginal = null;
});
document.getElementById('triStateThemeRandomBtnCheck').addEventListener('click', function () {
    if (this.readOnly) this.checked = this.readOnly = false;
    else if (!this.checked) this.readOnly = this.indeterminate = true;
    params.displayThemeOrRandomButtons = this.indeterminate ? 'both' : this.checked ? 'random' : 'theme';
    settingsStore.setItem('displayThemeOrRandomButtons', params.displayThemeOrRandomButtons, Infinity);
    document.getElementById('triStateThemeRandomBtnState').innerHTML = params.displayThemeOrRandomButtons;
    toggleThemeOrRandomButtons();
});
function toggleThemeOrRandomButtons () {
    var btnToggleTheme = document.getElementById('btnToggleTheme');
    var btnRandom = document.getElementById('btnRandomArticle');
    btnToggleTheme.style.display = 'inline';
    btnRandom.style.display = 'inline';
    if (params.displayThemeOrRandomButtons === 'random') {
        btnToggleTheme.style.display = 'none';
    } else if (params.displayThemeOrRandomButtons === 'theme') {
        btnRandom.style.display = 'none';
    }
}
toggleThemeOrRandomButtons();

function cssUIThemeGetOrSet (value, getOnly) {
    if (value === 'auto') {
        value = 'light'; // Default that most people expect
        if (uiSettings) {
            // We need to check the system theme
            if (uiSettings.getColorValue) {
                // Value 0 below is the 'background' constant in array Windows.UI.ViewManagement.UIColorType
                var colour = uiSettings.getColorValue(0);
                value = (colour.b + colour.g + colour.r) <= 382 ? 'dark' : 'light';
            } else {
                // Generic support for modern browser contexts
                value = uiSettings.matches ? 'dark' : 'light';
            }
        }
    }
    if (getOnly) return value;
    var elements;
    if (value == 'dark') {
        document.getElementsByTagName('body')[0].classList.add('dark');
        archiveFilesLegacy.classList.add('dark');
        document.getElementById('footer').classList.add('darkfooter');
        archiveFilesLegacy.classList.remove('btn');
        document.getElementById('findInArticle').classList.add('dark');
        prefix.classList.add('dark');
        elements = document.querySelectorAll('.settings');
        for (var i = 0; i < elements.length; i++) {
            elements[i].style.border = '1px solid darkgray';
        }
        document.getElementById('kiwixIcon').src = /wikivoyage/i.test(params.storedFile) ? 'img/icons/wikivoyage-white-32.png' : /medicine|mdwiki/i.test(params.storedFile) ? 'img/icons/wikimed-lightblue-32.png' : 'img/icons/kiwix-32.png';
        if (/wikivoyage/i.test(params.storedFile)) document.getElementById('kiwixIconAbout').src = 'img/icons/wikivoyage-90-white.png';
    }
    if (value == 'light') {
        document.getElementsByTagName('body')[0].classList.remove('dark');
        document.getElementById('search-article').classList.remove('dark');
        document.getElementById('footer').classList.remove('darkfooter');
        archiveFilesLegacy.classList.remove('dark');
        archiveFilesLegacy.classList.add('btn');
        document.getElementById('findInArticle').classList.remove('dark');
        prefix.classList.remove('dark');
        elements = document.querySelectorAll('.settings');
        for (i = 0; i < elements.length; i++) {
            elements[i].style.border = '1px solid black';
        }
        document.getElementById('kiwixIcon').src = /wikivoyage/i.test(params.storedFile) ? 'img/icons/wikivoyage-black-32.png' : /medicine|mdwiki/i.test(params.storedFile) ? 'img/icons/wikimed-blue-32.png' : 'img/icons/kiwix-blue-32.png';
        if (/wikivoyage/i.test(params.packagedFile)) document.getElementById('kiwixIconAbout').src = 'img/icons/wikivoyage-90.png';
    }
    // Keep the window frame (and hence the Window Controls Overlay strip) in step with the navbar
    uiUtil.setThemeColorFromNavbar();
    refreshCacheStatus();
    setOPFSUI();
    return value;
}

/**
 * Switches the CSS theme for the article content
 *
 * For new Wikipedia ZIMs (October 2024+), this function uses the ZIM's native theme system.
 * For older ZIMs, it applies legacy custom dark stylesheets.
 *
 * DEVELOPER NOTE: To force the legacy custom dark theme on new Wikipedia ZIMs for testing:
 * - Open DevTools console and type: params.customDarkTheme = true
 * - Then navigate to a new article to see the custom theme applied
 *
 * @param {HTMLIFrameElement|Window} [container] The container to theme, defaulting to the current articleContainer
 */
function switchCSSTheme (container) {
    container = container || articleContainer;
    if (!container) return;
    // The article may be in our iframe or in a window or tab that the user opened, so we take the document of either. Only
    // the iframe can be hidden or shown, so any use of container.style below must be guarded [kiwix-js-pwa #797]
    var getContainerDocument = function () {
        return container.contentDocument || container.document;
    };
    // Choose the document, either the container's document or else the replay_iframe contentDocument
    var doc = getContainerDocument();
    var inWindow = !container.contentDocument;
    // In ServiceWorker mode, Zimit articles opened in a window are not themed here: they need DarkReader, which would have to be
    // injected again on every navigation in that window, and the app does not see those navigations. In Restricted mode, the app
    // writes the article into the window's own document, so a Zimit article there is themed like any other
    if (inWindow && params.contentInjectionMode === 'serviceworker' && appstate.selectedArchive && /zimit/.test(appstate.selectedArchive.zimType)) return;
    // A window never has a separate Zimit iframe to theme or to unhide: the article is the window's own document
    var zimitIframe = inWindow ? null : doc && appstate.isReplayWorkerAvailable ? doc.getElementById('replay_iframe')
        : appstate.selectedArchive && appstate.selectedArchive.zimType === 'zimit2' ? container : null;
    doc = zimitIframe ? zimitIframe.contentDocument : doc;
    if (!doc) return;
    var resizeEvent;
    // Detect if this article uses the new Wikipedia theme system (October 2024+)
    var usesProvidedWikimediaTheme = false;
    if (appstate.wikimediaZimLoaded) {
        var htmlElement = doc.documentElement;
        if (htmlElement) {
            // First check if we've already detected and marked this article
            if (htmlElement.hasAttribute('data-kiwix-has-skin-theme-clientpref')) {
                usesProvidedWikimediaTheme = htmlElement.getAttribute('data-kiwix-has-skin-theme-clientpref') === 'true';
            } else if (htmlElement.classList) {
                // Initial detection: check if the html element has one of the theme preference classes
                usesProvidedWikimediaTheme = htmlElement.classList.contains('skin-theme-clientpref-night') ||
                    htmlElement.classList.contains('skin-theme-clientpref-os');
                // Remember this detection for subsequent theme switches on the same article
                htmlElement.setAttribute('data-kiwix-has-skin-theme-clientpref', usesProvidedWikimediaTheme ? 'true' : 'false');
            }
        }
        console.log('[Theme Detection] Article uses Wikimedia\'s auto theme system:', usesProvidedWikimediaTheme);
    }

    var styleSheets = doc.getElementsByTagName('link');
    // Remove any dark theme, as we don't know whether user switched from light to dark or from inverted to dark, etc.
    for (var i = styleSheets.length - 1; i > -1; i--) {
        if (~styleSheets[i].href.search(/-\/s\/style-dark/)) {
            styleSheets[i].disabled = true;
            styleSheets[i].parentNode.removeChild(styleSheets[i]);
        }
    }
    var determinedWikiTheme = params.cssTheme == 'auto' ? cssUIThemeGetOrSet('auto', true) : params.cssTheme;
    var breakoutLink = doc.getElementById('breakoutLink');
    // Construct an absolute reference becuase Service Worker needs this
    var locationPrefix = window.location.pathname.replace(/\/[^/]*$/, '');

    // Handle new Wikipedia theme system if detected
    if (usesProvidedWikimediaTheme) {
        var html = doc.documentElement;
        // Remove all theme preference classes first
        html.classList.remove('skin-theme-clientpref-night', 'skin-theme-clientpref-os');
        // If custom dark theme override is enabled, or we are using the custom mobile style transform, set ZIM to light and fall through to old logic
        // DEV: Note that the provided Wikipedia dark theme does not work with ZIMs that have been transformed to mobile style, so we need to use the custom dark theme in that case
        if (params.customDarkTheme || params.cssSource === 'mobile') {
            console.log('[Theme] Custom dark theme override enabled - setting ZIM to light mode');
            // Classes already removed, so ZIM will be in light mode
            // Fall through to apply custom dark stylesheet
        } else {
            // Apply the appropriate class based on user preference
            if (params.cssTheme === 'auto') {
                // Let the ZIM handle theme via OS preference
                html.classList.add('skin-theme-clientpref-os');
                console.log('[Theme] Applied OS theme preference to new Wikipedia theme system');
            } else if (params.cssTheme === 'dark') {
                html.classList.add('skin-theme-clientpref-night');
                console.log('[Theme] Applied dark theme class to new Wikipedia theme system');
            } else if (params.cssTheme === 'darkReader' || params.cssTheme === 'invert') {
                // For darkReader and invert, set ZIM to light theme and let the old logic handle the rest
                console.log('[Theme] Set ZIM to light for darkReader/invert processing');
                // Don't return early - fall through to old injection logic
            } else {
                // For 'light', just leave the classes removed (default is light)
                console.log('[Theme] Applied light theme (removed classes) to new Wikimedia theme system');
            }
            // Only return early if we're NOT using darkReader or invert
            if (params.cssTheme !== 'darkReader' && params.cssTheme !== 'invert') {
                // Display the article since we've handled the theme
                if (document.getElementById('configuration').style.display === 'none') {
                    if (container.style) container.style.display = '';
                    if (zimitIframe) zimitIframe.style.display = '';
                    // Force repaint - using createEvent for IE11 compatibility
                    resizeEvent = document.createEvent('Event');
                    resizeEvent.initEvent('resize', true, true);
                    window.dispatchEvent(resizeEvent);
                }
                // Still need to handle tooltips and breakout link icon
                var isDark = determinedWikiTheme !== 'light';
                if (breakoutLink) {
                    breakoutLink.src = locationPrefix + (isDark ? '/img/icons/new_window_lb.svg' : '/img/icons/new_window.svg');
                }
                // Handle tooltip styles
                popovers.updateTooltipStyles(doc, isDark);
                // Update UI theme indicators
                // Hide invert/darkReader options when in auto mode or when theme is light
                document.getElementById('darkInvert').style.display = params.cssTheme === 'auto' || determinedWikiTheme === 'light' ? 'none' : 'block';
                document.getElementById('darkLegacy').style.display = params.cssTheme === 'auto' || determinedWikiTheme === 'light' ? 'none' : 'block';
                document.getElementById('darkDarkReader').style.display = params.contentInjectionMode === 'serviceworker' ? (params.cssTheme === 'auto' || determinedWikiTheme === 'light' ? 'none' : 'block') : 'none';
                return; // Skip the old theme injection logic
            }
        } // end else (not customDarkTheme)
    }

    if (determinedWikiTheme !== 'light' && params.cssTheme !== 'darkReader') {
        var link = doc.createElement('link');
        link.setAttribute('rel', 'stylesheet');
        link.setAttribute('type', 'text/css');
        link.setAttribute('href', locationPrefix + (determinedWikiTheme == 'dark' ? '/-/s/style-dark.css' : '/-/s/style-dark-invert.css'));
        link.onload = function () {
            if (document.getElementById('configuration').style.display === 'none') {
                if (container.style) container.style.display = '';
                if (zimitIframe) zimitIframe.style.display = '';
                // Force repaint - using createEvent for IE11 compatibility
                resizeEvent = document.createEvent('Event');
                resizeEvent.initEvent('resize', true, true);
                window.dispatchEvent(resizeEvent);
            }
        };
        doc.head.appendChild(link);
        if (doc.defaultView.DarkReader) {
            doc.defaultView.DarkReader.disable();
        }
        if (breakoutLink) breakoutLink.src = locationPrefix + '/img/icons/new_window_lb.svg';
    } else {
        if (params.contentInjectionMode === 'serviceworker' && params.cssTheme === 'darkReader') {
            var loadDarkReader = function () {
                var darkReader = doc.createElement('script');
                darkReader.onload = function () {
                    doc.defaultView.DarkReader.setFetchMethod(doc.defaultView.fetch);
                    doc.defaultView.DarkReader.enable();
                    if (zimitIframe && document.getElementById('configuration').style.display === 'none') {
                        container.style.display = '';
                        setTimeout(function () {
                            zimitIframe.style.display = '';
                            // Force repaint - using createEvent for IE11 compatibility
                            resizeEvent = document.createEvent('Event');
                            resizeEvent.initEvent('resize', true, true);
                            window.dispatchEvent(resizeEvent);
                        }, 350);
                    }
                };
                darkReader.type = 'text/javascript';
                darkReader.src = locationPrefix + '/js/lib/darkreader.min.js';
                doc.head.appendChild(darkReader);
            };
            // Use setInterval to keep attempting to load darkReader until doc.defaultView is available
            var interval = setInterval(function () {
                if (doc && doc.defaultView) {
                    if (!doc.defaultView.DarkReader) {
                        clearInterval(interval);
                        loadDarkReader();
                    } else if (!zimitIframe) {
                        // Outside Zimit, DarkReader is injected into the article's HTML in SW mode, so it is normally already
                        // present, and there is nothing to wait for (we would otherwise poll forever) [kiwix-js-pwa #797]
                        clearInterval(interval);
                    }
                    // DEV: With Zimit, a document that already has DarkReader may be one that Replay is about to replace, so we
                    // keep polling until we lose it and pick up its replacement; the timeout below ends the polling in any case
                } else {
                    // Oops, we no longer have a handle on the article document, so get it again
                    doc = getContainerDocument();
                    zimitIframe = inWindow ? null : doc && appstate.isReplayWorkerAvailable ? doc.getElementById('replay_iframe')
                        : appstate.selectedArchive.zimType === 'zimit2' ? container : null;
                    doc = zimitIframe ? zimitIframe.contentDocument : doc;
                }
            }, 100);
            // The polling only has to bridge a document that is replaced soon after loading: later replacements are picked
            // up when articleLoader calls this function again, so we always stop after 3 seconds [kiwix-js-pwa #797]
            setTimeout(function () {
                clearInterval(interval);
            }, 3000);
            // If the interval has not succeeded after 3 seconds, give up
            if (zimitIframe && document.getElementById('configuration').style.display === 'none') {
                setTimeout(function (zimitf, articleC) {
                    articleC.style.display = '';
                    zimitf.style.display = '';
                    clearInterval(interval);
                    // Force repaint - using createEvent for IE11 compatibility
                    resizeEvent = document.createEvent('Event');
                    resizeEvent.initEvent('resize', true, true);
                    window.dispatchEvent(resizeEvent);
                }, 3000, zimitIframe, container);
            }
        } else if (document.getElementById('configuration').style.display === 'none') {
            // We're dealing with a light style, so we just display it
            if (container.style) container.style.display = '';
            if (zimitIframe) zimitIframe.style.display = '';
            // Force repaint - using createEvent for IE11 compatibility
            resizeEvent = document.createEvent('Event');
            resizeEvent.initEvent('resize', true, true);
            window.dispatchEvent(resizeEvent);
        }
        if (breakoutLink) breakoutLink.src = locationPrefix + '/img/icons/new_window.svg';
    }
    // Update tooltip styles for the current theme
    popovers.updateTooltipStyles(doc, determinedWikiTheme !== 'light');
    // Hide invert/darkReader options when in auto mode or when theme is light
    document.getElementById('darkInvert').style.display = params.cssTheme === 'auto' || determinedWikiTheme === 'light' ? 'none' : 'block';
    document.getElementById('darkLegacy').style.display = params.cssTheme === 'auto' || determinedWikiTheme === 'light' ? 'none' : 'block';
    document.getElementById('darkDarkReader').style.display = params.contentInjectionMode === 'serviceworker' ? (params.cssTheme === 'auto' || determinedWikiTheme === 'light' ? 'none' : 'block') : 'none';
}

// The article windows and tabs that the app has opened, each with the name of the archive it was opened from, so that a
// change of theme can reach all of them [kiwix-js-pwa #797]
var openedArticleWindows = [];

/**
 * Gets the name of the currently loaded archive, which is what ties a tracked article window to its archive
 * @returns {String} The file name of the archive, or an empty string if no archive is loaded
 */
function getSelectedArchiveName () {
    return appstate.selectedArchive && appstate.selectedArchive.file ? appstate.selectedArchive.file.name : '';
}

/**
 * Remembers an article window or tab that the app has opened, so that later changes of theme are applied to it
 * @param {Window} win The window or tab that was opened
 */
function trackArticleWindow (win) {
    if (!win) return;
    var archiveName = getSelectedArchiveName();
    for (var i = 0; i < openedArticleWindows.length; i++) {
        if (openedArticleWindows[i].win === win) {
            // A window that is opened again by name may now show an article from a different archive
            openedArticleWindows[i].archiveName = archiveName;
            return;
        }
    }
    openedArticleWindows.push({ win: win, archiveName: archiveName });
}

/**
 * Applies the current theme to the article iframe, and to every article window or tab that the app has opened and that is
 * still open. This is for changes of theme: when an article loads, switchCSSTheme is called for its own container only.
 * DEV: A Window reference stays valid when the user navigates within that window, so the window keeps receiving changes
 */
function switchCSSThemeEverywhere () {
    switchCSSTheme(iframe);
    var archiveName = getSelectedArchiveName();
    openedArticleWindows = openedArticleWindows.filter(function (tracked) {
        var win = tracked.win;
        if (win.closed) return false;
        // switchCSSTheme works from the state of the currently loaded archive (its type, and whether it is a Wikimedia one), so
        // it would theme a window opened from another archive in the wrong way, or not at all. We leave such a window as it is,
        // but keep it in the list, because the user may load its archive again
        if (tracked.archiveName !== archiveName) return true;
        try {
            switchCSSTheme(win);
        } catch (err) {
            // The window may now show something whose document we cannot reach or theme (e.g. in the UWP app)
            console.warn('Unable to apply the theme to an article window', err);
        }
        return true;
    });
}

document.getElementById('resetDisplayOnResizeCheck').addEventListener('click', function () {
    params.resetDisplayOnResize = this.checked;
    settingsStore.setItem('resetDisplayOnResize', this.checked, Infinity);
    resizeIFrame(this.checked);
});
document.getElementById('rememberLastPageCheck').addEventListener('change', function () {
    params.rememberLastPage = this.checked;
    settingsStore.setItem('rememberLastPage', params.rememberLastPage, Infinity);
    if (!params.rememberLastPage) {
        settingsStore.setItem('lastPageVisit', '', Infinity);
        // DEV: replace this with cache.clear when you have repaired that method
        cache.setArticle(params.lastPageVisit.replace(/.+@kiwixKey@/, ''), params.lastPageVisit.replace(/@kiwixKey@.+/, ''), '', function () {});
        params.lastPageHTML = '';
    }
});
document.getElementById('cachedAssetsModeRadioTrue').addEventListener('change', function (e) {
    if (e.target.checked) {
        settingsStore.setItem('assetsCache', true, Infinity);
        // Store the preference, but it cannot take effect while Developer Mode is on: same rule as in init.js and
        // in the bypassAppCacheCheck handler. The radios are disabled in that state (see refreshCacheStatus), so
        // this is the backstop rather than the primary guard [kiwix-js-pwa #926]
        params.assetsCache = params.appCache;
        refreshCacheStatus();
    }
});
document.getElementById('cachedAssetsModeRadioFalse').addEventListener('change', function (e) {
    if (e.target.checked) {
        settingsStore.setItem('assetsCache', false, Infinity);
        params.assetsCache = false;
        // Delete all caches
        cache.clear('all', refreshCacheStatus);
    }
});
document.querySelectorAll('input[name=cssInjectionMode]').forEach(function (element) {
    element.addEventListener('click', function () {
        const originalCssSource = params.cssSource;
        params.cssSource = this.value;
        settingsStore.setItem('cssSource', params.cssSource, Infinity);
        const confirmFn = function () {
            if (params.cssSource === 'desktop' && !params.openAllSections) {
                // If the user has selected desktop style, we should ensure all sections are opened by default
                document.getElementById('openAllSectionsCheck').click();
            }
            // We have to reload the article to respect user's choice
            params.themeChanged = true;
            setTab();
        };
        if (!params.cssCache && params.cssSource !== 'auto') {
            uiUtil.systemAlert('Transforming the ZIM style requires the use of locally cached Wikimedia stylesheets, so we need to enable these.',
                'Warning!', true).then(function (rtn) {
                    if (rtn) {
                        document.getElementById('cssCacheModeCheck').click();
                    } else {
                        params.cssSource = originalCssSource;
                        Array.prototype.slice.call(document.querySelectorAll('input[name=cssInjectionMode]')).forEach(function (radio) {
                            radio.checked = false;
                            if (radio.value === params.cssSource) {
                                radio.checked = true;
                            }
                        });
                    }
                    confirmFn();
                });
        } else {
            confirmFn();
        }
    });
});
document.getElementById('removePageMaxWidthCheck').addEventListener('click', function () {
    // This code implements a tri-state checkbox
    if (this.readOnly) this.checked = this.readOnly = false;
    else if (!this.checked) this.readOnly = this.indeterminate = true;
    params.removePageMaxWidth = this.indeterminate ? 'auto' : this.checked;
    document.getElementById('pageMaxWidthState').textContent = (params.removePageMaxWidth == 'auto' ? 'auto' : params.removePageMaxWidth ? 'always' : 'never');
    settingsStore.setItem('removePageMaxWidth', params.removePageMaxWidth, Infinity);
    params.themeChanged = true;
});
document.getElementById('displayHiddenBlockElementsCheck').addEventListener('click', function () {
    if (this.readOnly) this.checked = this.readOnly = false;
    else if (!this.checked) this.readOnly = this.indeterminate = true;
    params.displayHiddenBlockElements = this.indeterminate ? 'auto' : this.checked;
    document.getElementById('displayHiddenElementsState').textContent = (params.displayHiddenBlockElements == 'auto' ? 'auto' : params.displayHiddenBlockElements ? 'always' : 'never');
    settingsStore.setItem('displayHiddenBlockElements', params.displayHiddenBlockElements, Infinity);
    if (params.contentInjectionMode === 'serviceworker') {
        var message = '';
        if (this.checked && !params.manipulateImages) {
            message += 'We need to turn on "Allow image manipulation" (below) in order to display hidden images. Please be aware that ' +
                'image manipulation can interfere badly with non-Wikimedia ZIMs that contain active content, so please turn it off if ' +
                'you experience problems.';
            document.getElementById('manipulateImagesCheck').click();
        }
        if (this.checked && /UWP/.test(params.appType) && params.windowOpener && params.cssSource !== 'desktop') {
            if (message) message += '\n\n';
            message += 'Please note that hidden elements will not be displayed in any NEW windows or tabs that you open in this UWP app. If you want to see hidden elements in new windows in *Wikimedia* ZIMs, please switch to Desktop style (above), where they are shown by default.';
        }
        if (!params.displayHiddenBlockElements && params.manipulateImages) {
            document.getElementById('manipulateImagesCheck').click();
        }
        if (!params.openAllSections && params.displayHiddenBlockElements === 'auto' && appstate.wikimediaZimLoaded) {
            message += (message ? '\n\n' : '') + 'Please note that hidden elements are no-longer displayed in auto mode if "Open all headings" is disabled. Either enable "Open all headings" or set "Display hidden block elements" to "always" if you want to see these anyway.';
        }
        if (message) uiUtil.systemAlert(message);
    }
    // We have to reload the article to respect user's choice
    params.themeChanged = true;
});

/**
 * Removes the WikiMedia max-page-width restrictions using DOM methods on the articleWindow
 */
function removePageMaxWidth () {
    if (!appstate.wikimediaZimLoaded || !params.removePageMaxWidth) return;
    // Note that the UWP app has no access to the content of opened windows, so we can't access the DOM of the articleWindow
    if (/UWP/.test(params.appType) && appstate.target !== 'iframe') return;
    let contentElement;
    let updatedCssText;
    const doc = articleWindow.document;
    if (!doc || !doc.head || !doc.body) return;
    const body = doc.body;
    // Remove max-width: 100ex; from the element's style attribute (in ZIMs from mobile html enpoint)
    if (body.style) body.style.maxWidth = '';
    const cssSource = params.cssSource === 'auto' ? appstate.zimThemeType : params.cssSource;
    let padding = (window.innerWidth > 1012 && params.removePageMaxWidth === 'auto') ? '1em' : cssSource === 'desktop' ? '1em' : '0';
    let paddingAdded = false;
    const maxWidth =
        // If removePageMaxWidth is set to 'always' we just use max comfortable width
        params.removePageMaxWidth === true ? window.innerWidth < 640 ? '97%' : '96%'
        // Otherwise we use more responsive settings
        : cssSource === 'desktop' ? '100%' : window.innerWidth > 1012 ? '95%'
        : window.innerWidth < 640 ? '97%' : '96%';
    let maxWidthSet;
    // Ajust max-width and padding from .mw-page-container
    const mwPageContainer = doc.querySelector('.mw-page-container');
    if (mwPageContainer) {
        if (!maxWidthSet) {
            mwPageContainer.style.setProperty('max-width', maxWidth, 'important');
            maxWidthSet = true;
            if (cssSource === 'desktop') {
                mwPageContainer.style.border = '1px solid lightgrey';
            }
        }
        padding = paddingAdded ? '0' : padding;
        mwPageContainer.style.setProperty('padding', padding);
        paddingAdded = true;
    }
    const contentIdList = ['content', 'bodyContent'];
    for (let i = 0; i < contentIdList.length; i++) {
        contentElement = doc.getElementById(contentIdList[i]);
        if (!contentElement) continue;
        if (!contentElement.style) continue;
        if (contentElement.className === 'mw-body') {
            contentElement.style.padding = paddingAdded ? '0' : padding;
            paddingAdded = true;
            if (cssSource === 'desktop' && !mwPageContainer) {
                contentElement.style.border = '1px solid lightgrey';
            }
        }
        updatedCssText = maxWidthSet ? '100%' : maxWidth;
        contentElement.style.maxWidth = updatedCssText;
        contentElement.style.cssText = contentElement.style.cssText.replace(/max-width:[^;]+/i, 'max-width: ' + updatedCssText + ' !important');
        if (cssSource == 'mobile') contentElement.style.border = '0';
        contentElement.style.margin = '0 auto';
        maxWidthSet = true;
    }
    // Remove class key "mw-page-container-inner" from any element with that class (for actionparse ZIMs)
    const actionParseRemoveClasses = ['mw-page-container-inner', ''];
    for (i = 0; i < actionParseRemoveClasses.length; i++) {
        const mwPageContainerClasses = doc.getElementsByClassName(actionParseRemoveClasses[i]);
        if (mwPageContainerClasses && mwPageContainerClasses.length) {
            for (let j = 0; j < mwPageContainerClasses.length; j++) {
                mwPageContainerClasses[j].classList.remove(actionParseRemoveClasses[i]);
            }
        }
    }
    // Ensure .mw-body is displayed with block instead of grid
    const mwBody = doc.querySelector('.mw-body');
    if (mwBody) {
        mwBody.style.display = 'block';
    }
    // Remove padding from body if it is an article list home page
    if (doc.body && doc.body.classList.contains('article-list-home')) {
        doc.body.style.padding = '0';
    }
}

document.getElementById('openAllSectionsCheck').addEventListener('click', function (e) {
    params.openAllSections = this.checked;
    settingsStore.setItem('openAllSections', params.openAllSections, Infinity);
    if (appstate.selectedArchive) {
        if (!params.openAllSections && params.displayHiddenBlockElements === 'auto' && appstate.wikimediaZimLoaded) {
            var message = 'Please note that hidden elements are no-longer displayed in auto mode if "Open all headings" is disabled. Either enable "Open all headings" or set "Display hidden block elements" to "always" if you want to see these anyway.';
            uiUtil.systemAlert(message);
        }
        params.themeChanged = true;
    }
});
document.getElementById('linkToWikimediaImageFileCheck').addEventListener('click', function () {
    params.linkToWikimediaImageFile = this.checked;
    settingsStore.setItem('linkToWikimediaImageFile', this.checked, Infinity);
    params.themeChanged = true;
});
document.getElementById('useOSMCheck').addEventListener('click', function () {
    params.mapsURI = this.checked ? 'https://www.openstreetmap.org/' : 'bingmaps:';
    settingsStore.setItem('mapsURI', params.mapsURI, Infinity);
    params.themeChanged = true;
});
document.querySelectorAll('input[name=useMathJax]').forEach(function (element) {
    element.addEventListener('click', function () {
        params.useMathJax = /true/i.test(this.value);
        settingsStore.setItem('useMathJax', params.useMathJax, Infinity);
        params.themeChanged = true;
    });
});

var library = document.getElementById('libraryArea');
var unhideArchiveLibraryAnchors = document.getElementsByClassName('unhideLibrary');
for (var i = 0; i < unhideArchiveLibraryAnchors.length; i++) {
    unhideArchiveLibraryAnchors[i].addEventListener('click', function () {
        if (!params.showFileSelectors) document.getElementById('displayFileSelectorsCheck').click();
        library.style.borderColor = 'red';
        library.style.borderStyle = 'solid';
    });
}
document.getElementById('downloadTrigger').addEventListener('mousedown', function () {
    library.style.borderColor = '';
    library.style.borderStyle = '';
});

document.getElementById('displayFileSelectorsCheck').addEventListener('change', function () {
    params.showFileSelectors = this.checked;
    document.getElementById('rescanStorage').style.display = 'block';
    document.getElementById('openLocalFiles').style.display = 'none';
    document.getElementById('hideFileSelectors').style.display = params.showFileSelectors ? 'block' : 'none';
    document.getElementById('downloadLinksText').style.display = params.showFileSelectors ? 'none' : 'inline';
    document.getElementById('usage').style.display = params.showFileSelectors ? 'none' : 'inline';
    if (params.packagedFile && params.storedFile && params.storedFile != params.packagedFile) {
        currentArchiveLink.innerHTML = params.storedFile.replace(/\.zim(\w\w)?$/i, '');
        currentArchiveLink.dataset.archive = params.storedFile;
        openCurrentArchive.style.display = (params.pickedFile || params.pickedFolder) ? 'none' : '';
        currentArchive.style.display = params.showFileSelectors ? 'none' : 'block';
        document.getElementById('downloadLinksText').style.display = params.showFileSelectors ? 'none' : 'block';
    }
    settingsStore.setItem('showFileSelectors', params.showFileSelectors, Infinity);
    if (params.showFileSelectors) document.getElementById('configuration').scrollIntoView();
});

document.addEventListener('DOMContentLoaded', function () {
    // Set initial behaviour (see also init.js)
    cssUIThemeGetOrSet(params.cssUITheme);
    // DEV this hides file selectors if it is a packaged file -- add your own packaged file test to regex below
    if (params.packagedFile && !/wikipedia.en.100|ray.charles/i.test(params.fileVersion)) {
        document.getElementById('packagedAppFileSelectors').style.display = 'block';
        document.getElementById('hideFileSelectors').style.display = 'none';
        // document.getElementById('downloadLinksText').style.display = "none";
        if (params.showFileSelectors) {
            document.getElementById('hideFileSelectors').style.display = 'block';
            document.getElementById('downloadLinksText').style.display = 'inline';
        }
    }
    // Populate version info
    var versionSpans = document.getElementsByClassName('version');
    for (var i = 0; i < versionSpans.length; i++) {
        versionSpans[i].innerHTML = i ? params.appVersion : params.appVersion.replace(/\s+.*$/, '');
    }
    if (params.fileVersion && /UWP|Electron/.test(params.appType)) {
        var packagedInfoParas = document.getElementsByClassName('packagedInfo');
        var fileVersionDivs = document.getElementsByClassName('fileVersion');
        for (i = 0; i < fileVersionDivs.length; i++) {
            packagedInfoParas[i].style.display = 'block';
            fileVersionDivs[i].innerHTML = i ? params.fileVersion.replace(/\s+.+$/, '') : params.fileVersion;
        }
    }
    var appType = document.getElementById('appType');
    appType.innerHTML = /^(?=.*PWA).*UWP/.test(params.appType) &&
        /^https:/i.test(location.protocol) ? 'UWP (PWA) '
        : /UWP/.test(params.appType) ? 'UWP '
        : params.isNWJS ? 'NWJS '
        : /Electron/.test(params.appType) ? 'Electron '
        : /PWA/.test(params.appType) ? 'PWA ' : '';
    // Hide notice to download an archive if we are in a packaged ZIM app
    var noPackagedZIM = document.getElementById('noPackagedZIM');
    if (params.packagedFile && /medicine|wikivoyage|mdwiki/i.test(params.packagedFile)) {
        noPackagedZIM.style.display = 'none';
    }
     // Code below triggers display of modal info box if app is run for the first time, or it has been upgraded to new version
    if (settingsStore.getItem('appVersion') !== params.appVersion) {
        //  Update the installed version
        if (settingsStore.getItem('PWAInstalled')) {
            params.PWAInstalled = params.appVersion;
            settingsStore.setItem('PWAInstalled', params.PWAInstalled);
        }
        // One-time cleanup of idxDB files to delete deprecated databases if possible
        cache.idxDB('deleteNonCurrent', function (result) {
            if (result === false) console.log('Unable to delete old idxDB databases (this is normal in non-Chromium browsers');
            else console.log('Deleted ' + result + ' deprecated database(s).');
        });
        // We remove splashScreenDismissed from the settingsStore to ensure that the modal is displayed after an autorefresh if user didn't consciously dismiss it
        settingsStore.removeItem('splashScreenDismissed');
        // On some platforms, bootstrap's jQuery functions have not been injected yet, so we have to run in a timeout
        setTimeout(function () {
            uiUtil.systemAlert(' ', '', false, null, null, null, 'myModal').then(function () {
                settingsStore.setItem('splashScreenDismissed', true, Infinity);
                // We need to delay any attempt to launch the UWP Service Worker till after the bootstrap modal is displayed
                // or else app is left in an anomalous situation whereby it's not possible to exit the modal in some cases
                if (appstate.launchUWPServiceWorker) {
                    launchUWPServiceWorker();
                    return;
                }
                if (params.isUWPStoreApp) return; // It's a UWP app installed from the Store, so it will self update
                if (!params.allowInternetAccess) {
                    var updateServer = params.updateServer.url.replace(/^([^:]+:\/\/[^/]+).*/, '$1');
                    uiUtil.systemAlert('<p>Do you want this app to check for updates on startup?<br />(this will allow access to <i>' + updateServer + '</i>)</p>' +
                        '<p><i>If you change your mind, use the <b>"Allow Internet Access"</b> option in Configuration to turn on or off.</i></p>'
                        , 'Updates check disabled!', true)
                    .then(function (response) {
                        if (response) document.getElementById('allowInternetAccessCheck').click();
                    });
                }
            });
            settingsStore.setItem('appVersion', params.appVersion, Infinity);
        }, 1000);
    } else if (appstate.launchUWPServiceWorker) {
        launchUWPServiceWorker();
    } else {
        if (!settingsStore.getItem('splashScreenDismissed')) {
            // It looks like the user never dismissed the splash screen, so we need to display it
            setTimeout(function () {
                uiUtil.systemAlert(' ', '', false, null, null, null, 'myModal').then(function () {
                    settingsStore.setItem('splashScreenDismissed', true, Infinity);
                });
            }, 1200);
        }
    }
});

/**
 * Displays or refreshes the API status shown to the user
 */
function refreshAPIStatus () {
    var messageChannelStatus = document.getElementById('messageChannelStatus');
    var serviceWorkerStatus = document.getElementById('serviceWorkerStatus');
    var apiStatusPanel = document.getElementById('apiStatusDiv');
    apiStatusPanel.classList.remove('border-success', 'border-warning', 'border-danger');
    var apiPanelClass = 'border-success';
    if (isMessageChannelAvailable()) {
        messageChannelStatus.textContent = 'MessageChannel API available';
        messageChannelStatus.classList.remove('apiAvailable');
        messageChannelStatus.classList.remove('apiUnavailable');
        messageChannelStatus.classList.add('apiAvailable');
    } else {
        apiPanelClass = 'border-warning';
        messageChannelStatus.textContent = 'MessageChannel API unavailable';
        messageChannelStatus.classList.remove('apiAvailable');
        messageChannelStatus.classList.remove('apiUnavailable');
        messageChannelStatus.classList.add('apiUnavailable');
    }
    if (isServiceWorkerAvailable()) {
        if (isServiceWorkerReady()) {
            serviceWorkerStatus.textContent = 'ServiceWorker API available, and registered';
            serviceWorkerStatus.classList.remove('apiAvailable');
            serviceWorkerStatus.classList.remove('apiUnavailable');
            serviceWorkerStatus.classList.add('apiAvailable');
        } else {
            apiPanelClass = 'border-warning';
            serviceWorkerStatus.textContent = 'ServiceWorker API available, but not registered';
            serviceWorkerStatus.classList.remove('apiAvailable');
            serviceWorkerStatus.classList.remove('apiUnavailable');
            serviceWorkerStatus.classList.add('apiUnavailable');
        }
    } else {
        apiPanelClass = 'border-warning';
        serviceWorkerStatus.textContent = 'ServiceWorker API unavailable';
        serviceWorkerStatus.classList.remove('apiAvailable');
        serviceWorkerStatus.classList.remove('apiUnavailable');
        serviceWorkerStatus.classList.add('apiUnavailable');
    }

    // Update Settings Store section of API panel with API name
    var settingsStoreStatusDiv = document.getElementById('settingsStoreStatus');
    var apiName = params.storeType === 'cookie' ? 'Cookie' : params.storeType === 'local_storage' ? 'Local Storage' : 'None';
    settingsStoreStatusDiv.innerHTML = 'Settings Storage API in use: ' + apiName;
    settingsStoreStatusDiv.classList.remove('apiAvailable', 'apiUnavailable');
    settingsStoreStatusDiv.classList.add(params.storeType === 'none' ? 'apiUnavailable' : 'apiAvailable');
    apiPanelClass = params.storeType === 'none' ? 'border-warning' : apiPanelClass;

    // Update Decompressor API section of panel
    var decompAPIStatusDiv = document.getElementById('decompressorAPIStatus');
    apiName = params.useLibzim ? 'LIBZIM' : params.decompressorAPI.assemblerMachineType;
    if (apiName && params.decompressorAPI.decompressorLastUsed) {
        apiName += ' [&nbsp;' + (params.useLibzim ? (params.debugLibzimASM || 'default') : params.decompressorAPI.decompressorLastUsed) + '&nbsp;]';
    }
    apiPanelClass = params.decompressorAPI.errorStatus ? 'border-danger' : apiName ? apiPanelClass : 'border-warning';
    decompAPIStatusDiv.className = apiName ? params.decompressorAPI.errorStatus ? 'apiBroken' : 'apiAvailable' : 'apiUnavailable';
    apiName = params.decompressorAPI.errorStatus || apiName || 'Not initialized';
    decompAPIStatusDiv.innerHTML = 'Decompressor API: ' + apiName;

    // Update Search Provider
    uiUtil.reportSearchProviderToAPIStatusPanel(params.searchProvider);

    // Update PWA origin
    var pwaOriginStatusDiv = document.getElementById('pwaOriginStatus');
    pwaOriginStatusDiv.className = 'apiAvailable';
    pwaOriginStatusDiv.innerHTML = 'PWA Origin: ' + window.location.origin;

    // Add a warning colour to the API Status Panel if any of the above tests failed
    apiStatusPanel.classList.add(apiPanelClass);

    // Set colour of contentInjectionMode div
    var contentInjectionDiv = document.getElementById('contentInjectionModeDiv');
    contentInjectionDiv.classList.remove('border-warning');
    contentInjectionDiv.classList.remove('border-danger');
    if (params.contentInjectionMode === 'serviceworker') contentInjectionDiv.classList.add('border-warning');
    else contentInjectionDiv.classList.add('border-danger');

    refreshCacheStatus();
}

/**
 * Refreshes the UI (Configuration) with the cache attributes obtained from getCacheAttributes()
 */
function refreshCacheStatus () {
    // Update radio buttons and checkbox
    document.getElementById('cachedAssetsModeRadio' + (params.assetsCache ? 'True' : 'False')).checked = true;
    // Developer Mode forces the assets cache off, so show these radios as unavailable rather than letting the user
    // pick a value the app will immediately override. DEV: the native inputs are visually hidden by app.css (the
    // visible control is the .radiobtn span), so the disabled attribute alone produces no visible change: the
    // setting-disabled class on the label is what draws it [kiwix-js-pwa #926]
    ['cachedAssetsModeRadioTrue', 'cachedAssetsModeRadioFalse'].forEach(function (id) {
        var radio = document.getElementById(id);
        var label = radio.parentElement;
        radio.disabled = !params.appCache;
        // Stash the explanatory title the label carries in index.html, so it can be restored verbatim
        if (label.getAttribute('data-title-enabled') === null) label.setAttribute('data-title-enabled', label.title);
        label.title = params.appCache ? label.getAttribute('data-title-enabled')
            : 'Unavailable while Developer Mode is on (see Troubleshooting), because that mode runs the app with no caches at all.';
        if (params.appCache) label.classList.remove('setting-disabled');
        else label.classList.add('setting-disabled');
    });
    // Get cache attributes, then update the UI with the obtained data
    cache.count(function (c) {
        document.getElementById('cacheUsed').innerHTML = c.description;
        document.getElementById('assetsCount').innerHTML = c.count;
        var cacheSettings = document.getElementById('performanceSettingsDiv');
        var cacheStatusPanel = document.getElementById('cacheStatusPanel');
        [cacheSettings, cacheStatusPanel].forEach(function (card) {
            // IE11 cannot remove more than one class from a list at a time
            card.classList.remove('border-warning');
            card.classList.remove('border-danger');
            if (params.assetsCache) card.classList.add('border-warning');
            else card.classList.add('border-danger');
        });
    });
    if (params.appCache) {
        scrollbox.style.removeProperty('background');
        prefix.style.removeProperty('background');
    } else {
        scrollbox.style.background = /^dark/.test(document.body.className) ? '#300000' : 'mistyrose';
        prefix.style.setProperty('background', /^dark/.test(document.body.className) ? '#200000' : 'lavenderblush', 'important');
    }
    var expertSettings = document.getElementById('expertSettingsDiv');
    expertSettings.classList.remove('border-warning');
    expertSettings.classList.remove('border-danger');
    if (!params.appCache || params.hideActiveContentWarning || params.debugLibzimASM || params.useLibzim || params.useLegacyZimitSupport) {
        expertSettings.classList.add('border-danger');
    } else {
        expertSettings.classList.add('border-warning');
    }
}

var serviceWorkerRegistration = null;

// The time at which we started registering a new Service Worker, or 0 if none is currently being registered or installed
var serviceWorkerInstallStart = 0;
var serviceWorkerInstallTimer = null;
// How long to wait (ms) for a Service Worker to install before falling back to Restricted mode for this session
const SERVICE_WORKER_INSTALL_TIMEOUT = 60000;
// How many times in a row we may reload the app in order to let the Service Worker take control
const MAX_SERVICE_WORKER_REBOOTS = 3;

/**
 * Switches to Restricted mode for this session only, because the Service Worker could not take control of the app
 * DEV: We change params only, so that the Settings Store keeps the user's real choice for the next launch
 */
function fallBackToRestrictedMode () {
    console.error('The Service Worker could not take control of the app! Falling back to Restricted mode for this session.');
    serviceWorkerInstallStart = 0;
    serviceWorkerRegistration = null;
    // This also prevents archiveReadyCallback() from restoring ServiceWorker mode
    appstate.preventAutoReboot = true;
    // Allow the next launch to try again
    settingsStore.removeItem('serviceWorkerReboots');
    params.contentInjectionMode = 'jquery';
    document.getElementById('jQueryModeRadio').checked = true;
    refreshAPIStatus();
    // Load the archive's landing page again, as it cannot have loaded without a Service Worker
    if (appstate.selectedArchive) document.getElementById('btnHome').click();
    if (!params.noPrompts) {
        uiUtil.systemAlert('<p>The Service Worker is taking too long to start, so the app has switched to Restricted mode for now.</p>' +
            '<p>ServiceWorker mode will be tried again the next time you launch the app.</p>', 'Using Restricted mode');
    }
}

/**
 * Starts using a newly installed Service Worker as soon as it claims this page, so that we don't need to reload the app
 */
function onServiceWorkerFirstControl () {
    console.log('The Service Worker has taken control of the app');
    // Any later change of controller is an update, which the user is invited to load in their own time
    navigator.serviceWorker.oncontrollerchange = null;
    clearTimeout(serviceWorkerInstallTimer);
    serviceWorkerInstallStart = 0;
    serviceWorkerRegistration = true;
    // If we had already fallen back to Restricted mode, this allows ServiceWorker mode to be restored with the next archive
    appstate.preventAutoReboot = false;
    initServiceWorkerMessaging();
    refreshAPIStatus();
    // An archive that was opened before now could not load its landing page in ServiceWorker mode
    if (appstate.selectedArchive && params.contentInjectionMode === 'serviceworker') {
        document.getElementById('btnHome').click();
    }
}

/**
 * Sends an 'init' message to the ServiceWorker and inititalizes the onmessage event
 * It is called when the Service Worker is first activated, and also when a new archive is loaded
 * When a message is received, it will provide a MessageChannel port to respond to the ServiceWorker
 */
function initServiceWorkerMessaging () {
    if (!(isServiceWorkerAvailable() && isMessageChannelAvailable())) {
        console.warn('Cannot initiate ServiceWorker messaging, because one or more API is unavailable!');
        return;
    };
    // Create a message listener
    navigator.serviceWorker.onmessage = function (event) {
        if (event.data.error) {
            console.error('Error in MessageChannel', event.data.error);
            throw event.data.error;
        } else if (event.data.action === 'acknowledge') {
            // The Service Worker is acknowledging receipt of init message
            console.log('SW acknowledged init message');
            serviceWorkerRegistration = true;
            refreshAPIStatus();
        } else if (event.data.action === 'askForContent') {
            // The Service Worker is asking for content. Check we have a loaded ZIM in this instance.
            // DEV: This can happen if there are various instances of the app open in different tabs or windows, and no archive has been selected in this instance.
            if (!appstate.selectedArchive) {
                console.warn('Message from SW received, but no archive is selected!');
                return;
            }
            // See below for explanation of this exception
            const videoException = appstate.selectedArchive.zimType === 'zimit' && /\/\/youtubei.*player/.test(event.data.title);
            // Check that the zimFileId in the messageChannel event data is the same as the one in the currently open archive
            // Because the SW broadcasts its request to all open tabs or windows, we need to check that the request is for this instance
            if (event.data.zimFileName !== appstate.selectedArchive.file.name && !videoException) {
                // Do nothing if the request is not for this instance
                // console.debug('SW request does not match this instance', '[zimFileName:' + event.data.zimFileName + ' !== ' + appstate.selectedArchive.file.name + ']');
            } else {
                if (videoException) {
                    // DEV: This is a hack to allow YouTube videos to play in Zimit archives:
                    // Because links are embedded in a nested iframe, the SW cannot identify the top-level window from which to request the ZIM content
                    // Until we find a way to tell where it is coming from, we allow the request through on all controlled clients and try to load the content
                    console.warn('>>> Allowing passthrough of SW request to process Zimit video <<<');
                }
                if (params.useLibzim) {
                    handleMessageChannelForLibzim(event);
                } else {
                    handleMessageChannelMessage(event);
                }
            }
        } else if (event.data.action === 'documentNavigation') {
            // The user has opened a page in a new tab or window, which this window's article loaders don't see
            if (params.recordArticleHistory && appstate.selectedArchive) recordVisitedArticle(getZimUrlFromLocation(new URL(event.data.url)));
        } else if (event.data.msg_type) {
            // Messages received from the ReplayWorker
            if (event.data.msg_type === 'colAdded') {
                console.debug('ReplayWorker added a collection');
            }
        } else {
            console.error('Invalid message received', event.data);
        }
    };
    // Send the init message to the ServiceWorker
    if (navigator.serviceWorker.controller) {
        console.log('Initializing SW messaging...');
        settingsStore.removeItem('serviceWorkerReboots');
        navigator.serviceWorker.controller.postMessage({
            action: 'init'
        });
    } else if (serviceWorkerInstallStart && params.contentInjectionMode === 'serviceworker') {
        // DEV: Never reload while the Service Worker is registering or installing: in Safari on iOS 15, this prevented the
        // installation from ever completing, causing an endless boot loop
        if (Date.now() - serviceWorkerInstallStart > SERVICE_WORKER_INSTALL_TIMEOUT) {
            fallBackToRestrictedMode();
        } else {
            console.warn('Waiting for the Service Worker to be installed...');
            clearTimeout(serviceWorkerInstallTimer);
            serviceWorkerInstallTimer = setTimeout(initServiceWorkerMessaging, 3000);
        }
    } else if (serviceWorkerRegistration) {
        // If this is the first time we are initiating the SW, allow Promises to complete by delaying potential reload till next tick
        console.warn('The Service Worker needs more time to load, or else the app was force-refreshed...');
        serviceWorkerRegistration = null;
        setTimeout(initServiceWorkerMessaging, 3000);
    } else if (params.contentInjectionMode === 'serviceworker') {
        if (appstate.preventAutoReboot) return;
        var reboots = (parseInt(settingsStore.getItem('serviceWorkerReboots'), 10) || 0) + 1;
        if (reboots > MAX_SERVICE_WORKER_REBOOTS) {
            fallBackToRestrictedMode();
            return;
        }
        console.error('The Service Worker is not controlling the current page! We have to reload.');
        settingsStore.setItem('serviceWorkerReboots', reboots, Infinity);
        // Turn off failsafe, as this is a controlled reboot
        settingsStore.setItem('lastPageLoad', 'rebooting', Infinity);
        window.location.reload();
    } else if (/^https/.test(window.location.protocol) && navigator && navigator.serviceWorker && !navigator.serviceWorker.controller) {
        if (!params.noPrompts) {
            uiUtil.systemAlert('<p>No Service Worker is registered, meaning this app will not currently work offline!</p><p>Would you like to switch to ServiceWorker mode?</p>',
                'Offline use is disabled!', true).then(function (response) {
                if (response) {
                    setContentInjectionMode('serviceworker');
                    if (appstate.selectedArchive) {
                        setTimeout(function () {
                            params.themeChanged = true;
                            document.getElementById('btnHome').click();
                        }, 800);
                    }
                }
            });
        }
    }
}

/**
 * Sets the given injection mode.
 * This involves registering (or re-enabling) the Service Worker if necessary
 * It also refreshes the API status for the user afterwards.
 *
 * @param {String} value The chosen content injection mode : 'jquery' or 'serviceworker'
 */
function setContentInjectionMode (value) {
    params.contentInjectionMode = value;
    if (value === 'jquery') {
        // Because the Service Worker must still run in a PWA app so that it can work offline, we don't actually disable the SW in this context,
        // but it will no longer be intercepting requests for ZIM assets (only requests for the app's own code)
        if ('serviceWorker' in navigator) {
            serviceWorkerRegistration = null;
        }
        // User has switched to Restricted mode, so no longer needs ASSETS_CACHE on SW side (it will still be used app-side)
        // if ('caches' in window && isMessageChannelAvailable()) {
        //     if (isServiceWorkerAvailable() && navigator.serviceWorker.controller) {
        //         var channel = new MessageChannel();
        //         navigator.serviceWorker.controller.postMessage({
        //             action: { assetsCache: 'disable' }
        //         }, [channel.port2]);
        //     }
        //     caches.delete(cache.ASSETS_CACHE);
        // }
        refreshAPIStatus();
    } else if (value === 'serviceworker') {
        if (!isServiceWorkerAvailable()) {
            uiUtil.systemAlert('The ServiceWorker API is not available on your device. Falling back to Restricted mode').then(function () {
                setContentInjectionMode('jquery');
            });
            return;
        }
        if (!isMessageChannelAvailable()) {
            uiUtil.systemAlert('The MessageChannel API is not available on your device. Falling back to Restricted mode').then(function () {
                setContentInjectionMode('jquery');
            });
            return;
        }
        if (params.isNWJSXP) {
            uiUtil.systemAlert('Service Worker mode is not available in the XP version of this app, due to the age of the Chromium build. Falling back to Restricted mode...')
            .then(function () {
                setContentInjectionMode('jquery');
            });
            return;
        }
        // Reset params.assetsCache in case it was changed when loading a Zimit ZIM in Restricted mode
        params.assetsCache = cache.assetsCacheAllowed();
        // The user may be trying again after a failure in this session
        appstate.preventAutoReboot = false;
        if (!isServiceWorkerReady()) {
            var serviceWorkerStatus = document.getElementById('serviceWorkerStatus');
            serviceWorkerStatus.textContent = 'ServiceWorker API available : trying to register it...';
            if (navigator.serviceWorker.controller) {
                console.log('Active Service Worker found, no need to register');
                serviceWorkerRegistration = true;
                // Remove any jQuery hooks from a previous jQuery session
                while (articleContainer.firstChild) {
                    articleContainer.removeChild(articleContainer.firstChild);
                }
                // Create the MessageChannel and send 'init'
                // initOrKeepAliveServiceWorker();
                refreshAPIStatus();
            } else {
                serviceWorkerInstallStart = Date.now();
                // DEV: Set this before registering, or else we could miss a worker that activates before the Promise resolves
                navigator.serviceWorker.oncontrollerchange = onServiceWorkerFirstControl;
                navigator.serviceWorker.register('../service-worker.js').then(function (reg) {
                    // The ServiceWorker is registered
                    console.log('Service worker is registered with a scope of ' + reg.scope);
                    serviceWorkerRegistration = reg;
                    // Process registration waiting for immediate load
                    // navigator.serviceWorker.ready.then(registration => {
                    //     if (registration.waiting) {
                    //         registration.waiting.postMessage('skipWaiting');
                    //     }
                    // });
                    // We need to wait for the ServiceWorker to be activated
                    // before sending the first init message
                    var serviceWorker = reg.installing || reg.waiting || reg.active;
                    if (/^(?:activated|redundant)$/.test(serviceWorker.state)) serviceWorkerInstallStart = 0;
                    serviceWorker.addEventListener('statechange', function (statechangeevent) {
                        if (/^(?:activated|redundant)$/.test(statechangeevent.target.state)) serviceWorkerInstallStart = 0;
                        if (statechangeevent.target.state === 'activated') {
                            // Remove any jQuery hooks from a previous jQuery session
                            while (articleContainer.firstChild) {
                                articleContainer.removeChild(articleContainer.firstChild);
                            }
                            // Create the MessageChannel and send the 'init' message to the ServiceWorker
                            // initOrKeepAliveServiceWorker();
                            // We need to refresh cache status here on first activation because SW was inaccessible till now
                            // We also initialize the ASSETS_CACHE constant in SW here
                            refreshCacheStatus();
                            setWindowOpenerUI();
                            refreshAPIStatus();
                        }
                    });
                    if (serviceWorker.state === 'activated') {
                        // Even if the ServiceWorker is already activated,
                        // We need to re-create the MessageChannel
                        // and send the 'init' message to the ServiceWorker
                        // in case it has been stopped and lost its context
                        // initOrKeepAliveServiceWorker();
                    }
                    refreshAPIStatus();
                }).catch(function (err) {
                    console.error('Error while registering serviceWorker', err);
                    serviceWorkerInstallStart = 0;
                    refreshAPIStatus();
                    var message = 'The ServiceWorker could not be properly registered. Switching back to Restricted mode. Error message : ' + err;
                    var protocol = window.location.protocol;
                    if (protocol === 'ms-appx-web:') {
                        // We can't launch straight away if the app is starting, because the large modal could be showing
                        if (params.appIsLaunching) {
                            appstate.launchUWPServiceWorker = true;
                        } else {
                            launchUWPServiceWorker();
                        }
                        message = '';
                    } else if (protocol === 'moz-extension:') {
                        message += '\n\nYou seem to be using kiwix-js through a Firefox extension : ServiceWorkers are disabled by Mozilla in extensions.';
                        message += '\nPlease vote for https://bugzilla.mozilla.org/show_bug.cgi?id=1344561 so that some future Firefox versions support it';
                    } else if (protocol === 'file:') {
                        message += '\n\nYou seem to be opening kiwix-js with the file:// protocol. You should open it through a web server : either through a local one (http://localhost/...) or through a remote one (but you need SSL : https://webserver/...)';
                    }
                    appstate.preventAutoReboot = true;
                    if (message) uiUtil.systemAlert(message, 'Information');
                    setContentInjectionMode('jquery');
                });
            }
        } else {
            // We need to set this variable earlier else the Service Worker does not get reactivated
            params.contentInjectionMode = value;
            // initOrKeepAliveServiceWorker();
        }
    }
    var radioButtons = document.querySelectorAll('input[name=contentInjectionMode]');
    radioButtons.forEach(function (button) {
        button.checked = false;
        if (button.value === value) {
            button.checked = true;
        }
    });
    // Save the value in the Settings Store, so that to be able to keep it after a reload/restart
    settingsStore.setItem('contentInjectionMode', value, Infinity);
    setWindowOpenerUI();
    // Even in Restricted mode, the PWA needs to be able to serve the app in offline mode
    setTimeout(initServiceWorkerMessaging, 3000);
}

/**
 * Detects whether the ServiceWorker API is available
 * https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorker
 * @returns {Boolean}
 */
function isServiceWorkerAvailable () {
    return 'serviceWorker' in navigator;
}

/**
 * Detects whether the MessageChannel API is available
 * https://developer.mozilla.org/en-US/docs/Web/API/MessageChannel
 * @returns {Boolean}
 */
function isMessageChannelAvailable () {
    try {
        var dummyMessageChannel = new MessageChannel();
        if (dummyMessageChannel) return true;
    } catch (e) {
        return false;
    }
    return false;
}

/**
 * Tells if the ServiceWorker is registered, and ready to capture HTTP requests
 * and inject content in articles.
 * @returns {Boolean}
 */
function isServiceWorkerReady () {
    // Return true if the serviceWorkerRegistration is not null and not undefined
    return serviceWorkerRegistration;
}

function launchUWPServiceWorker () {
    delete appstate.launchUWPServiceWorker;
    var message = '<p>To enable the Service Worker, we need one-time access to our secure server ' +
        'so that the app can re-launch as a Progressive Web App (PWA).</p>' +
        '<p>The PWA will be able to run offline, but will auto-update periodically when online ' +
        'as per the Service Worker spec.</p>' +
        '<p>You can switch back any time by toggling <i>Allow Internet access?</i> off.</p>' +
        '<p><b>WARNING:</b> This will attempt to access the following server: <i>' + params.PWAServer + '</i></p>' +
        '<p><b>*** Screen may flash between black and white. ***</b></p>' +
        '<p>Note: If the app crashes, simply relaunch it.</p>';
    var launchPWA = function () {
        settingsStore.setItem('contentInjectionMode', 'serviceworker', Infinity);
        // This is needed so that we get passthrough on subsequent launches
        settingsStore.setItem('allowInternetAccess', true, Infinity);
        var uriParams = '?allowInternetAccess=true';
        // We are using allowInternetAccess as a passthrough, so we don't force a switch to SW mode on the server
        // except on first launch of SW mode
        uriParams += params.allowInternetAccess ? '' : '&contentInjectionMode=serviceworker';
        uriParams += '&manipulateImages=false&allowHTMLExtraction=false';
        // Commented line below causes crash if there are too many archives
        // uriParams += '&listOfArchives=' + encodeURIComponent(settingsStore.getItem('listOfArchives'));
        // NB only send this when we have a value: an empty value now clears the setting on the receiving side
        // (see the parser in init.js), and we do not want to void the PWA's pointer if this instance has none
        uriParams += params.storedFile ? '&lastSelectedArchive=' + encodeURIComponent(params.storedFile) : '';
        uriParams += params.packagedFile ? '&packagedFile=' + encodeURIComponent(params.packagedFile) : '';
        uriParams += params.fileVersion ? '&fileVersion=' + encodeURIComponent(params.fileVersion) : '';
        // Signal failure of PWA until it has successfully launched (in init.js it will be changed to 'success')
        params.localUWPSettings.PWA_launch = 'fail';
        window.location.href = params.PWAServer + 'www/index.html' + uriParams;
        // throw 'Beam me up, Scotty!';
    };
    var checkPWAIsOnline = function () {
        uiUtil.checkServerIsAccessible(params.PWAServer + 'www/img/icons/kiwix-32.png', launchPWA, function () {
            uiUtil.systemAlert('<p>The server is not currently accessible!</p>' +
                '<p>(Kiwix needs one-time access to the server to cache the PWA).</p>' +
                '<p>Please try again when you have a stable Internet connection.</p>', 'Error!');
        });
    };
    if (settingsStore.getItem('allowInternetAccess') === 'true' && params.localUWPSettings.PWA_launch && params.localUWPSettings.PWA_launch !== 'fail') {
        if (params.localUWPSettings.PWA_launch === 'success') launchPWA();
        else checkPWAIsOnline();
    } else {
        if (params.localUWPSettings.PWA_launch === 'fail') {
            message = '<p>The PWA MAY have failed to launch on the last attempt ' +
                '(we show this information to prevent a boot loop).</p>' +
                '<p>Please try again by selecting "Access server":</p>';
        }
        uiUtil.systemAlert(message, 'Information', true, 'Cancel', 'Access server').then(function (confirm) {
            if (confirm) launchPWA();
            else {
                var allowAccessCheck = document.getElementById('allowInternetAccessCheck');
                if (allowAccessCheck.checked) allowAccessCheck.click();
            }
        });
    }
}

/**
 *
 * @type Array.<StorageFirefoxOS>
 */
var storages = [];

function searchForArchivesInPreferencesOrStorage (displayOnly) {
    // First see if the list of archives is stored in the cookie
    var listOfArchivesFromCookie = settingsStore.getItem('listOfArchives');
    if (listOfArchivesFromCookie) {
        var directories = listOfArchivesFromCookie.split('|');
        populateDropDownListOfArchives(directories, displayOnly);
    } else {
        if (storages.length || params.localStorage) {
            searchForArchivesInStorage();
        } else {
            displayFileSelect();
            if (document.getElementById('archiveFiles').files && document.getElementById('archiveFiles').files.length > 0) {
                // Archive files are already selected,
                setLocalArchiveFromFileSelect();
            } else {
                var btnConfigure = document.getElementById('btnConfigure');
                if (!btnConfigure.classList.contains('active')) btnConfigure.click();
            }
        }
    }
}

function searchForArchivesInStorage () {
    // If DeviceStorage is available, we look for archives in it
    document.getElementById('btnConfigure').click();
    if (params.localStorage && typeof Windows !== 'undefined' && typeof Windows.Storage !== 'undefined') {
        scanUWPFolderforArchives(params.localStorage);
    } else {
        zimArchiveLoader.scanForArchives(storages, populateDropDownListOfArchives, function () {
            // callbackError function is called in case of an error
            uiUtil.systemAlert().then(populateDropDownListOfArchives(null));
        });
    }
}

// @LAUNCH QUEUE: check if there are files in the launch queue to be handled by the File Handling API
if ('launchQueue' in window && 'files' in LaunchParams.prototype) {
    console.log('File Handling API is available');
    launchQueue.setConsumer(function (launchParams) {
        // Nothing to do when the queue is empty.
        if (!launchParams.files.length) {
            console.debug('Launch Queue is empty');
        } else {
            // User launched app by double-clicking on file
            console.debug('Processing NativeFileHandle for ' + launchParams);
            // Signal that the archive to load has been supplied by the OS, so that the autoload further down
            // does not restore the last-used handle and load an archive as well [kiwix-js-pwa #915]
            launchedWithFile = true;
            // Turn off OPFS if it is on, because we are using the File Handling API instead
            params.useOPFS = false;
            params.pickedFolder = '';
            params.storedFile = '';
            setOPFSUI();
            processNativeFileHandle(launchParams.files[0]).catch(function (err) {
                // Since we told the autoload not to restore the last-used archive, we have to get the user
                // out of the resulting empty app if the file we were handed cannot be read after all
                console.error('Unable to open the file that the app was launched with', err);
                launchedWithFile = false;
                if (document.getElementById('configuration').style.display === 'none') {
                    document.getElementById('btnConfigure').click();
                }
                uiUtil.systemAlert('We could not open the archive that you launched. Please try picking it with the file selectors below.');
            });
        }
    });
}

// @STORAGE AUTOLOAD STARTS HERE
if (navigator.getDeviceStorages && typeof navigator.getDeviceStorages === 'function') {
    // The method getDeviceStorages is available (FxOS>=1.1)
    storages = Array.from(navigator.getDeviceStorages('sdcard')).map(function (s) {
        return new abstractFilesystemAccess.StorageFirefoxOS(s);
    });
}
if (storages !== null && storages.length > 0 ||
    typeof Windows !== 'undefined' && typeof Windows.Storage !== 'undefined' ||
    typeof window.fs !== 'undefined' || typeof window.showOpenFilePicker === 'function' ||
    params.webkitdirectory || params.useOPFS) {
    if (window.fs && !(params.pickedFile || params.pickedFolder)) {
        // Below we compare the prefix of the files, i.e. the generic filename without date, so we can smoothly deal with upgrades
        if (params.packagedFile && params.storedFile.replace(/(^[^-]+all).+/, '$1') === params.packagedFile.replace(/(^[^-]+all).+/, '$1')) {
            // We're in Electron / NWJS and we need to load the packaged app, so we are forced to use the .fs code
            params.pickedFile = params.packagedFile;
            params.storedFile = params.packagedFile;
        } else if (!params.storedFile) {
            // If there is no last selected archive, we need to use the .fs code anyway
            params.pickedFile = params.packagedFile;
        } else if (/\/archives\//.test(params.storedFilePath) && ~params.storedFilePath.indexOf(params.storedFile)) {
            // We're in an Electron / NWJS app, and there is a stored file in the archive, but it's not the packaged archive!
            // Probably there is more than one archive in the archive folder, so we are forced to use .fs code
            console.warn('There may be more than one archive in the directory ' + params.storedFilePath.replace(/[^\\/]+$/, ''));
            params.pickedFile = params.storedFile;
        }
    }
    if (launchedWithFile) {
        // The OS has just handed us a ZIM via the File Handling API, and it is being processed asynchronously
        // (params.pickedFile is not set until the file handle resolves). We must not restore the last-used
        // handle as well, or the archive would be loaded, and verified, twice [kiwix-js-pwa #915]
        console.debug('App was launched with a file, so we are not restoring the last selected archive');
    } else if (!params.pickedFile && !params.pickedFolder || params.useOPFS) {
        var btnConfigure = document.getElementById('btnConfigure');
        // If we are using OPFS, we should can load the entries directly
        if (params.useOPFS) {
            if (!params.storedFile) btnConfigure.click();
            loadOPFSDirectory();
        } else if (params.storedFile && navigator && navigator.storage && 'getDirectory' in navigator.storage) {
            getNativeFSHandle();
        } else {
            // We are in an app that cannot open files auotomatically, so populate archive list and show file pickers
            document.getElementById('btnRescanDeviceStorage').click();
            btnConfigure.click();
            searchForArchivesInPreferencesOrStorage(true);
        }
    } else if (typeof Windows !== 'undefined' && typeof Windows.Storage !== 'undefined') {
        console.log('Loading picked file for UWP app...');
        if (params.pickedFile) processPickedFileUWP(params.pickedFile);
        else searchForArchivesInPreferencesOrStorage();
    } else if (!window.fs) {
        // This should run, e.g., if we have params.webkitdirectory but not windows.fs, and also if we're using legacy file picking
        searchForArchivesInPreferencesOrStorage(true);
        // If we're not in Configuration, click
        btnConfigure = document.getElementById('btnConfigure');
        if (!btnConfigure.classList.contains('active')) btnConfigure.click();
    } else {
        // @AUTOLOAD packaged archive in Electron and NWJS packaged apps
        // We need to read the packaged file using the node File System API (so user doesn't need to pick it on startup)
        console.log('Loading packaged ZIM or last selected archive for Electron or NWJS...');
        // If we're in an AppImage package and the storedFilePath points to the packaged archive, then the storedFilePath will be invalid,
        // because a new path is established each time the image's filesystem is mounted. So we reset to default.
        var archiveFilePath = params.storedFilePath;
        if (params.storedFile === params.packagedFile) {
            // If the app is packed inside an asar archive, or is Electron running from localhost, we need to alter the archivePath to point outside the asar directory
            if (window.electronAPI && window.electronAPI.__dirname) {
                archiveFilePath = electronAPI.__dirname.replace(/[/\\]app\.asar/, '');
            }
            archiveFilePath = archiveFilePath + '/' + params.archivePath + '/' + params.packagedFile;
            if (~params.storedFilePath.indexOf(archiveFilePath)) {
                params.storedFilePath = archiveFilePath;
            }
        }
        var archiveDirectory = archiveFilePath.replace(/[\\/][^\\/]+$/, '');
        readNodeDirectoryAndCreateNodeFileObjects(archiveDirectory, params.storedFile).then(function (archiveFiles) {
            var pickedFileset = archiveFiles[0], archivesInFolder = archiveFiles[1];
            params.pickedFolder = archiveDirectory;
            params.pickedfile = '';
            setLocalArchiveFromFileList(pickedFileset);
            if (!params.rescan) populateDropDownListOfArchives(archivesInFolder, true);
            document.getElementById('hideFileSelectors').style.display = params.showFileSelectors ? 'inline' : 'none';
        }).catch(function (err) {
            console.error('There was an error reading the directory!', err);
            // Attempts to load the file seem to have failed: maybe it has moved or been deleted
            // Let's see if we can open the packaged ZIM instead (if this isn't the packaged ZIM)
            settingsStore.removeItem('lastSelectedArchive');
            settingsStore.removeItem('lastSelectedArchivePath');
            if (params.packagedFile && params.storedFile !== params.packagedFile) {
                createFakeFileObjectNode(params.packagedFile, params.archivePath + '/' + params.packagedFile, function (fakeFileList) {
                    var fakeFile = fakeFileList[0];
                    if (fakeFile && fakeFile.size) {
                        params.pickedFile = fakeFile;
                        setLocalArchiveFromFileList([params.pickedFile]);
                    } else {
                        // This shouldn't happen!
                        params.showFileSelectors = true;
                        document.getElementById('hideFileSelectors').style.display = 'inline';
                        document.getElementById('btnConfigure').click();
                        setTimeout(function () {
                            uiUtil.systemAlert('The packaged file cannot be loaded!\nPlease check that it is in the "' + params.archivePath + '" folder\nor pick a new ZIM file.');
                        }, 10);
                    }
                });
            } else {
                params.showFileSelectors = true;
                document.getElementById('hideFileSelectors').style.display = 'inline';
                document.getElementById('btnConfigure').click();
                var message = params.packagedFile ? ('The packaged file cannot be found!\nPlease check that it is in the "' + params.archivePath +
                    '" folder\nor pick a new ZIM file.') : 'The previously picked file cannot be found!\nPlease pick a new ZIM file.';
                setTimeout(function () {
                    uiUtil.systemAlert(message);
                }, 10);
            }
        });
        document.getElementById('hideFileSelectors').style.display = params.showFileSelectors ? 'inline' : 'none';
    }
} else {
    // If DeviceStorage is not available, we display the file select components
    document.getElementById('btnRescanDeviceStorage').click();
    if (document.getElementById('archiveFilesLegacy').files && document.getElementById('archiveFilesLegacy').files.length > 0) {
        // Archive files are already selected,
        setLocalArchiveFromFileSelect();
    } else {
        document.getElementById('btnConfigure').click();
        searchForArchivesInPreferencesOrStorage(true);
    }
}

// Display the article when the user goes back in the browser history
var historyPop = function (event) {
    if (event.state) {
        var title = event.state.title;
        var titleSearch = event.state.titleSearch;
        appstate.target = event.target.kiwixType;
        // Select the correct window to which to write the popped history in case the user
        // siwtches to a tab and navigates history without first clicking on a link
        if (appstate.target === 'window') articleWindow = event.target;
        prefix.value = '';
        document.getElementById('welcomeText').style.display = 'none';
        uiUtil.clearSpinner();
        document.getElementById('configuration').style.display = 'none';
        document.getElementById('articleListWithHeader').style.display = 'none';
        const articleContent = document.getElementById('articleContent');
        const articleContentDoc = articleContent ? articleContent.contentDocument : null;
        while (articleContentDoc.firstChild) articleContentDoc.removeChild(articleContentDoc.firstChild);
        if (title && !(title === '')) {
            goToArticle(title);
        } else if (titleSearch && titleSearch !== '') {
            // The article document has just been emptied, and it stays empty for a title search. If focus is still in
            // the iframe, key presses have no element to go to, so the history shortcuts stop working until the user
            // clicks somewhere. Move focus back to the app. We don't do this when going back to an article, because
            // its document is replaced anyway, and the keyboard should keep scrolling it
            if (articleContent && document.activeElement === articleContent) articleContent.blur();
            prefix.value = titleSearch;
            if (titleSearch !== appstate.search.prefix) {
                searchDirEntriesFromPrefix(titleSearch);
            } else {
                prefix.focus();
            }
        }
    }
};

window.onpopstate = historyPop;

/**
 * Populate the drop-down list of archives with the given list
 * @param {Array.<String>} archiveDirectories
 */
function populateDropDownListOfArchives (archiveDirectories, displayOnly) {
    document.getElementById('chooseArchiveFromLocalStorage').style.display = '';
    document.getElementById('rescanStorage').style.display = params.rescan ? 'none' : 'block';
    document.getElementById('openLocalFiles').style.display = params.rescan ? 'block' : 'none';
    var plural = 's';
    plural = archiveDirectories.length === 1 ? '' : plural;
    document.getElementById('archiveNumber').innerHTML = '<b>' + archiveDirectories.length + '</b> Archive' + plural + ' found in selected location';
    var usage = document.getElementById('usage');
    archiveList.options.length = 0;
    for (var i = 0; i < archiveDirectories.length; i++) {
        var archiveDirectory = archiveDirectories[i];
        if (archiveDirectory === '/') {
            uiUtil.systemAlert('It looks like you have put some archive files at the root of your sdcard (or internal storage). Please move them in a subdirectory');
        } else {
            archiveList.options[i] = new Option(archiveDirectory, archiveDirectory);
        }
    }
    // Store the list of archives in settingsStore, to avoid rescanning at each start
    settingsStore.setItem('listOfArchives', archiveDirectories.join('|'), Infinity);
    if (!/Android|iOS/.test(params.appType)) {
        archiveList.size = archiveList.length > 15 ? 15 : archiveList.length;
        if (archiveList.length > 1) archiveList.removeAttribute('multiple');
        if (archiveList.length === 1) archiveList.setAttribute('multiple', '1');
    }
    if (archiveList.options.length > 0) {
        // If we're doing a rescan, then don't attempt to jump to the last selected archive, but leave selectors open
        var lastSelectedArchive = params.rescan ? '' : params.storedFile;
        if (lastSelectedArchive) {
            // console.debug('Last selected archive: ' + lastSelectedArchive);
            // Attempt to select the corresponding item in the list, if it exists
            var success = false;
            var arrayOfOptionValues = Array.apply(null, archiveList.options).map(function (el) { return el.text; });
            // console.debug('Archive list: ' + arrayOfOptionValues);
            if (~arrayOfOptionValues.indexOf(lastSelectedArchive)) {
                archiveList.value = lastSelectedArchive;
                success = true;
                settingsStore.setItem('lastSelectedArchive', lastSelectedArchive, Infinity);
            }
            if (displayOnly) return;
            // Set the localArchive as the last selected (if none has been selected previously, wait for user input)
            if (success) {
                setLocalArchiveFromArchiveList(lastSelectedArchive);
            } else {
                // We can't find lastSelectedArchive in the archive list
                // Warn user that the file they wanted is no longer available
                var message = '<p>We could not find the archive <b>' + lastSelectedArchive + '</b>!</p><p>Please select its location...</p>';
                if (params.webkitdirectory && !window.fs || typeof Windows !== 'undefined' && typeof Windows.Storage !== 'undefined') {
                    message += '<p><i>Note:</i> If you drag-drop ' + (window.showOpenFilePicker ? 'a <b>split</b>' : 'an') + ' archive into this app, then it will have to be dragged again each time you launch the app. Try ';
                    message += typeof Windows !== 'undefined' ? 'double-clicking on the archive instead, or ' : '';
                    message += 'selecting it using the controls on this page.</p>';
                }
                if (document.getElementById('configuration').style.display === 'none') {
                    document.getElementById('btnConfigure').click();
                }
                uiUtil.systemAlert(message).then(function () {
                    displayFileSelect();
                });
            }
        }
        usage.style.display = 'none';
    } else {
        usage.style.display = 'block';
        // No ZIM files, so if Configuration is not displayed, display it and open file selectors
        setTimeout(function () {
            if (document.getElementById('configuration').style.display === 'none') {
                document.getElementById('btnConfigure').click();
            }
            displayFileSelect();
        }, 250);
    }
}

/**
 * Sets the localArchive from the selected archive in the drop-down list
 */
function setLocalArchiveFromArchiveList (archive) {
    params.rescan = false;
    archive = archive || document.getElementById('archiveList').value;
    if (archive && archive.length > 0) {
        // Now, try to find which DeviceStorage has been selected by the user
        // It is the prefix of the archive directory
        var regexpStorageName = /^\/([^/]+)\//;
        var regexpResults = regexpStorageName.exec(archive);
        var selectedStorage = null;
        if (regexpResults && regexpResults.length > 0) {
            var selectedStorageName = regexpResults[1];
            for (var i = 0; i < storages.length; i++) {
                var storage = storages[i];
                if (selectedStorageName === storage.storageName) {
                    // We found the selected storage
                    selectedStorage = storage;
                }
            }
            if (selectedStorage === null) {
                uiUtil.systemAlert('Unable to find which device storage corresponds to archive ' + archive);
            }
        } else {
            // This happens when the archive is not prefixed by the name of the storage
            // (in the Simulator, or with FxOs 1.0, or probably on devices that only have one device storage)
            // In this case, we use the first storage of the list (there should be only one)
            if (storages.length === 1) {
                selectedStorage = storages[0];
            } else { // IT'S NOT FREAKIN FFOS!!!!!!!!!!
                // Patched for UWP support:
                if (!params.pickedFile && params.pickedFolder && typeof MSApp !== 'undefined') {
                    var query = params.pickedFolder.createFileQuery();
                    query.getFilesAsync().done(function (files) {
                        var file;
                        var fileset = [];
                        if (files) {
                            for (var i = 0; i < files.length; i++) {
                                if (files[i].name == archive) {
                                    file = files[i];
                                    break;
                                }
                            }
                            if (file) {
                                if (/\.zim\w\w$/i.test(file.name)) {
                                    for (i = 0; i < files.length; i++) {
                                        if (util.isPartOfArchive(file.name, files[i].name)) {
                                            // This converts a UWP storage file object into a standard JavaScript web file object
                                            fileset.push(MSApp.createFileFromStorageFile(files[i]));
                                        }
                                    }
                                } else {
                                    // This converts a UWP storage file object into a standard JavaScript web file object
                                    fileset.push(MSApp.createFileFromStorageFile(file));
                                }
                            }
                        }
                        if (fileset.length) {
                            setLocalArchiveFromFileList(fileset, true);
                        } else {
                            console.error('The picked file could not be found in the selected folder!\n' + params.pickedFile);
                            var archiveList = [];
                            for (i = 0; i < files.length; i++) {
                                if (/\.zim(aa)?$/i.test(files[i].name)) {
                                    archiveList.push(files[i].name);
                                }
                            }
                            populateDropDownListOfArchives(archiveList);
                            document.getElementById('btnConfigure').click();
                        }
                    });
                    return;
                } else if (!params.pickedFile && params.pickedFolder && params.pickedFolder.kind) {
                    // Native FS support
                    return cache.verifyPermission(params.pickedFolder).then(function (permission) {
                        if (!permission) {
                            console.log('User denied permission to access the folder');
                            openCurrentArchive.style.display = 'inline';
                            return;
                        } else if (params.pickedFolder.kind === 'directory') {
                            return processNativeDirHandle(params.pickedFolder, function (files) {
                                processDirectoryOfFiles(files, archive);
                            });
                        }
                        openCurrentArchive.style.display = 'none';
                    }).catch(function () {
                        openCurrentArchive.style.display = 'inline';
                    });
                } else if (window.fs) {
                    if (params.pickedFile) {
                        setLocalArchiveFromFileList([params.pickedFile], true);
                    } else {
                        if (params.pickedFolder) {
                            readNodeDirectoryAndCreateNodeFileObjects(params.pickedFolder, archive)
                            .then(function (fileset) {
                                var selectedFiles = fileset[0];
                                if (appstate.selectedArchive && appstate.selectedArchive.file._files[0].name === selectedFiles[0].name) {
                                    document.getElementById('btnHome').click();
                                } else {
                                    setLocalArchiveFromFileList(selectedFiles, true);
                                }
                            }).catch(function (err) {
                                console.error(err);
                            });
                        } else {
                            // If we are here, it means that the user has not selected a file or folder
                            // or else that a user gesture is needed to access the file system (this happens with recent versions of Electron)
                            if (!window.fs) {
                                uiUtil.systemAlert('We could not find the location of the file ' + archive +
                                    '. This can happen if you dragged and dropped a file into the app. Please use the file or folder pickers instead.');
                            }
                            if (document.getElementById('configuration').style.display === 'none') {
                                document.getElementById('btnConfigure').click();
                            }
                            displayFileSelect();
                        }
                    }
                    return;
                } else if (params.pickedFolder && params.webkitdirectory || legacyFolderFiles.length) {
                    processDirectoryOfFiles(legacyFolderFiles, archive);
                    return;
                } else { // Check if user previously picked a specific file rather than a folder
                    if (params.pickedFile && typeof MSApp !== 'undefined') {
                        try {
                            selectedStorage = MSApp.createFileFromStorageFile(params.pickedFile);
                            setLocalArchiveFromFileList([selectedStorage], true);
                        } catch (err) {
                            // Probably user has moved or deleted the previously selected file
                            uiUtil.systemAlert('The previously picked archive can no longer be found!');
                            console.error('Picked archive not found: ' + err);
                        }
                        return;
                    } else if (params.pickedFile && typeof window.showOpenFilePicker === 'function') {
                        // Native FS API for single file
                        setLocalArchiveFromFileList([params.pickedFile], true);
                        return;
                    } else if (params.pickedFile && params.webkitdirectory) {
                        // Webkitdirectory API for single file
                        setLocalArchiveFromFileList(archiveFilesLegacy.files, true);
                        return;
                    }
                }
                // There was no picked file or folder, so we'll try setting the default localStorage
                // if (!params.pickedFolder) {
                // This gets called, for example, if the picked folder or picked file are in FutureAccessList but now are
                // no longer accessible. There will be a (handled) error in cosole log, and params.pickedFolder and params.pickedFile will be blank
                if (params.localStorage) {
                    scanUWPFolderforArchives(params.localStorage);
                } else if (params.pickedFile && params.pickedFile.name) {
                    // We already have a file handle, which means the file is already loaded or can be loaded
                    if (!appstate.selectedArchive) {
                        setLocalArchiveFromFileList([params.pickedFile], true);
                    } else {
                        document.getElementById('btnHome').click();
                    }
                } else if (archiveFilesLegacy.files.length) {
                    // There are files already loaded, so see if the selected file is one of those
                    setLocalArchiveFromFileList(archiveFilesLegacy.files, true);
                } else {
                    var btnConfigure = document.getElementById('btnConfigure');
                    if (!btnConfigure.classList.contains('active')) btnConfigure.click();
                    document.getElementById('archiveFile').click();
                }
                return;
                // }
            }
        }
        // Show spinner with archive name
        uiUtil.pollSpinner('Loading ' + archive + '...', true);
        zimArchiveLoader.loadArchiveFromDeviceStorage(selectedStorage, archive, archiveReadyCallback, function (message, label) {
            // callbackError which is called in case of an error
            uiUtil.systemAlert(message, label);
        });
    }
}

/**
 * Processes all the given fileHandles (which should be the fileHandles of the ZIM files in a directory) and matches them to the requested archive.
 * In particular, it deals with split archives, gathering all the file parts. Intended for use with the File System API.
 *
 * @param {Array<FileSystemHandle>} fileHandles A set of fileHandles in a directory
 * @param {String} archive The name of the archive to be loaded, or of the first split part (.zimaa)
 */
function processDirectoryOfFiles (fileHandles, archive) {
    var fileHandle;
    var fileset = [];
    if (fileHandles) {
        for (var i = 0; i < fileHandles.length; i++) {
            if (fileHandles[i].name === archive) {
                fileHandle = fileHandles[i];
                break;
            }
        }
        if (fileHandle) {
            // Deal with split archives
            if (/\.zim\w\w$/i.test(fileHandle.name)) {
                for (i = 0; i < fileHandles.length; i++) {
                    if (util.isPartOfArchive(fileHandle.name, fileHandles[i].name)) {
                        if (fileHandles[i].getFile) {
                            // This gets a JS File object from a file handle
                            fileset.push(fileHandles[i].getFile().then(function (file) {
                                return file;
                            }));
                        } else {
                            fileset.push(fileHandles[i]);
                        }
                    }
                }
            } else {
                // Deal with single unslpit archive
                if (fileHandle.getFile) {
                    fileset.push(fileHandle.getFile().then(function (file) {
                        return file;
                    }));
                } else {
                    fileset.push(fileHandle);
                }
            }
            if (fileset.length) {
                // Wait for all getFile Promises to resolve
                Promise.all(fileset).then(function (resolvedFiles) {
                    setLocalArchiveFromFileList(resolvedFiles, true);
                });
            } else {
                console.error('There was an error reading the picked file(s)!');
            }
        } else {
            console.error('The picked file could not be found in the selected folder!');
            var archiveList = [];
            for (i = 0; i < fileHandles.length; i++) {
                if (/\.zim(aa)?$/i.test(fileHandles[i].name)) {
                    archiveList.push(fileHandles[i].name);
                }
            }
            populateDropDownListOfArchives(archiveList);
            document.getElementById('btnConfigure').click();
        }
    } else {
        console.log('There was an error obtaining the file handle(s).');
    }
}

/**
 * Displays the zone to select files from the archive
 */
function displayFileSelect () {
    document.getElementById('openLocalFiles').style.display = 'block';
    document.getElementById('rescanStorage').style.display = 'none';
}

/** Drag and Drop handling for ZIM files (see kiwix-js#1245 by @D3V-D) **/

// Set a global drop zone, so that whole page is enabled for drag and drop
const globalDropZone = document.getElementById('search-article');
// Keep track of entrance event so we only fire the correct leave event
let enteredElement;

// Add drag-and-drop event listeners
if (!params.disableDragAndDrop) {
    globalDropZone.addEventListener('dragover', handleGlobalDragover);
    globalDropZone.addEventListener('dragleave', handleGlobalDragleave);
    globalDropZone.addEventListener('drop', handleFileDrop);
    globalDropZone.addEventListener('dragenter', handleGlobalDragenter);
}

function handleGlobalDragenter (e) {
    e.preventDefault();
    // Disable pointer-events on children so they don't interfere with dragleave events
    globalDropZone.classList.add('dragging-over');
    enteredElement = e.target;
}

function handleGlobalDragover (e) {
    e.preventDefault();
    if (hasType(e.dataTransfer.types, 'Files') && !hasInvalidType(e.dataTransfer.types)) {
        e.dataTransfer.dropEffect = 'link';
        globalDropZone.classList.add('dragging-over');
        globalDropZone.style.border = '3px dashed red';
        if (document.getElementById('configuration').style.display === 'none') {
            btnConfigure.click();
        }
    }
}

function handleGlobalDragleave (e) {
    e.preventDefault();
    globalDropZone.style.border = '';
    if (enteredElement === e.target) {
        globalDropZone.classList.remove('dragging-over');
        // Only return to page if a ZIM is actually loaded
        if (appstate.selectedArchive !== null && appstate.selectedArchive.isReady()) {
            setTab();
        }
    }
}

function handleIframeDragover (e) {
    e.preventDefault();
    if (hasType(e.dataTransfer.types, 'Files') && !hasInvalidType(e.dataTransfer.types)) {
        globalDropZone.classList.add('dragging-over');
        e.dataTransfer.dropEffect = 'link';
        document.getElementById('btnConfigure').click();
    }
}

function handleIframeDrop (e) {
    e.preventDefault();
    e.stopPropagation();
}

// Add type check for chromium browsers, since they count images on the same page as files
function hasInvalidType (typesList) {
    for (var i = 0; i < typesList.length; i++) {
        // Use indexOf() instead of startsWith() for IE11 support. Also, IE11 uses Text instead of text (and so does Opera).
        // This is not comprehensive, but should cover most cases.
        if (typesList[i].indexOf('image') === 0 || typesList[i].indexOf('text') === 0 || typesList[i].indexOf('Text') === 0 || typesList[i].indexOf('video') === 0) {
            return true;
        }
    }
    return false;
}

// IE11 doesn't support .includes(), so custom function to check for presence of types
function hasType (typesList, type) {
    for (var i = 0; i < typesList.length; i++) {
        if (typesList[i] === type) {
            return true;
        }
    }
    return false;
}

function handleFileDrop (packet) {
    appstate.filesDropped = true;
    packet.stopPropagation();
    packet.preventDefault();
    globalDropZone.style.border = '';
    globalDropZone.classList.remove('dragging-over');
    var items = packet.dataTransfer.items;
    // Turn off OPFS if it is on
    if (params.useOPFS) {
        document.getElementById('useOPFSCheck').click();
        params.pickedFolder = '';
        params.storedFile = '';
    }
    // We have to grab the FileList synchronously, because the DataTransfer object is neutered
    // once this event handler returns, and we may need it in an asynchronous fallback below
    var files = packet.dataTransfer.files;
    // For the same reason, we must grab the dropped entry now: the DataTransfer never contains a folder's
    // contents, so this entry is the only way to read a dropped folder without the File System Access API
    var droppedEntry = null;
    if (items && items.length === 1 && typeof items[0].webkitGetAsEntry === 'function') {
        droppedEntry = items[0].webkitGetAsEntry();
    }
    var droppedFolder = !!(droppedEntry && droppedEntry.isDirectory);
    // When dropping multiple files (e.g. a split archive), we cannot use the File System Access API
    if (items && items.length === 1 && items[0].kind === 'file' && typeof items[0].getAsFileSystemHandle !== 'undefined') {
        items[0].getAsFileSystemHandle().then(function (handle) {
            if (handle.kind === 'file') {
                return processNativeFileHandle(handle);
            } else if (handle.kind === 'directory') {
                // Check we can actually read the directory before we delegate, because processNativeDirHandle
                // reports its own errors to the user and so cannot signal to us that we should fall back
                return handle.entries().next().then(function () {
                    return processNativeDirHandle(handle);
                });
            }
        }).catch(function (err) {
            // Some contexts (e.g. a file:// window in the VS Code Browser) hand us a file system handle but then refuse
            // to read it, so fall back to the legacy file drop, which does not need the File System Access API
            console.warn('Unable to process the dropped file system handle', err);
            if (droppedFolder) {
                // The drag-and-drop FileSystem API may still be permitted where the File System Access API is not,
                // so try to read the folder with that before we give up on it
                console.warn('Falling back to reading the dropped folder with the drag-and-drop FileSystem API');
                handleLegacyFolderDrop(droppedEntry);
                return;
            }
            console.warn('Falling back to the legacy file drop');
            handleLegacyFileDrop(files);
        });
    } else if (droppedFolder) {
        // Browsers with no File System Access API outside the OPFS (e.g. Firefox) can still read a dropped folder
        // with the drag-and-drop FileSystem API [kiwix-js-pwa #1027]
        handleLegacyFolderDrop(droppedEntry);
    } else {
        handleLegacyFileDrop(files);
    }
}

// Loads a dropped folder without using the File System Access API. The DataTransfer never contains a folder's contents,
// so we read the folder with the drag-and-drop FileSystem API, and then load its files the same way as a folder picked
// with the legacy folder picker, which is how this app already opens a folder in browsers without the File System
// Access API, e.g. Firefox [kiwix-js-pwa #1027, cf. kiwix/kiwix-js#1542]
function handleLegacyFolderDrop (dirEntry) {
    var cannotReadFolder = function (err) {
        console.error('Unable to read the dropped folder', err);
        uiUtil.systemAlert('<p>This browser will not allow the app to read a dropped folder in the current context.</p>' +
            '<p>Please drop the ZIM file itself instead of the folder, or, if the archive is split, drop all of its parts together.</p>',
        'Cannot read dropped folder');
    };
    if (!dirEntry || typeof dirEntry.createReader !== 'function') return cannotReadFolder();
    return uiUtil.readDroppedDirectory(dirEntry).then(function (folderFiles) {
        // Delete any previous file system handle (as otherwise, it will get inadvertiently reloaded)
        cache.idxDB('delete', 'pickedFSHandle', function () {});
        // From here on, a dropped folder is treated exactly like a folder picked with the legacy folder picker
        scanLegacyFolderforArchives(folderFiles);
    }).catch(cannotReadFolder);
}

// Loads dropped files without using the File System Access API (also used as a fallback if that API is blocked)
function handleLegacyFileDrop (files) {
    // Try to store the dragged files (in at least IE11, this is read only, so we have to wrap in try ... catch)
    try {
        archiveFilesLegacy.files = files;
    } catch (err) {
        console.warn('Unable to store dropped files in legacy file picker, so selecting first file if not split', err);
        if (!/\.zim\w\w$/i.test(files[0].name) && files.length > 1) {
            uiUtil.systemAlert('You have dropped multiple files, but in older browsers only the first can be loaded. Please drop only one file at a time in this browser, or use the file picker to pick more.');
            files = [files[0]];
        }
    }
    document.getElementById('openLocalFiles').style.display = 'none';
    document.getElementById('rescanStorage').style.display = 'block';
    document.getElementById('usage').style.display = 'none';
    // We have to void the previous picked folder, because dragged files don't have a folder
    // This also prevents a file-not-found alert to the user when picking a new directory
    params.pickedFolder = null;
    // For the same reason, forget the files of any folder picked or dropped before, so that we don't later look
    // for an archive selected in the list among them, and so that a reload reopens the file picker rather than the
    // folder picker
    legacyFolderFiles = [];
    params.archiveListFromFolder = false;
    settingsStore.setItem('archiveListFromFolder', false, Infinity);
    settingsStore.setItem('pickedFolder', '', Infinity);
    params.pickedFile = null;
    params.storedFile = null;
    params.rescan = false;
    setLocalArchiveFromFileList(files);
    // Delete any previous file system handle (as otherwise, it will get inadvertienly reloaded)
    cache.idxDB('delete', 'pickedFSHandle', function () {});
}

function pickFileUWP () { // Support UWP FilePicker [kiwix-js-pwa #3]
    // Create the picker object and set options
    var filePicker = new Windows.Storage.Pickers.FileOpenPicker();
    filePicker.suggestedStartLocation = Windows.Storage.Pickers.PickerLocationId.downloads;
    // Filter folder contents
    filePicker.fileTypeFilter.replaceAll(['.zim']);
    filePicker.pickSingleFileAsync().then(processPickedFileUWP);
}

function pickFileNativeFS () {
    return window.showOpenFilePicker({ multiple: false }).then(function (fileHandle) {
        return processNativeFileHandle(fileHandle[0]);
    }).catch(function (err) {
        // This is normal if the user is starting the app for the first time
        console.warn('User cancelled file picker, or else it is not possible to access the file system programmatically', err);
    });
}

// Electron file pickers
if (window.dialog) {
    dialog.on('file-dialog', function (fullPath) {
        console.log('Path: ' + fullPath);
        fullPath = fullPath.replace(/\\/g, '/');
        var pathParts = fullPath.match(/^(.+[/\\])([^/\\]+)$/i);
        params.rescan = false;
        createFakeFileObjectNode(pathParts[2], fullPath, processFakeFile);
    });
    dialog.on('dir-dialog', function (fullPath) {
        // A folder picked as the destination of a BitTorrent download is handled by kiwixServe.js,
        // and must not replace the archive folder
        if (appstate.dirDialogPurpose === 'torrent') return;
        console.log('Path: ' + fullPath);
        openNodeFolder(fullPath);
    });
}

/**
 * Makes a folder picked with a native (path-returning) picker the archive folder, and optionally opens an archive in it
 * @param {String} folderPath The path of the folder
 * @param {String} archiveName Optional name of an archive in the folder to open
 */
function openNodeFolder (folderPath, archiveName) {
    folderPath = folderPath.replace(/\\/g, '/');
    // The natively picked folder supersedes any previously picked FSA folder, so delete
    // the stored directory handle: it would otherwise resurrect the previous folder when
    // the archive list is refreshed or the app is relaunched
    cache.idxDB('delete', 'pickedFSHandle', function () {});
    scanNodeFolderforArchives(folderPath, archiveName ? function () {
        setLocalArchiveFromArchiveList(archiveName);
    } : undefined);
}
// Lets the in-app BitTorrent client offer to open an archive it has just downloaded
kiwixServe.setDownloadedArchiveOpener(openNodeFolder);

function processFakeFile (fakeFileList) {
    var fakeFile = fakeFileList[0];
    if (fakeFile.size) {
        params.pickedFile = fakeFile;
        params.storedFile = fakeFile.name;
        params.storedFilePath = fakeFile.path;
        settingsStore.removeItem('pickedFolder');
        params.pickedFolder = '';
        if (params.isNWJS && window.showOpenFilePicker) {
            populateDropDownListOfArchives([fakeFile.name]);
        } else {
            populateDropDownListOfArchives([fakeFile.name]);
            if (!params.rescan) setLocalArchiveFromFileList([fakeFile]);
        }
    } else {
        // This shouldn't happen!
        params.showFileSelectors = true;
        document.getElementById('hideFileSelectors').style.display = 'inline';
        document.getElementById('btnConfigure').click();
        setTimeout(function () {
            uiUtil.systemAlert('The packaged file cannot be loaded!\nPlease check that it is in the "' + params.archivePath + '" folder\nor pick a new ZIM file.');
        }, 10);
    }
}

function pickFolderNativeFS () {
    window.showDirectoryPicker().then(function (dirHandle) {
        // Do not attempt to jump to file if permission is needed (we have to let user choose)
        if (params.useOPFS) params.rescan = false;
        else params.rescan = true;
        return processNativeDirHandle(dirHandle);
    }).catch(function (err) {
        console.error('Error reading directory', err);
    });
}

function processNativeFileHandle (fileHandle) {
    // console.debug('Processing Native File Handle for: ' + fileHandle.name + ' and storedFile: ' + params.storedFile);
    var handle = fileHandle;
    // Serialize fileHandle to indexedDB (only if it is a genuine file system handle: a path
    // string or other object stored here would break handle restoration on every app launch)
    if (fileHandle && fileHandle.kind === 'file') {
        cache.idxDB('pickedFSHandle', fileHandle, function (val) {
            console.debug('IndexedDB responded with ' + val);
        });
    }
    settingsStore.setItem('lastSelectedArchive', fileHandle.name, Infinity);
    params.storedFile = fileHandle.name;
    params.pickedFolder = null;
    return fileHandle.getFile().then(function (file) {
        file.handle = handle;
        params.pickedFile = file;
        params.rescan = false;
        populateDropDownListOfArchives([file.name]);
    });
}

function processPickedFileUWP (file) {
    if (file) {
        if (params.falFolderToken && /\.zim\w\w$/i.test(file.name)) {
            // This is a split file in a picked folder, so we need to process differently
            params.pickedFile = '';
            setLocalArchiveFromArchiveList([file]);
            return;
        }
        // Cache file so the contents can be accessed at a later time
        Windows.Storage.AccessCache.StorageApplicationPermissions.futureAccessList.addOrReplace(params.falFileToken, file);
        params.pickedFile = file;
        if (params.pickedFolder) Windows.Storage.AccessCache.StorageApplicationPermissions.futureAccessList.remove(params.falFolderToken);
        params.pickedFolder = '';
        settingsStore.setItem('lastSelectedArchive', file.name, Infinity);
        params.storedFile = file.name;
        // Since we've explicitly picked a file, we should jump to it
        params.rescan = false;
        populateDropDownListOfArchives([file.name], true);
        setLocalArchiveFromArchiveList([file.name]);
    } else {
        // The picker was dismissed with no selected file
        console.log('User closed folder picker without picking a file');
    }
}

function pickFolderUWP () { // Support UWP FilePicker [kiwix-js-pwa #3]
    var folderPicker = new Windows.Storage.Pickers.FolderPicker();
    folderPicker.suggestedStartLocation = Windows.Storage.Pickers.PickerLocationId.downloads;
    folderPicker.fileTypeFilter.replaceAll(['.zim', '.dat', '.idx', '.txt', '.zimaa']);

    folderPicker.pickSingleFolderAsync().done(function (folder) {
        if (folder) {
            scanUWPFolderforArchives(folder);
        }
    });
}

function processNativeDirHandle (dirHandle, callback) {
    // console.debug('Processing Native Directory Handle for: ' + dirHandle + ' and storedFile: ' + params.storedFile);
    // Serialize dirHandle to indexedDB (only if it is a genuine directory handle: a path
    // string stored here, e.g. from the Electron folder dialogue, would break handle
    // restoration on every app launch)
    if (dirHandle && dirHandle.kind === 'directory') {
        cache.idxDB('pickedFSHandle', dirHandle, function (val) {
            console.debug('IndexedDB responded with ' + val);
        });
    }
    params.pickedFolder = dirHandle;
    params.pickedFile = '';
    var archiveDisplay = document.getElementById('chooseArchiveFromLocalStorage');
    archiveDisplay.style.display = 'block';
    var iterableEntryList = dirHandle.entries();
    return cache.iterateAsyncDirEntries(iterableEntryList, [], !!callback).then(function (archiveList) {
        var noZIMFound = document.getElementById('noZIMFound');
        var hasArchives = archiveList.length > 0;
        if (!hasArchives) console.warn('No archives found in directory ' + dirHandle.name);
        if (callback) {
            callback(archiveList);
        } else {
            noZIMFound.style.display = hasArchives ? 'none' : 'block';
            populateDropDownListOfArchives(archiveList, !hasArchives);
        }
    }).catch(function (err) {
        uiUtil.systemAlert(uiUtil.fileAccessErrorMessage(err), 'Error!');
    });
}

/**
 * Processes the files of a folder that was picked with the legacy folder picker, or dropped on the app in a browser
 * that supports that picker but not the File System Access API (e.g. Firefox). Discards any file below the top level
 * of the folder, stores the rest for the archive list to read, notes the folder if the browser gave us a path for it,
 * populates the list of archives (which shows only the first part of any split archive), and loads the archive the
 * app is waiting for, if there is one
 *
 * @param {Array<File>} filesArray The files in the picked or dropped folder
 */
function scanLegacyFolderforArchives (filesArray) {
    // A folder supersedes any file picked or dropped before it. selectArchive() searches archiveFilesLegacy.files by
    // name before it consults the folder, so a stale file of the same name would be loaded in place of the folder's
    // own copy of that archive, or a stale part in place of a whole split archive (the picker is read only in some
    // browsers, hence the try ... catch)
    try {
        archiveFilesLegacy.value = '';
    } catch (err) {
        console.warn('Unable to clear the legacy file picker', err);
    }
    // Remember that the archive list came from a folder, so that a reload reopens the folder picker rather than the
    // single-file picker: a dropped folder has no path to record in params.pickedFolder [kiwix-js-pwa #1030]
    params.archiveListFromFolder = true;
    settingsStore.setItem('archiveListFromFolder', true, Infinity);
    // The folder picker returns every file below the picked folder, but the app matches archives by name alone (see
    // processDirectoryOfFiles), so two archives of the same name in different subfolders would be indistinguishable,
    // and the parts of a split archive could be gathered from more than one of them. The File System Access API lists
    // only the picked folder's own entries, so we discard anything deeper here too [kiwix-js-pwa #1029]
    filesArray = filesArray.filter(function (file) {
        // Chromium below 72 does not return the full relative path, and the files of a dropped folder have none at
        // all (they are already limited to the folder's top level), so with no path to test we must keep the file
        return (file.webkitRelativePath || '').split('/').length < 3;
    });
    legacyFolderFiles = filesArray;
    // Supports reading in NWJS/Electron frameworks that have a path property on the File object. Note that the files
    // of a dropped folder have neither a path nor a webkitRelativePath, so there is no folder for us to store
    var firstFile = filesArray[0] || {};
    var path = firstFile.path ? firstFile.path : firstFile.webkitRelativePath || '';
    params.pickedFile = null;
    var oldDir = params.pickedFolder;
    params.pickedFolder = path.replace(/[^\\/]*$/, '');
    // If we're picking a different directroy, don't look for the previously picked file in it
    if (params.pickedFolder !== oldDir) {
        params.storedFile = null;
        params.storedFilePath = null;
    }
    settingsStore.setItem('pickedFolder', params.pickedFolder, Infinity);
    if (document.getElementById('archiveList').options.length === 0) {
        params.storedFile = null;
    }
    processFilesArray(filesArray);
    var selected = '';
    if (appstate.waitForFileSelect) {
        selected = appstate.waitForFileSelect;
        appstate.waitForFileSelect = null;
        // Select the selected file in the dropdown list of archives
        document.getElementById('archiveList').value = selected;
        console.debug('Files are set, attempting to select ' + selected);
    }
    if (selected) setLocalArchiveFromArchiveList(selected);
}

function scanNodeFolderforArchives (folder, callback) {
    // var stackTrace = Error().stack;
    // console.debug('Stack trace: ' + stackTrace);
    if (folder) {
        window.fs.readdir(folder, function (err, files) {
            if (err) console.error('There was an error reading files in the folder: ' + err.message, err);
            else {
                params.pickedFolder = folder;
                settingsStore.setItem('pickedFolder', params.pickedFolder, Infinity);
                params.pickedFile = '';
                processFilesArray(files, callback);
            }
        });
    } else {
        // The picker was dismissed with no selected file
        console.log('User closed folder picker without picking a file');
    }
}

function scanUWPFolderforArchives (folder) {
    if (folder) {
        // Application now has read/write access to all contents in the picked folder (including sub-folder contents)
        // Cache folder so the contents can be accessed at a later time
        Windows.Storage.AccessCache.StorageApplicationPermissions.futureAccessList.addOrReplace(params.falFolderToken, folder);
        params.pickedFolder = folder;
        // Query the folder.
        var query = folder.createFileQuery();
        query.getFilesAsync().done(function (files) {
            processFilesArray(files, function (resolvedFiles) {
                // If there is only one file in the folder, we should load it
                if ((resolvedFiles.length === 1 || params.storedFile) && !params.rescan) {
                    var fileToLoad = params.storedFile || resolvedFiles[0].name;
                    setLocalArchiveFromArchiveList(fileToLoad);
                }
            });
        });
    } else {
        // The picker was dismissed with no selected file
        console.log('User closed folder picker without picking a file');
    }
}

function processFilesArray (files, callback) {
    // Display file list
    var archiveDisplay = document.getElementById('chooseArchiveFromLocalStorage');
    if (files) {
        var archiveList = [];
        files.forEach(function (file) {
            if (/\.zim(aa)?$/i.test(file.fileType) || /\.zim(aa)?$/i.test(file) || /\.zim(aa)?$/i.test(file.name)) {
                archiveList.push(file.name || file);
            }
        });
        if (archiveList.length) {
            document.getElementById('noZIMFound').style.display = 'none';
            populateDropDownListOfArchives(archiveList, true);
            if (callback) callback(files, archiveList);
            return;
        }
    }
    archiveDisplay.style.display = 'block';
    document.getElementById('noZIMFound').style.display = 'block';
    document.getElementById('archiveList').options.length = 0;
    document.getElementById('archiveList').size = 0;
    document.getElementById('archiveNumber').innerHTML = '<b>0</b> Archives found in local storage (tap "Select storage" to select an archive location)';
    if (/UWP/.test(params.appType)) Windows.Storage.AccessCache.StorageApplicationPermissions.futureAccessList.remove(params.falFolderToken);
}

/**
 * Sets the local archive from an array of File objects
 * @param {Array<File>} files An array of File objects
 * @param {Boolean} fromArchiveList Indicates that the file was picked from the archive list, so don't re-populate list
 * @returns A callback function that resolves when the archive is loaded
 */
function setLocalArchiveFromFileList (files, fromArchiveList) {
    if (!files.length) {
        if (document.getElementById('configuration').style.display == 'none') {
            document.getElementById('btnConfigure').click();
        }
        displayFileSelect();
        return;
    }
    // Check for usable file types
    var firstSplitFileIndex = null;
    var storedFileIndex = null;
    var fileNames = [];
    for (var i = files.length; i--;) {
        // DEV: you can support other file types by adding (e.g.) '|dat|idx' after 'zim\w{0,2}'
        if (!/\.(?:zim\w{0,2})$/i.test(files[i].name)) {
            uiUtil.systemAlert('One or more files does not appear to be a ZIM file!');
            return;
        }
        // Add file names to array
        if (/\.zim(aa)?$/i.test(files[i].name)) fileNames.push(files[i].name);
        // Note the index of any .zimaa file
        firstSplitFileIndex = /\.zimaa$/i.test(files[i].name) ? i : firstSplitFileIndex;
        // Note the index of the stored file
        storedFileIndex = files[i].name === params.storedFile ? i : storedFileIndex;
        // Allow reading with electron if we have the path info
        if (typeof window.fs !== 'undefined' && files[i].path) {
            files[i].readMode = 'electron';
            console.log('File path is: ' + files[i].path);
            if (files.length === 1 || ~firstSplitFileIndex) {
                params.pickedFile = files[i].path;
                settingsStore.setItem('pickedFile', params.pickedFile, Infinity);
            }
        }
    }
    var noZIMFound = document.getElementById('noZIMFound');
    if (fileNames.length) {
        noZIMFound.style.display = 'none';
    } else {
        noZIMFound.style.display = '';
    }
    // If there was only one file chosen (or set of split ZIMs, but we only store zimaa), select it
    if (fileNames.length === 1 || firstSplitFileIndex !== null) storedFileIndex = firstSplitFileIndex || 0;
    // Populate the list of archives with the newly selected file(s)
    if (!fromArchiveList) populateDropDownListOfArchives(fileNames, true);
    // Check that user hasn't picked just part of split ZIM
    if (fileNames.length === 1 && firstSplitFileIndex && files.length === 1) {
        return uiUtil.systemAlert('<p>You have picked only part of a split archive!</p><p>Please select its folder in Config, ' +
            'or drag and drop <b>all</b> of its parts into Config.</p>').then(function () {
                if (document.getElementById('configuration').style.display === 'none') {
                    document.getElementById('btnConfigure').click();
                }
                displayFileSelect();
            }
        );
    }
    // If a picked file name is already in the archive list, try to select it in the list
    if (archiveList && files[storedFileIndex]) {
        archiveList.value = files[storedFileIndex].name;
    }
    // We should not proceed if there is no selected archive
    if (!archiveList.value) {
        return;
    }
    // If we only picked one archive, display it
    if (fileNames.length === 1) {
        params.rescan = false;
    }
    // If the number of files is greater than one and the user hasn't selected a split archive, then set files to the selected file index
    if (files.length > 1 && firstSplitFileIndex === null) {
        files = [files[storedFileIndex]];
    }
    // Show the spinner
    uiUtil.pollSpinner('Loading archive ' + files[0].name + '...', true);
    // TODO: Turn this into a Promise
    zimArchiveLoader.loadArchiveFromFiles(files, archiveReadyCallback, function (message, label) {
        // callbackError which is called in case of an error
        uiUtil.clearSpinner();
        uiUtil.systemAlert(message, label);
    });
}

/**
 * Verifies the given archive and switches contentInjectionMode accourdingly
 * Code to undertake the verification adapted from kiwix/kiwix-js #1192 kindly authored by @Greeshmanth1909
 *
 * @param {Object} archive The archive that needs verification
 *
 */
function verifyLoadedArchive (archive) {
    return uiUtil.systemAlert('<p><b>Is this ZIM archive from a trusted source?</b> If in doubt, we strongly recommend you open it in Restricted mode.</p><p style="border: 1px solid;padding:5px;">' +
      'Name:&nbsp;<b>' + archive.file.name + '</b><br />' +
      'Creator:&nbsp;<b>' + archive.creator + '</b><br />' +
      'Publisher:&nbsp;<b>' + archive.publisher + '</b><br />' +
      'Scraper:&nbsp;<b>' + archive.scraper + '</b><br />' +
      '</p><p><b><i>Warning: above data can easily be spoofed!</i></b></p>' +
      '</p><p><i>If you mark the file as trusted, this alert will not show again.</i> (Security checks can be disabled in Expert Settings.)</p>',
    'Security alert!', true, 'Open in Restricted mode', 'Trust source').then(response => {
        if (response) {
            params.contentInjectionMode = 'serviceworker';
            var trustedZimFiles = settingsStore.getItem('trustedZimFiles');
            var updatedTrustedZimFiles = trustedZimFiles + archive.file.name + '|';
            settingsStore.setItem('trustedZimFiles', updatedTrustedZimFiles, Infinity);
            // Change radio buttons accordingly
            document.getElementById('serviceworkerModeRadio').checked = true;
        } else {
            // Switch to Restricted mode
            params.contentInjectionMode = 'jquery';
            document.getElementById('jQueryModeRadio').checked = true;
        }
    });
}

/**
 * Functions to be run immediately after the archive is loaded
 *
 * @param {ZIMArchive} archive The ZIM archive
 */
function archiveReadyCallback (archive) {
    appstate.selectedArchive = archive;
    // A blob cache significantly speeds up the loading of CSS files
    appstate.selectedArchive.cssBlobCache = new Map();
    // As a new ZIM only opens in the iframe, we need to reset the pointers in case they were changed
    articleContainer = document.getElementById('articleContent');
    articleContainer.kiwixType = 'iframe';
    articleWindow = articleContainer.contentWindow;
    uiUtil.clearSpinner();
    // Use the list of recently visited articles that belongs to this archive
    articleHistory.setArchive(archive.file.name);
    // When a new ZIM is loaded, we turn this flag to null, so that we don't get false positive attempts to use the Worker
    // It will be defined as false or true when the first article is loaded
    appstate.isReplayWorkerAvailable = null;
    // Restore the libzim reader if the app turned it off for the previous archive (see handleUnsupportedReplayWorker).
    // DEV: This must not happen before the new archive is ready, because params.useLibzim routes the requests of whichever
    // archive is selected, and the previous one remains selected while this one is loading, or if it fails to load
    if (appstate.libzimSuspended) {
        params.useLibzim = true;
        appstate.libzimSuspended = false;
    }
    // Restore the user's own content injection mode when opening a new archive, in case the app switched to
    // Restricted mode for the previous one (it does that for a historical ZIM, and when the user declines the
    // trust prompt, in both cases by changing params only, so the Store still holds their real choice).
    // DEV: This has to run before anything below reads the mode, or the archive that follows such a switch would
    // silently skip the Service Worker initialization and the mode-dependent defaults [kiwix-js-pwa #929]
    // If the Service Worker failed to take control in this session, we have to stay in Restricted mode
    if (params.contentInjectionMode === 'jquery' && !appstate.preventAutoReboot) {
        var storedContentInjectionMode = settingsStore.getItem('contentInjectionMode');
        // NB there was formerly a 'serviceworkerlocal' case here, copied from upstream kiwix-js, but this app has
        // no such mode and no serviceworkerLocalModeRadio element, so that branch could only ever have thrown on a
        // null element. An unrecognized or missing stored value is ignored rather than assigned, which would leave
        // the mode in a state the app's own UI cannot represent (see params.contentInjectionMode in init.js)
        if (/^(?:jquery|serviceworker)$/.test(storedContentInjectionMode)) {
            params.contentInjectionMode = storedContentInjectionMode;
            // Change the radio buttons accordingly
            if (storedContentInjectionMode === 'serviceworker') document.getElementById('serviceworkerModeRadio').checked = true;
        }
    }
    // Initialize the Service Worker
    if (params.contentInjectionMode === 'serviceworker') {
        initServiceWorkerMessaging();
    }
    // Ensure that the new ZIM output is initially sent to the iframe (e.g. if the last article was loaded in a window)
    // (this only affects Restricted mode)
    appstate.target = 'iframe';
    appstate.wikimediaZimLoaded = /wikipedia|wikivoyage|mdwiki|wiktionary/i.test(archive.file.name);
    appstate.zimThemeType = 'desktop';
    appstate.pureMode = false;
    appstate.legacyModeSwitched = false;
    // Reset params.assetsCache in case it was changed below
    params.assetsCache = cache.assetsCacheAllowed();
    params.imageDisplayMode = params.imageDisplay ? 'progressive' : 'manual';
    // These ZIM types have so much dynamic content that we have to allow all images
    if (/gutenberg|phet|(?:^|_)ted_/i.test(archive.file.name) ||
      // params.isLandingPage ||
      /kolibri/i.test(archive.creator) ||
      archive.zimType !== 'open') {
        if (params.imageDisplay) params.imageDisplayMode = 'all';
        if (params.zimType !== 'zimit') {
            // For some archive types (zimit2, Gutenberg, PhET, Kolibri at least), we have to get out of the way and allow the Service Worker
            // to act as a transparent passthrough (this key will be read in the handleMessageChannelMessage function)
            console.debug('*** Activating pureMode for ZIM: ' + archive.file.name + ' ***');
            appstate.pureMode = true;
        }
        // Turn off the assetsCache for now in Restricted mode
        // @TODO: Check why it works better with it off for Zimit archives in Restricted mode!
        if (/zimit/.test(archive.zimType)) {
            // NB params.appCache is included so that this override cannot re-enable the cache under Developer
            // Mode, which would silently defeat it on opening a Zimit archive [kiwix-js-pwa #926]
            params.assetsCache = params.appCache && params.contentInjectionMode !== 'jquery';
        }
    }
    if (params.contentInjectionMode === 'serviceworker') {
        // Start every archive from the theme that the user chose, which is the stored one: the Zimit override below changes
        // params.cssTheme only in memory, so it must not carry over to the next archive, whatever its type [kiwix-js-pwa #797]
        params.cssTheme = settingsStore.getItem('cssTheme') || 'light';
        document.getElementById('cssWikiDarkThemeDarkReaderCheck').checked = params.cssTheme === 'darkReader';
        if (!appstate.wikimediaZimLoaded) {
            if (params.manipulateImages) document.getElementById('manipulateImagesCheck').click();
            if (settingsStore.getItem('displayHiddenBlockeElements') === 'auto') params.displayHiddenBlockElements = false;
            if (params.allowHTMLExtraction) document.getElementById('allowHTMLExtractionCheck').click();
            // Set defaults that allow for greatest compabitibility with Zimit ZIM types
            if (/zimit/.test(params.zimType)) {
                var determinedTheme = params.cssTheme == 'auto' ? cssUIThemeGetOrSet('auto', true) : params.cssTheme;
                // Originally we only selected darkReader if auto had been selected, but this is confusing, so
                // we now always select it if the theme is dark and the ZIM type is zimit (1 or 2)
                // if (params.cssTheme === 'auto' && determinedTheme !== 'light' && !/UWP/.test(params.appType)) {
                if (determinedTheme !== 'light' && !/UWP/.test(params.appType)) {
                    params.cssTheme = 'darkReader';
                    document.getElementById('cssWikiDarkThemeDarkReaderCheck').checked = true;
                }
                if (!params.windowOpener) {
                    params.noWarning = true;
                    document.getElementById('tabOpenerCheck').click();
                    params.noWarning = false;
                }
            }
        } else {
            params.noWarning = true;
            // if (!params.manipulateImages) document.getElementById('manipulateImagesCheck').click();
            if (settingsStore.getItem('displayHiddenBlockeElements') === 'auto') params.displayHiddenBlockElements = 'auto';
            params.noWarning = false;
        }
    }
    // The archive is set : go back to home page to start searching
    params.storedFile = archive.file._files[0].name;
    params.storedFilePath = archive.file._files[0].path ? archive.file._files[0].path : '';
    settingsStore.setItem('lastSelectedArchive', params.storedFile, Infinity);
    settingsStore.setItem('lastSelectedArchivePath', params.storedFilePath, Infinity);
    if (!~params.lastPageVisit.indexOf(params.storedFile.replace(/\.zim(\w\w)?$/, ''))) {
        // The archive has changed, so we must blank the last page
        params.lastPageVisit = '';
        params.lastPageHTML = '';
    }
    // If we have dragged and dropped files into an Electron app, we should have access to the path, so we should store it
    if (appstate.filesDropped) {
        // Always clear the flag on the load that follows the drop: a file dropped without a
        // path (e.g. one loaded through a File System Access handle) would otherwise leave it
        // set, and every subsequent archive loaded from the archive list with a path would then
        // wrongly enter the block below, collapsing the list and voiding the picked folder
        appstate.filesDropped = false;
        if (params.storedFilePath) {
            params.pickedFolder = null;
            params.pickedFile = params.storedFilePath;
            settingsStore.setItem('pickedFolder', '', Infinity);
            settingsStore.setItem('pickedFile', params.pickedFile, Infinity);
            populateDropDownListOfArchives([params.storedFile], true);
            settingsStore.setItem('listOfArchives', encodeURI(params.storedFile), Infinity);
            // We have to remove the file handle to prevent it from launching next time
            cache.idxDB('delete', 'pickedFSHandle', function () {
                console.debug('File handle deleted');
            });
        }
    }
    var reloadLink = document.getElementById('reloadPackagedArchive');
    if (reloadLink) {
        if (params.packagedFile != params.storedFile) {
            reloadLink.style.display = 'inline';
            reloadLink.removeEventListener('click', loadPackagedArchive);
            reloadLink.addEventListener('click', loadPackagedArchive);
            document.getElementById('usage').style.display = 'none';
        } else {
            reloadLink.style.display = 'none';
            currentArchive.style.display = 'none';
            document.getElementById('usage').style.display = 'inline';
        }
    }
    // This ensures the correct icon is set for the newly loaded archive
    cssUIThemeGetOrSet(params.cssUITheme);
    var displayArchive = function () {
        if (params.rescan) {
            document.getElementById('btnConfigure').click();
            setTimeout(function () {
                document.getElementById('btnConfigure').click();
                params.rescan = false;
            }, 100);
        } else {
            if (typeof Windows === 'undefined' && typeof window.showOpenFilePicker !== 'function' && !params.useOPFS && !window.dialog) {
                document.getElementById('instructions').style.display = 'none';
            } else {
                document.getElementById('openLocalFiles').style.display = 'none';
                document.getElementById('rescanStorage').style.display = 'block';
            }
            document.getElementById('usage').style.display = 'none';
            if (~params.lastPageVisit.indexOf(params.storedFile.replace(/\.zim(\w\w)?$/, ''))) {
                var lastPage = params.lastPageVisit.replace(/@kiwixKey@.+/, '');
                goToArticle(lastPage);
            } else {
                document.getElementById('btnHome').click();
            }
        }
    };
    if (settingsStore.getItem('trustedZimFiles') === null) {
        settingsStore.setItem('trustedZimFiles', '', Infinity);
    }
    if (params.sourceVerification && window.location.protocol !== 'ms-appx-web:' && /^serviceworker/.test(params.contentInjectionMode)) {
        // Check if source of the zim file can be trusted and that it is not a packaged archive
        if (!settingsStore.getItem('trustedZimFiles').includes(archive.file.name) && archive.file._files[0].name !== params.packagedFile &&
          // And it's not an Electron-accessed file inside the app's package
          !(window.electronAPI && archive.file._files[0].path && archive.file._files[0].path.indexOf(electronAPI.__dirname.replace(/[\\/]+(?:app\.asar)?$/, '') + '/' + params.archivePath) === 0)) {
            verifyLoadedArchive(archive).then(function () {
                displayArchive();
            });
            return;
        }
    }
    displayArchive();
}

function loadPackagedArchive () {
    // Reload any ZIM files in local storage (whcih the user can't otherwise select with the filepicker)

    // Reset params.packagedFile to its original value, in case we manipulated it previously
    params.packagedFile = params.originalPackagedFile;
    params.pickedFile = '';
    settingsStore.removeItem('pickedFolder');
    if (params.localStorage) {
        params.pickedFolder = params.localStorage;
        params.storedFile = params.packagedFile || '';
        scanUWPFolderforArchives(params.localStorage);
    } else if (typeof window.fs !== 'undefined') {
        // We're in an Electron packaged app
        settingsStore.removeItem('lastSelectedArchive');
        settingsStore.removeItem('lastSelectedArchivePath');
        params.lastPageVisit = '';
        if (params.packagedFile && params.storedFile !== params.packagedFile) {
            // If we're in an AppImage package and the storedFilePath points to the packaged archive, then the storedFilePath will be invalid,
            // because a new path is established each time the image's filesystem is mounted. So we reset to default.
            var archiveFilePrefix = params.storedFilePath;
            // If the app is packed inside an asar archive, or is Electron running from localhost, we need to alter the archivePath to point outside the asar directory
            if (window.electronAPI && window.electronAPI.__dirname) {
                archiveFilePrefix = electronAPI.__dirname.replace(/[/\\]app\.asar/, '');
            }
            var archiveDirectory = archiveFilePrefix + '/' + params.archivePath + '/' + params.packagedFile;
            if (~params.storedFilePath.indexOf(archiveFilePrefix)) {
                params.storedFilePath = archiveFilePrefix;
            }
            archiveDirectory = archiveDirectory.replace(/[\\/][^\\/]+$/, '');
            readNodeDirectoryAndCreateNodeFileObjects(archiveDirectory, params.packagedFile).then(function (fileset) {
                var fileObjects = fileset[0], fileNames = fileset[1];
                // params.pickedFile = params.packagedFile;
                params.pickedFolder = params.archivePath;
                settingsStore.setItem('pickedFolder', params.pickedFolder, Infinity);
                params.storedFile = params.packagedFile;
                setLocalArchiveFromFileList(fileObjects);
                populateDropDownListOfArchives(fileNames, true);
            }).catch(function (err) {
                console.error(err);
            });
            // createFakeFileObjectNode(params.packagedFile, params.archivePath + '/' + params.packagedFile, processFakeFile);
        }
    }
}

/**
 * Sets the localArchive from the File selects populated by user
 */
function setLocalArchiveFromFileSelect () {
    setLocalArchiveFromFileList(archiveFilesLegacy.files);
    params.rescan = false;
}
/**
 * Sets the localArchive from the directory selected by user
 */
function setLocalArchiveFromDirSelect () {
    setLocalArchiveFromFileList(legacyFolderFiles);
    params.rescan = false;
}

/**
 * Creates a fake file object from the given filename and filepath. This can only be used if the app is running
 * in the Electron framework.
 *
 * @param {String} filename The name of the file to be represented
 * @param {String} filepath The path of the file to be represented
 * @param {Function} callback The function to call back with the constructed file
 */
function createFakeFileObjectNode (filename, filepath, callback) {
    var file = {};
    // For Electron, we need to set an absolute filepath in case the file was launched from a shortcut (and if it's not already absolute)
    if (filepath === params.archivePath + '/' + filename && /^file:/i.test(window.location.protocol)) {
        filepath = decodeURIComponent(window.location.href.replace(/www\/[^/?#]+(?:[?#].*)?$/, '') + filepath);
    }
    // DEV if you get pesky Electron error 'The "path" argument must be one of type string, Buffer, or URL', try commenting below
    // if (/^file:/i.test(filepath)) filepath = new URL(filepath);
    // and uncomment comment line below (seems to depend on node and fs versions) - this line conditionally turns the URL into a filepath string for Windows only
    filepath = /^file:\/+\w:[/\\]/i.test(filepath) ? filepath.replace(/^file:\/+/i, '') : filepath.replace(/^file:\/\//i, '');
    // Remove any drive letter (incompatible with Emscripten NODERAWFS)
    // filepath = filepath.replace(/^\w:/, '');
    file.name = filename;
    file.path = filepath;
    file.readMode = 'electron';
    // Get file size
    window.fs.stat(file.path, function (err, stats) {
        if (err) {
            file.size = null;
            console.error('File cannot be found!', err);
            uiUtil.systemAlert('The archive you are attempting to load (' + util.escapeHtml(file.path) + ') cannot be found. Perhaps it has moved?');
            document.getElementById('btnConfigure').click();
        } else {
            file.size = stats.size;
            console.log('Stored file size is: ' + file.size);
        }
        callback([file]);
    });
}

/**
 * Reads a directory using the Node File System API and creates a file object or objects for the requested file or split fileset
 * @param {String} folder The directory path to read
 * @param {String|Array} file The file or split file array to match in the folder (only file[0] will be tested if it is an array)
 * @returns {Promise<Array>} A Promise for the Array of files matching the requested file
 */
function readNodeDirectoryAndCreateNodeFileObjects (folder, file) {
    return new Promise(function (resolve, reject) {
        var selectedFileSet = [], selectedFileNamesSet = [];
        var count = 0;
        var fileHandle = typeof file === 'string' ? file : file[0];
        // Electron may need to handle the path differently
        if (folder === params.archivePath && /^file:/i.test(window.location.protocol)) {
            folder = decodeURIComponent(window.location.href.replace(/www\/[^/?#]+(?:[?#].*)?$/, '') + folder);
        }
        // Check for a Windows-style path and process accordingly to create absolute path appropriate to fs
        folder = /^file:\/+\w:[/\\]/i.test(folder) ? folder.replace(/^file:\/+/i, '') : folder.replace(/^file:\/\//i, '');
        window.fs.readdir(folder, function (err, fileNames) {
            if (err) {
                reject(err);
            } else if (fileNames) {
                // Deal with split archives
                if (/\.zim\w{0,2}$/i.test(fileHandle)) {
                    for (var i = 0; i < fileNames.length; i++) {
                        // Filter filenames so we only get zim or zimaa
                        if (/\.zim(aa)?$/i.test(fileNames[i])) {
                            selectedFileNamesSet.push(fileNames[i]);
                        }
                        if (util.isPartOfArchive(fileHandle, fileNames[i])) {
                            count++;
                            // This gets a pseudo File object from a file handle
                            createFakeFileObjectNode(fileNames[i], folder + '/' + fileNames[i], function (file) {
                                selectedFileSet.push(file[0]);
                                if (count === selectedFileSet.length) {
                                    resolve([selectedFileSet, selectedFileNamesSet]);
                                }
                            });
                        }
                    }
                    if (!selectedFileNamesSet.length) {
                        reject(new Error('The requested archive is not in the archive folder ' + folder + '!'));
                    } else if (!count) {
                        // It looks like we don't have a matching file, so we should try to load the first one we found
                        createFakeFileObjectNode(selectedFileNamesSet[0], folder + '/' + selectedFileNamesSet[0], function (file) {
                            selectedFileSet.push(file[0]);
                            resolve([selectedFileSet, selectedFileNamesSet]);
                        });
                    }
                } else {
                    reject(new Error('The requested archive does not appear to be a ZIM file!'));
                }
            } else {
                // Folder was empty...
                // createFakeFileObjectNode(fileHandle, folder + '/' + fileHandle, setLocalArchiveFromFileList);
                reject(new Error('No files were found in the folder!'));
            }
         });
    });
}

// Set up the event listener for return to article links
var returnDivs = document.getElementsByClassName('returntoArticle');
for (i = 0; i < returnDivs.length; i++) {
    returnDivs[i].addEventListener('click', function () {
        setTab();
    });
}

/**
 * Reads a remote archive with given URL, and returns the response in a Promise.
 * This function is used by setRemoteArchives below, for UI tests
 *
 * @param {String} url The URL of the archive to read
 * @returns {Promise<Blob>} A promise for the requested file (blob)
 */
function readRemoteArchive (url) {
    return new Promise(function (resolve, reject) {
        var request = new XMLHttpRequest();
        request.open('GET', url);
        request.responseType = 'blob';
        request.onreadystatechange = function () {
            if (request.readyState === XMLHttpRequest.DONE) {
                if (request.status >= 200 && request.status < 300 || request.status === 0) {
                    // Hack to make this look similar to a file
                    request.response.name = url;
                    resolve(request.response);
                } else {
                    reject(new Error('HTTP status ' + request.status + ' when reading ' + url));
                }
            }
        };
        request.onabort = request.onerror = reject;
        request.send();
    });
}

/**
 * This is used in the testing interface to inject remote archives
 * @returns {Promise<Array>} A Promise for an array of archives
 */
window.setRemoteArchives = function () {
    var readRequests = [];
    Array.prototype.slice.call(arguments).forEach(function (arg) {
        readRequests.push(readRemoteArchive(arg));
    });
    return Promise.all(readRequests).then(function (arrayOfArchives) {
        setLocalArchiveFromFileList(arrayOfArchives);
    }).catch(function (e) {
        console.error('Unable to load remote archive(s)', e);
    });
};

/**
 * Handle key input in the prefix input zone
 * @param {Event} evt The event data to handle
 */
function onKeyUpPrefix (evt) {
    // Use a timeout, so that very quick typing does not cause a lot of overhead
    // It is also necessary for the words suggestions to work inside Firefox OS
    if (window.timeoutKeyUpPrefix) {
        window.clearTimeout(window.timeoutKeyUpPrefix);
    }
    window.timeoutKeyUpPrefix = window.setTimeout(function () {
        // Don't process anything if it's the same prefix as recently entered (this prevents searching
        // if user is simply using arrow key to correct something typed).
        if (!/^\s/.test(prefix.value) && prefix.value === appstate.tempPrefix) return;
        if (prefix.value && prefix.value.length > 0) {
            appstate.tempPrefix = prefix.value;
            document.getElementById('searchArticles').click();
        } else if (prefix.value === '' && document.activeElement === prefix && isArticleHistoryOn() && articleHistory.getEntries().length) {
            // History is on and the user has deleted the search text, so we cancel any search and show the recently visited articles instead.
            // With history off, or with nothing to show, the search results stay available until a new search is started
            appstate.tempPrefix = '';
            appstate.search.status = 'cancelled';
            appstate.search.prefix = '';
            uiUtil.clearSpinner();
            showArticleHistory();
        }
    }, 1000);
}

// On Apple platforms, Option+Left/Right move the caret by a word in text fields, so they must not navigate there
var isApplePlatform = /mac|iphone|ipad|ipod/i.test(navigator.userAgentData && navigator.userAgentData.platform || navigator.platform || '');

// Listen to keyboard events for navigation, search, and print
function listenForKeyboardEvents (controlWindow) {
    // We may have a replay_iframe inside articleWindow if we are using the ReplayWorker
    if (appstate.isReplayWorkerAvailable) {
        var replayIframe = articleWindow.document.getElementById('replay_iframe');
        if (replayIframe) {
            controlWindow = replayIframe.contentWindow;
        }
    }

    // Single keyup listener for all keyup events
    var keyupListener = function (e) {
        // Alt-F (and Alt-Shift-F) for search in article, also patches Ctrl-F and Ctrl-Shift-F for apps that do not have access to browser search
        if ((e.ctrlKey || e.altKey || e.metaKey) && e.key.toLowerCase() === 'f') {
            e.stopPropagation();
            document.getElementById('findText').click();
        }
        // Ctrl-L / Alt-D / Cmd-L for search bar (address bar analogy) - only fires if browser doesn't handle it (e.g., in PWA/Electron mode)
        if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') || (e.altKey && e.key.toLowerCase() === 'd')) {
            if (!/(input|textarea)/i.test(e.target.tagName)) {
                e.stopPropagation();
                uiUtil.showSlidingUIElements();
                prefix.focus();
                prefix.setSelectionRange(prefix.value.length, prefix.value.length);
            }
        }
    };

    // Single keydown listener for all keydown events
    var keydownListener = function (e) {
        // Navigation: Ctrl/Alt/Cmd-Left for back, Ctrl/Alt/Cmd-Right for forward. We click the in-app buttons, which
        // traverse the top-level window's history. In Restricted mode, the history entries belong to the top-level
        // window, and the sandboxed article iframe is not allowed to traverse them, so articleWindow.history.back()
        // would be silently ignored there
        var historyShortcut = uiUtil.getHistoryShortcut(e, isApplePlatform);
        if (historyShortcut) {
            e.preventDefault();
            e.stopPropagation();
            document.getElementById(historyShortcut === 'back' ? 'btnBack' : 'btnForward').click();
            return;
        }
        // Ctrl-P to patch printing support, so iframe gets printed
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
            e.preventDefault();
            e.stopPropagation();
            printIntercept();
        }
        // Focus the prefix if user types a / (but not in an input or other selectable field)
        if (e.key == '/' && !e.ctrlKey && !e.metaKey && !/(input|textarea|select)/i.test(e.target.tagName) &&
        !e.target.isContentEditable && e.target.getAttribute('role') !== 'textbox') {
            e.preventDefault();
            e.stopPropagation();
            uiUtil.showSlidingUIElements();
            prefix.focus();
            prefix.setSelectionRange(prefix.value.length, prefix.value.length);
        }
        // Ctrl-K / Cmd-K for search bar (modern app convention)
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !/(input|textarea)/i.test(e.target.tagName)) {
            e.preventDefault();
            e.stopPropagation();
            uiUtil.showSlidingUIElements();
            prefix.focus();
            prefix.setSelectionRange(prefix.value.length, prefix.value.length);
        }
        // Home key for search bar (semantic "start here")
        if (e.key === 'Home' && !e.ctrlKey && !e.metaKey && !/(input|textarea|select)/i.test(e.target.tagName) &&
        !e.target.isContentEditable && e.target.getAttribute('role') !== 'textbox') {
            e.preventDefault();
            e.stopPropagation();
            uiUtil.showSlidingUIElements();
            prefix.focus();
            prefix.setSelectionRange(prefix.value.length, prefix.value.length);
        }
    };

    // Remove any existing listeners before adding new ones to prevent duplicates
    controlWindow.removeEventListener('keyup', keyupListener);
    controlWindow.removeEventListener('keydown', keydownListener, true);

    // Add the listeners
    controlWindow.addEventListener('keyup', keyupListener);
    controlWindow.addEventListener('keydown', keydownListener, true);
}

/**
 * Search the index for DirEntries with title that start with the given prefix (implemented
 * with a binary search inside the index file)
 * @param {String} prefix The string that must appear at the start of any title searched for
 * @param {Boolean} searchTitleIndex If true, the search will only be done in the title index, otherwise with fulltext index as well
 * @param {Number} size The number of results to return (default is params.maxSearchResultsSize)
 */
function searchDirEntriesFromPrefix (prefix, searchTitleIndex, size) {
    if (appstate.selectedArchive !== null && appstate.selectedArchive.isReady()) {
        // Cancel the old search (zimArchive search object will receive this change)
        appstate.search.status = 'cancelled';
        // Initiate a new search object and point appstate.search to it (the zimArchive search object will continue to point to the old object)
        appstate.search = { prefix: prefix, status: 'init', type: '', size: size || params.maxSearchResultsSize, searchTitleIndex: searchTitleIndex || false };
        uiUtil.hideActiveContentWarning();
        if (!prefix || /^\s/.test(prefix)) {
            var sel = prefix ? prefix.replace(/^\s(.*)/, '$1') : '';
            if (sel.length) {
                sel = sel.replace(/^(.)(.*)/, function (p0, p1, p2) {
                    return p1.toUpperCase() + p2;
                });
            }
            showZIMIndex(null, sel);
        } else {
            appstate.selectedArchive.findDirEntriesWithPrefix(appstate.search, populateListOfArticles);
        }
    } else {
        uiUtil.clearSpinner();
        // We have to remove the focus from the search field,
        // so that the keyboard does not stay above the message
        document.getElementById('searchArticles').focus();
        uiUtil.systemAlert('Archive not set: please select an archive!');
        document.getElementById('btnConfigure').click();
    }
}
/**
 * Extracts and displays in htmlArticle the first params.maxSearchResultsSize articles beginning with start
 * @param {String} start Optional index number to begin the list with
 * @param {String} search Optional search prefix from which to start an alphabetical search
 */
function showZIMIndex (start, search) {
    var searchUrlIndex = /^[-ABCHIJMUVWX]?\//.test(search);
    // If we're searching by title index number (other than 0 or null), we should ignore any prefix
    if (isNaN(start)) {
        search = search || '';
    } else {
        search = start > 0 ? '' : search;
    }
    appstate.search = { prefix: search, state: '', searchUrlIndex: searchUrlIndex, size: params.maxSearchResultsSize, window: params.maxSearchResultsSize };
    if (appstate.selectedArchive !== null && appstate.selectedArchive.isReady()) {
        appstate.selectedArchive.findDirEntriesWithPrefixCaseSensitive(search, appstate.search, function (dirEntryArray, nextStart) {
            var docBody = document.getElementById('mymodalVariableContent');
            var newHtml = '';
            for (var i = 0; i < dirEntryArray.length; i++) {
                var dirEntry = dirEntryArray[i];
                // NB Ensure you use double quotes for HTML attributes below - see comment in populateListOfArticles
                newHtml += '\n<a  class="list-group-item" href="#" dirEntryId="' + encodeURIComponent(dirEntry.toStringId()) +
                    '" role="option">' + (appstate.search.searchUrlIndex ? dirEntry.namespace + '/' + dirEntry.url : '' + dirEntry.getTitleOrUrl()) + '</a>';
            }
            start = start || 0;
            var back = start ? '<a href="#" data-start="' + (start - params.maxSearchResultsSize) +
                '" class="continueAnchor">&lt;&lt; Previous ' + params.maxSearchResultsSize + '</a>' : '';
            var next = dirEntryArray.length === params.maxSearchResultsSize ? '<a href="#" data-start="' + nextStart +
                '" class="continueAnchor">Next ' + params.maxSearchResultsSize + ' &gt;&gt;</a>' : '';
            var backNext = back ? next ? back + ' | ' + next : back : next;
            // Only construct the ZIM Index if it is not already displayed
            if (document.getElementById('myModal').style.display !== 'block') {
                backNext = '<div class="backNext" style="float:right;">' + backNext + '</div>\n';
                var alphaSelector = [];
                // Set up the alphabetic selector
                var lower = params.alphaChar.charCodeAt();
                var upper = params.omegaChar.charCodeAt();
                if (appstate.search.searchUrlIndex) {
                    lower = '-'.charCodeAt(); upper = 'X'.charCodeAt();
                }
                if (upper <= lower) {
                    alphaSelector.push('<a href="#" class="alphaSelector" data-sel="A">PLEASE SELECT VALID START AND END ALPHABET CHARACTERS IN CONFIGURATION</a>');
                } else {
                    for (i = lower; i <= upper; i++) {
                        var char = String.fromCharCode(i);
                        if (appstate.search.searchUrlIndex) {
                            // In URL search mode, we only show namespaces in alphabet
                            if (!/^[-ABCHIJMUVWX]/.test(char)) continue;
                            char = char + '/';
                        }
                        alphaSelector.push('<a href="#" class="alphaSelector" data-sel="' + char + '">' + char + '</a>');
                    }
                }
                // Add selectors for diacritics, etc. for Roman alphabet
                if (String.fromCharCode(lower) === 'A' && String.fromCharCode(upper) == 'Z') {
                    alphaSelector.push('<a href="#" class="alphaSelector" data-sel="¡">¡¿ÀÑ</a>');
                    alphaSelector.unshift('<a href="#" class="alphaSelector" data-sel="!">!#123</a>');
                    // Add way of selecting a non-Roman alphabet
                    var switchAlphaButton = document.getElementById('extraModalFooterContent');
                    // Don't re-add button and event listeners if they already exist
                    if (!/button/.test(switchAlphaButton.innerHTML)) {
                        switchAlphaButton.innerHTML = '<button class="btn btn-primary" style="float:left;" type="button">Switch to non-Roman alphabet</button>';
                        switchAlphaButton.addEventListener('click', function () {
                            var alphaLabel = document.getElementById('alphaCharTxt').parentNode;
                            var panelBody = util.closest(alphaLabel, '.card-body');
                            if (panelBody && panelBody.style.display === 'none') {
                                var panelHeading = util.getClosestBack(panelBody, function (el) { return /card-header/.test(el.className); });
                                if (panelHeading) panelHeading.click();
                            }
                            alphaLabel.style.borderColor = 'red';
                            alphaLabel.style.borderStyle = 'solid';
                            alphaLabel.addEventListener('mousedown', function () {
                                this.style.borderColor = '';
                                this.style.borderStyle = '';
                            });
                            document.getElementById('mycloseMessage').click();
                            document.getElementById('btnConfigure').click();
                            window.location.href = '#otherSettingsDiv';
                        });
                    }
                }
                // Add diacritics for Greek alphabet
                if (params.alphaChar === 'Α' && params.omegaChar == 'Ω') {
                    alphaSelector.push('<a href="#" class="alphaSelector" data-sel="Ϊ">ΪΫά</a>');
                    alphaSelector.unshift('<a href="#" class="alphaSelector" data-sel="΄">ΆΈΉ</a>');
                }
                var alphaString = '<div style="text-align:center">' + (appstate.search.searchUrlIndex ? 'ZIM Namespaces: ' : '') + '[ ' + alphaSelector.join(' | \n') + ' ]</div>\n';
                docBody.innerHTML = '<div style="font-size:120%;"><br />\n' + alphaString + '<br />' + backNext + '</div>\n' +
                    '<h2>ZIM ' + (appstate.search.searchUrlIndex ? 'URL' : 'Archive') + ' Index</h2>\n' +
                    '<div id="zimDirEntryIndex" class="list-group">' + newHtml + '\n</div>\n' +
                    '<div style="font-size:120%">\n' + backNext + '<br /><br />' + alphaString + '</div>\n';
                alphaSelector = docBody.querySelectorAll('.alphaSelector');
                Array.prototype.slice.call(alphaSelector).forEach(function (selector) {
                    selector.addEventListener('click', function (event) {
                        event.preventDefault();
                        var char = selector.dataset.sel;
                        prefix.value = ' ' + char;
                        showZIMIndex(null, char);
                    });
                });
                uiUtil.clearSpinner();
                document.getElementById('articleListWithHeader').style.display = 'none';
                var modalTheme = document.getElementById('modalTheme');
                modalTheme.classList.remove('dark');
                var determinedTheme = params.cssUITheme == 'auto' ? cssUIThemeGetOrSet('auto', true) : params.cssUITheme;
                if (determinedTheme === 'dark') modalTheme.classList.add('dark');
            } else {
                // If the ZIM Index is already displayed, just update the list of articles
                var zimIndex = document.getElementById('zimDirEntryIndex');
                if (zimIndex) zimIndex.innerHTML = newHtml;
                var backNextBlocks = document.querySelectorAll('.backNext');
                if (backNextBlocks) {
                    Array.prototype.slice.call(backNextBlocks).forEach(function (block) {
                        block.innerHTML = backNext;
                    });
                }
            }
            // This is content that must be changed each time the list of articles changes
            var continueAnchors = docBody.querySelectorAll('.continueAnchor');
            Array.prototype.slice.call(continueAnchors).forEach(function (anchor) {
                anchor.addEventListener('click', function (event) {
                    event.preventDefault();
                    var start = ~~anchor.dataset.start;
                    showZIMIndex(start, (appstate.search.searchUrlIndex ? '/' : ''));
                });
            });
            var indexEntries = docBody.querySelectorAll('.list-group-item');
            Array.prototype.slice.call(indexEntries).forEach(function (index) {
                index.addEventListener('click', function (event) {
                    event.preventDefault();
                    handleTitleClick(event);
                    document.getElementById('mycloseMessage').click();
                });
            });
            if (document.getElementById('myModal').style.display !== 'block') {
                uiUtil.systemAlert(' ', '', null, null, null, null, 'myModal');
            }
        }, start);
    }
}

/**
 * Display the list of articles with the given array of DirEntry
 * @param {Array} dirEntryArray The array of dirEntries returned from the binary search
 * @param {Object} reportingSearch The reporting search object
 */
function populateListOfArticles (dirEntryArray, reportingSearch) {
    // Do not allow cancelled searches to report
    if (reportingSearch.status === 'cancelled') return;
    var stillSearching = appstate.search.status === 'interim';
    var articleListHeaderMessageDiv = document.getElementById('articleListHeaderMessage');
    var nbDirEntry = dirEntryArray ? dirEntryArray.length : 0;

    var message;
    if (stillSearching) {
        message = 'Searching [' + appstate.search.type + ']... found: ' + nbDirEntry + '...' +
        (reportingSearch.scanCount ? ' [scanning ' + reportingSearch.scanCount + ' titles] <a href="#" id="stopScan">stop</a>' : '');
    } else if (nbDirEntry >= reportingSearch.size) {
        message = 'First ' + reportingSearch.size + (reportingSearch.searchUrlIndex ? ' assets' : ' articles') +
        ' found: refine your search.';
    } else if (reportingSearch.status === 'error') {
        message = 'Incorrect search syntax! See <a href="#searchSyntaxError" id="searchSyntaxLink">Search syntax</a> in About!';
    } else {
        message = 'Finished. ' + (nbDirEntry || 'No') + ' articles found' +
        (appstate.search.type === 'basic' ? ': try fewer words for full search.' : '.');
    }
    if (!stillSearching && reportingSearch.scanCount) {
        message += ' [scanned ' + reportingSearch.scanCount + ' titles] ' +
        '<a href="#" id="getMoreResults">[ Get more ]</a>' + (/^fulltext/.test(params.searchProvider)
            ? (appstate.search.searchTitleIndex ? ' <a href="#" id="full">[ full search? ]</a>'
                : ' <a href="#" id="titleOnly">[ title only? ]</a>') : '');
    }

    articleListHeaderMessageDiv.innerHTML = message;

    // Add event listener for stopScan link
    var stopScanElement = document.getElementById('stopScan');
    if (stopScanElement && !stopScanElement.hasAttribute('data-listener-added')) {
        stopScanElement.addEventListener('mousedown', function (e) {
            e.preventDefault();
            appstate.search.status = 'complete';
            populateListOfArticles(dirEntryArray, appstate.search);
        });
        stopScanElement.setAttribute('data-listener-added', 'true');
    }
    // Add event listener for getMoreResults link
    var getMoreResultsElement = document.getElementById('getMoreResults');
    if (getMoreResultsElement && !getMoreResultsElement.hasAttribute('data-listener-added')) {
        getMoreResultsElement.addEventListener('mousedown', function (e) {
            e.preventDefault();
            // Temporarily increase the search window by params.maxSearchResultsSize
            var temporarySearchSize = appstate.search.size + params.maxSearchResultsSize;
            // If title search only, we should pass that to the new search
            var isTitleOnly = appstate.search.searchTitleIndex;
            // Rerun the search with the current prefix
            searchDirEntriesFromPrefix(appstate.search.prefix, isTitleOnly, temporarySearchSize);
        });
        getMoreResultsElement.setAttribute('data-listener-added', 'true');
    }
    // Add event listener for full search link
    var fullSearchElement = document.getElementById('full');
    if (fullSearchElement && !fullSearchElement.hasAttribute('data-listener-added')) {
        fullSearchElement.addEventListener('mousedown', function (e) {
            e.preventDefault();
            // Rerun the search with the current prefix
            searchDirEntriesFromPrefix(appstate.search.prefix, false, appstate.search.size);
        });
        fullSearchElement.setAttribute('data-listener-added', 'true');
    }
    // Add event listener for titleOnly link
    var titleOnlyElement = document.getElementById('titleOnly');
    if (titleOnlyElement && !titleOnlyElement.hasAttribute('data-listener-added')) {
        titleOnlyElement.addEventListener('mousedown', function (e) {
            e.preventDefault();
            // Rerun the search with the current prefix
            searchDirEntriesFromPrefix(appstate.search.prefix, true, appstate.search.size);
        });
        titleOnlyElement.setAttribute('data-listener-added', 'true');
    }

    if (stillSearching && reportingSearch.countReport) return;
    var articleListDiv = document.getElementById('articleList');
    var articleListDivHtml = '';
    var listLength = dirEntryArray.length < reportingSearch.size ? dirEntryArray.length : reportingSearch.size;
    for (var i = 0; i < listLength; i++) {
        var dirEntry = dirEntryArray[i];
        // NB We use encodeURIComponent rather than encodeURI here because we know that any question marks in the title are not querystrings,
        // and should be encoded [kiwix-js #806]. DEV: be very careful if you edit the dirEntryId attribute below, because the contents must be
        // inside double quotes (in the final HTML string), given that dirEntryStringId may contain bare apostrophes
        // Info: encodeURIComponent encodes all characters except  A-Z a-z 0-9 - _ . ! ~ * ' ( )
        var dirEntryStringId = encodeURIComponent(dirEntry.toStringId());
        // DEV: Some titles may contain malformed HTML characters like '&lt;i>' for '<i>', so we transform only bold and italics for display
        // @TODO: Remove when [openzim/mwoffliner #1797] is fixed
        var dirEntryTitle = dirEntry.title || dirEntry.getTitleOrUrl();
        dirEntryTitle = dirEntryTitle.replace(/&lt;([ib])>([^&]+)&lt;\/\1>/g, '<$1>$2</$1>');
        // Make title bold if entry has a snippet
        if (dirEntry.snippet) {
            dirEntryTitle = '<strong>' + dirEntryTitle + '</strong>';
        }
        articleListDivHtml += '<a href="#" dirEntryId="' + dirEntryStringId +
            '" class="list-group-item"" role="option">' + (reportingSearch.searchUrlIndex ? dirEntry.namespace + '/' + dirEntry.url : '' + dirEntryTitle) + '</a>';
    }

    // Set the innerHTML once
    articleListDiv.innerHTML = articleListDivHtml;

    // Now add snippets and event listeners in a single loop
    var articleLinks = articleListDiv.querySelectorAll('a[dirEntryId]');
    uiUtil.createSnippetElements(dirEntryArray, articleLinks, listLength);
    // Add event listeners to article links
    uiUtil.attachArticleListEventListeners(findDirEntryFromDirEntryIdAndLaunchArticleRead, appstate);

    if (!stillSearching) uiUtil.clearSpinner();
    document.getElementById('articleListWithHeader').style.display = '';
    if (reportingSearch.status === 'error') {
        document.getElementById('searchSyntaxLink').addEventListener('click', function () {
            setTab('about');
            document.getElementById('btnAbout').click();
        });
    }
}

/**
 * Handles the click on the title of an article in search results
 * @param {Event} event The click event to handle
 * @returns {Boolean} Always returns false for JQuery event handling
 */
function handleTitleClick (event) {
    event.preventDefault();
    // User may have clicked on a child element of the list item if it contains HTML (for example, italics),
    // so we may need to find the closest list item
    let target = event.target;
    if (target.className !== 'list-group-item') {
        console.warn('User clicked on child element of list item, looking for parent...');
        while (target && target.className !== 'list-group-item') {
            target = target.parentNode;
        }
        if (!target) {
            // No list item found, so we can't do anything
            console.warn('No list item could be found for clicked event!');
            return;
        }
    }
    var dirEntryId = decodeURIComponent(target.getAttribute('dirEntryId'));
    findDirEntryFromDirEntryIdAndLaunchArticleRead(dirEntryId);
}

/**
 * Creates an instance of DirEntry from given dirEntryId (including resolving redirects),
 * and call the function to read the corresponding article
 * @param {String} dirEntryId The stringified Directory Entry to parse and launch
 */
function findDirEntryFromDirEntryIdAndLaunchArticleRead (dirEntryId) {
    if (appstate.selectedArchive.isReady()) {
        var dirEntry = appstate.selectedArchive.parseDirEntryId(dirEntryId);
        // Remove focus from search field to hide keyboard and to allow navigation keys to be used
        document.getElementById('articleContent').contentWindow.focus();
        // Ensure selected search item is displayed in the iframe, not a new window or tab
        appstate.target = 'iframe';
        uiUtil.pollSpinner();
        if (dirEntry.isRedirect()) {
            appstate.selectedArchive.resolveRedirect(dirEntry, readArticle);
        } else {
            params.isLandingPage = false;
            readArticle(dirEntry);
        }
    } else {
        uiUtil.systemAlert('Data files not set');
    }
}

/**
 * Check whether the given URL from given dirEntry equals the expectedArticleURLToBeDisplayed
 * @param {DirEntry} dirEntry The directory entry of the article to read
 * @returns {Boolean} Returns false if the current article does not match the expected article
 */
function isDirEntryExpectedToBeDisplayed (dirEntry) {
    var curArticleURL = dirEntry.namespace + '/' + dirEntry.url;
    if (appstate.expectedArticleURLToBeDisplayed !== curArticleURL) {
        console.debug('url of current article :' + curArticleURL + ', does not match the expected url :' +
            appstate.expectedArticleURLToBeDisplayed);
        return false;
    }
    return true;
}

/**
 * Opens the given ZIM entry in a new window or tab (according to the user's windowOpener setting), and
 * redirects the app's output there. This is used for entries that cannot be displayed in the article
 * iframe, because the iframe is sandboxed (both by its own sandbox attribute and by the Content-Security-Policy
 * the Service Worker sets on every ZIM response), and Chromium will not instantiate its PDF viewer, or any
 * comparable internal viewer, in a sandboxed nested frame. A top-level window is not subject to that
 * restriction, so the browser can either display the document or offer it as a download [kiwix-js-pwa #980].
 * @param {DirEntry} dirEntry The directory entry of the document to open
 * @param {String} encodedUrl The URL-encoded ZIM url of the document (without the namespace)
 * @returns {Window|null} The newly opened window, or null if the browser blocked it
 */
function openEntryInNewWindow (dirEntry, encodedUrl) {
    // The window name must be unique per document, so we derive it from the url, never the title [#976]
    var windowName = encodeURIComponent(dirEntry.url);
    var newWindow = uiUtil.openUrlInNewContainer('../' + appstate.selectedArchive.file.name + '/' + dirEntry.namespace + '/' + encodedUrl, windowName);
    if (newWindow) {
        appstate.target = 'window';
        articleContainer = newWindow;
        articleWindow = newWindow;
        // This throws in the UWP app, which has no access to the content of opened windows
        if (!/UWP/.test(params.appType)) articleContainer.kiwixType = appstate.target;
    } else {
        console.warn('The browser blocked the new window for ' + dirEntry.namespace + '/' + dirEntry.url);
    }
    uiUtil.clearSpinner();
    return newWindow;
}

/**
 * Read the article corresponding to the given dirEntry
 * @param {DirEntry} dirEntry The directory entry of the article to read
 */
function readArticle (dirEntry) {
    // Reset search prefix to allow users to search the same string again if they want to
    appstate.search.prefix = '';
    // Only update for expectedArticleURLToBeDisplayed.
    appstate.expectedArticleURLToBeDisplayed = dirEntry.namespace + '/' + dirEntry.url;
    params.pagesLoaded++;
    // Select the correct target window for the article, defaulting to the iframe
    articleContainer = appstate.target === 'window' ? articleWindow : iframe;
    // We must remove focus from UI elements in order to deselect whichever one was clicked (in both Restricted and SW modes),
    if (!params.isLandingPage && articleContainer.contentWindow) articleContainer.contentWindow.focus();
    uiUtil.pollSpinner();
    // Show the spinner with a loading message
    var message = dirEntry.url.match(/(?:^|\/)([^/]{1,13})[^/]*?$/);
    message = message ? message[1] + '...' : '...';
    uiUtil.pollSpinner('Loading ' + message);
    var mimeType = dirEntry.getMimetype();

    // For Zimit ZIMS and pureMode, we need to go straight to article loading, and not look for cached content
    if (params.contentInjectionMode === 'serviceworker' && (appstate.pureMode || appstate.selectedArchive.zimType === 'zimit' && appstate.isReplayWorkerAvailable !== false)) {
        // We will need the encoded URL on article load so that we can set the iframe's src correctly,
        // but we must not encode the '/' character or else relative links may fail [kiwix-js #498]
        var encodedUrl = dirEntry.url.replace(/[^/]+/g, function (matchedSubstring) {
            return encodeURIComponent(matchedSubstring);
        });

        // This branch would otherwise set the iframe's src whatever the mimetype, so non-HTML entries that the
        // sandboxed iframe cannot host have to be diverted to a new window (see the helper for why) [#980].
        // We pass encodedUrl, which preserves '/', because that is the exact url the iframe would have been given.
        if (uiUtil.entryRequiresNewContainer(dirEntry, mimeType)) {
            openEntryInNewWindow(dirEntry, encodedUrl);
            return;
        }

        // Set up article onload handler
        articleLoader(dirEntry, mimeType);

        if (!isDirEntryExpectedToBeDisplayed(dirEntry)) {
            return;
        }

        // Zimit archives contain content that is blocked in a local Chromium extension (on every page), so we must fall back to Restricted mode
        if (/zimit/.test(appstate.selectedArchive.zimType) && window.location.protocol === 'chrome-extension:' && !params.isNWJS) {
            return handleUnsupportedReplayWorker(dirEntry);
        }
        // If we are dealing with a classic Zimit ZIM, we need to instruct Replay to add the file as a new collection
        if (appstate.selectedArchive.zimType === 'zimit' && appstate.isReplayWorkerAvailable === null) {
            if (params.useLegacyZimitSupport) {
                navigator.serviceWorker.controller.postMessage({ action: 'disableZimitSupport' });
                return handleUnsupportedReplayWorker(dirEntry);
            }
            var archiveName = appstate.selectedArchive.file.name.replace(/\.zim\w{0,2}$/i, '');
            var cns = appstate.selectedArchive.getContentNamespace();
            // Support type 0 and type 1 Zimit archives
            var replayCns = cns === 'C' ? '/C/A/' : '/A/';
            var base = window.location.href.replace(/^(.*?\/)www\/.*$/, '$1');
            var prefix = base + appstate.selectedArchive.file.name + replayCns;
            // Open a new message channel to the ServiceWorker
            var zimitMessageChannel = new MessageChannel();
            zimitMessageChannel.port1.onmessage = function (event) {
                if (event.data.error) {
                    console.error('Reading Zimit archives with the Replay system is not supported in this browser', event.data.error);
                    return handleUnsupportedReplayWorker(dirEntry);
                } else if (event.data.success) {
                    // For now Electron apps cannot use the Replay Worker because of the file:// protocol
                    if (document.location.protocol !== 'file:' && !params.useLegacyZimitSupport) {
                        appstate.isReplayWorkerAvailable = true;
                        // Make sure the configuration panel is closed
                        if (document.getElementById('configuration').style.display !== 'none') {
                            btnConfigure.click();
                        }
                        // We put the ZIM filename as a prefix in the URL, so that browser caches are separate for each ZIM file
                        articleContainer.src = '../' + appstate.selectedArchive.file.name + '/' + dirEntry.namespace + '/' + encodedUrl;
                    } else {
                        return handleUnsupportedReplayWorker(dirEntry);
                    }
                }
            };
            // If we are dealing with a Zimit ZIM, we need to instruct Replay to add the file as a new collection
            if (!navigator.serviceWorker.controller) {
                uiUtil.clearSpinner();
                return;
            }
            navigator.serviceWorker.controller.postMessage({
                msg_type: 'addColl',
                name: archiveName,
                prefix: prefix,
                file: { sourceUrl: 'proxy:' + prefix },
                root: true,
                skipExisting: false,
                extraConfig: {
                    // prefix: prefix, // If not set, Replay will use the proxy URL (without the 'proxy:' prefix)
                    sourceType: 'kiwix',
                    notFoundPageUrl: './404.html'/*,
                    baseUrl: base + selectedArchive.file.name + '/',
                    baseUrlHashReplay: false */
                },
                topTemplateUrl: './www/topFrame.html'
            }, [zimitMessageChannel.port2]);
        } else {
            // We put the ZIM filename as a prefix in the URL, so that browser caches are separate for each ZIM file
            articleContainer.src = '../' + appstate.selectedArchive.file.name + '/' + dirEntry.namespace + '/' + encodedUrl;
        }
    } else if (dirEntry.isRedirect()) {
        appstate.selectedArchive.resolveRedirect(dirEntry, readArticle);
    } else {
        // TESTING//
        console.log('Initiating ' + mimeType + ' load of ' + dirEntry.namespace + '/' + dirEntry.url + '...');
        uiUtil.hideActiveContentWarning();
        // Set startup parameter to guard against boot loop
        if (settingsStore.getItem('lastPageLoad') !== 'rebooting') settingsStore.setItem('lastPageLoad', 'failed', Infinity);
        // Void the localSearch variable to prevent invalid DOM references remainining [kiwix-js-pwa #56]
        localSearch = {};
        // Calculate the current article's ZIM baseUrl to use when processing relative links
        params.baseURL = encodeURI(dirEntry.namespace + '/' + dirEntry.url.replace(/[^/]+$/, ''));
        // URI-encode anything that is not a '/'
        // .replace(/[^/]+/g, function(m) {
        //     return encodeURIComponent(m);
        // });
        if (!/\bx?html\b/i.test(mimeType)) {
            // If the selected article isn't HTML, e.g. it might be a PDF, we can either download it if we recognize the type, or ask the SW to deal with it
            if ((params.zimType === 'zimit' || appstate.search.searchUrlIndex) &&
                /\/(plain|.*javascript|css|csv|.*officedocument|.*opendocument|epub|pdf|zip|png|jpeg|webp|svg|gif|tiff|mp4|webm|mpeg|mp3|octet-stream|warc-headers)/i.test(mimeType)) {
                return appstate.selectedArchive.readBinaryFile(dirEntry, function (fileDirEntry, content) {
                    var filename = dirEntry.title || dirEntry.url;
                    if (/^text|\/.*javascript|\/warc-headers/i.test(mimeType)) {
                        var contentString = content;
                        if (typeof content !== 'string') contentString = utf8.parse(content);
                        displayArticleContentInContainer(fileDirEntry, contentString);
                        // Provide a download link for js and css asset types at least
                        if (!(/plain|warc-headers/i.test(mimeType))) {
                            uiUtil.displayFileDownloadAlert(filename, false, mimeType, content);
                        }
                    } else {
                        uiUtil.displayFileDownloadAlert(filename, true, mimeType, content);
                    }
                    uiUtil.clearSpinner();
                });
            } else if (params.contentInjectionMode === 'serviceworker') {
                openEntryInNewWindow(dirEntry, encodeURIComponent(dirEntry.url));
                return;
            }
        }
        // Load cached start page if it exists and we have loaded the packaged file
        var htmlContent = 0;
        var zimName = appstate.selectedArchive.file.name.replace(/\.[^.]+$/, '').replace(/_\d+-\d+$/, '');
        if (params.isLandingPage && params.cachedStartPages[zimName]) {
            htmlContent = -1;
            // @TODO: Why are we double-encoding here????? Clearly we double-decode somewhere...
            // var encURL = encodeURIComponent(encodeURIComponent(params.cachedStartPages[zimName]).replace(/%2F/g, '/')).replace(/%2F/g, '/');
            var encURL = params.cachedStartPages[zimName];
            uiUtil.XHR(encURL, 'text', function (responseTxt, status) {
                htmlContent = /<html[^>]*>/.test(responseTxt) ? responseTxt : 0;
                if (htmlContent) {
                    console.log('Article retrieved from storage cache...');
                    // Alter the dirEntry url and title parameters in case we are overriding the start page
                    dirEntry.url = params.cachedStartPages[zimName].replace(/[AC]\//, '');
                    var title = htmlContent.match(/<title[^>]*>((?:[^<]|<(?!\/title))+)/);
                    dirEntry.title = title ? title[1] : dirEntry.title;
                    appstate.selectedArchive.landingPageUrl = params.cachedStartPages[zimName];
                    displayArticleContentInContainer(dirEntry, htmlContent);
                } else {
                    appstate.selectedArchive.readUtf8File(dirEntry, function (fileDirEntry, data) {
                        if (fileDirEntry.zimitRedirect) goToArticle(fileDirEntry.zimitRedirect);
                        else displayArticleContentInContainer(fileDirEntry, data);
                    });
                }
            });
        }

        // Load lastPageVisit if it is the currently requested page
        if (!htmlContent) {
            var lastPage = '';
            // NB code below must be able to run async, hence it is a function
            var goToRetrievedContent = function (html) {
                if (/<html[^>]*>/i.test(html)) {
                    console.log('Fast article retrieval from localStorage: ' + lastPage);
                    if (/<html[^>]*islandingpage/i.test(html)) {
                        params.isLandingPage = true;
                        appstate.selectedArchive.landingPageUrl = dirEntry.namespace + '/' + dirEntry.url;
                    }
                    setTimeout(function () {
                        displayArticleContentInContainer(dirEntry, html);
                    }, 0);
                } else {
                    // if (params.contentInjectionMode === 'jquery') {
                    // In Restricted mode, we read the article content in the backend and manually insert it in the iframe
                    appstate.selectedArchive.readUtf8File(dirEntry, function (fileDirEntry, data) {
                        if (fileDirEntry && fileDirEntry.zimitRedirect) {
                            goToArticle(fileDirEntry.zimitRedirect);
                        } else {
                            if (!data) {
                                var requestedURL = (dirEntry.zimitRedirect ? dirEntry.zimitRedirect : dirEntry.namespace + '/' + dirEntry.url);
                                uiUtil.systemAlert(
                                    '<p>The requested page <b>' + requestedURL + '</b> does not appear to be an article!</p>' +
                                    '<p>Try searching for content in the search bar, or type a <b><i>space</i></b> for the ZIM ' +
                                    'index, or <b><i>space /</i></b> for the URL index.</p>'
                                ).then(function () {
                                    prefix.focus();
                                });
                            }
                            fileDirEntry = fileDirEntry || dirEntry;
                            displayArticleContentInContainer(fileDirEntry, data);
                        }
                    });
                    // This is needed so that the html is cached in displayArticleInForm
                    params.lastPageVisit = '';
                    params.lastPageHTML = '';
                    // }
                }
            };
            if (params.lastPageVisit) lastPage = params.lastPageVisit.replace(/@kiwixKey@.+/, '');
            // If we have the HTML of the last loaded page, use it to save lookups
            if (dirEntry.namespace + '/' + dirEntry.url === lastPage) {
                if (!params.lastPageHTML) {
                    // DEV: Timout is needed here to allow time for cache capability to be tested before calling it
                    // otherwise the app will return only a memory capibility for apps that use indexedDB
                    setTimeout(function () {
                        cache.getArticle(params.lastPageVisit.replace(/.*@kiwixKey@/, ''), lastPage, function (html) {
                            params.lastPageHTML = html;
                            htmlContent = params.lastPageHTML || htmlContent;
                            goToRetrievedContent(htmlContent);
                        });
                    }, 250);
                } else {
                    htmlContent = params.lastPageHTML;
                    goToRetrievedContent(htmlContent);
                }
        // } else if (params.zimType === 'zimit' && params.contentInjectionMode === 'serviceworker' && !messageChannelWaiting) {
        //     // DEF: If the messageChannel isn't waiting for transformed HTML, we could instruct the SW to load this article
        //     // It uses more CPU, as it starts the lookups all over again, but it is arguably a "purer" method especially for Zimit
        //     var newLocation = '../' + appstate.selectedArchive.file.name + '/' + dirEntry.namespace + '/' + dirEntry.url + '?isKiwixHref';
        //     loaded = false;
        //     articleWindow.location.href = newLocation;
            } else {
                goToRetrievedContent(htmlContent);
            }
        }
    }
}

var previousReplayDocLocation = '';

/**
 * Selects the iframe to which to attach the onload event, and attaches it
 */
function articleLoader (entry, mimeType) {
    if (/warc-headers/i.test(mimeType)) return;
    if (appstate.selectedArchive.zimType === 'zimit') {
        var doc = articleContainer.contentDocument || null;
        if (doc) {
            var replayIframe = doc.getElementById('replay_iframe');
            if (!replayIframe) return;
            // Record each article the replay frame loads when it has loaded, because articleLoadedSW (below) is only run if this
            // function happens to be called after the new document has loaded, which isn't always the case
            if (!replayIframe.recordsArticleHistory) {
                replayIframe.recordsArticleHistory = true;
                replayIframe.addEventListener('load', function () {
                    if (replayIframe.contentWindow) recordLoadedDocument(replayIframe.contentWindow);
                });
            }
            // Add a failsafe to ensure that the iframe is displayed after 1.5 seconds
            if (replayIframe.timeout) clearTimeout(replayIframe.timeout);
            replayIframe.timeout = setTimeout(function () {
                replayIframe.style.display = '';
                // Only show the sliding UI elements if the iframe window has not already been scrolled
                if (replayIframe.contentWindow && !replayIframe.contentWindow.scrollFired) {
                    uiUtil.showSlidingUIElements();
                }
            }, 1500);
            // Don't set up listeners for the Header type, as it is not a real article
            if (/warc-headers/i.test(mimeType)) return;
            var replayDoc = replayIframe && replayIframe.contentDocument || null;
            if (!replayDoc || !replayDoc.readyState || replayDoc.readyState === 'loading') return;
            if (replayDoc.location.href !== previousReplayDocLocation) {
                // console.debug('Previous replayDoc location: ' + previousReplayDocLocation);
                // console.debug('New replayDoc location: ' + replayDoc.location.href);
                previousReplayDocLocation = replayDoc.location.href;
                setTimeout(function () {
                    articleLoadedSW(entry, replayIframe);
                    switchCSSTheme();
                }, 100);
            }
        }
    } else {
        articleContainer.onload = function () {
            articleLoadedSW(entry, articleContainer);
        };
    }
}

// Add event listener to iframe window to check for links to external resources
function filterClickEvent (event) {
    // console.debug('filterClickEvent fired');
    // Ignore click if we are dealing with an image that has not yet been extracted
    if (event.target.dataset && event.target.dataset.kiwixhidden) return;
    // Find the closest enclosing A tag (if any)
    var clickedAnchor = uiUtil.closestAnchorEnclosingElement(event.target);
    // If the anchor has a passthrough property, then we have already checked it is safe, so we can return
    if (clickedAnchor && clickedAnchor.passthrough) {
        clickedAnchor.passthrough = false;
        return;
    }
    // Remove any Kiwix Popovers that may be hanging around
    popovers.removeKiwixPopoverDivs(event.target.ownerDocument);
    // Trap clicks in the iframe to restore Fullscreen mode
    if (params.lockDisplayOrientation) refreshFullScreen(event);
    if (clickedAnchor) {
        // Get the window of the clicked anchor
        articleWindow = clickedAnchor.ownerDocument.defaultView;
        // Select the correct target window for the article, defaulting to the iframe
        articleContainer = articleWindow.self === articleWindow.top ? articleWindow : iframe;
        appstate.target = articleContainer === articleWindow ? 'window' : 'iframe';
        if (params.contentInjectionMode === 'jquery') return;
        // This prevents any popover from being displayed when the user clicks on a link
        clickedAnchor.articleisloading = true;
        // Check for Zimit links that would normally be handled by the Replay Worker
        // DEV: '__WB_pmw' is a function inserted by wombat.js, so this detects links that have been rewritten in zimit2 archives
        // however, this misses zimit2 archives where the framework doesn't support wombat.js, so monitor if always processing zimit2 links
        // causes any adverse effects @TODO
        if (appstate.isReplayWorkerAvailable || '__WB_pmw' in clickedAnchor || appstate.selectedArchive.zimType === 'zimit2' &&
          articleWindow.location.href.replace(/[#?].*$/, '') !== clickedAnchor.href.replace(/[#?].*$/, '') && !clickedAnchor.hash) {
            return handleClickOnReplayLink(event, clickedAnchor);
        }
        // DEV: The href returned below is the href as written in the HTML, which may be relative
        var href = clickedAnchor.getAttribute('href');
        // We assume that, if an absolute http(s) link is hardcoded inside an HTML string, it means it's a link to an external website
        // (this assumption is only safe for non-Replay archives, but we deal with those separately above: they are routed to handleClickOnReplayLink).
        // Additionally, by comparing the protocols, we can filter out protocols such as `mailto:`, `tel:`, `skype:`, etc. (these should open in a new window).
        // DEV: The test for a protocol of ':' may no longer be needed. It needs careful testing in all browsers (particularly in Edge Legacy), and if no
        // longer triggered, it can be removed.
        if (/^http/i.test(href) || clickedAnchor.protocol && clickedAnchor.protocol !== ':' && articleWindow.location.protocol !== clickedAnchor.protocol) {
            console.debug('filterClickEvent opening external link in new tab');
            clickedAnchor.newcontainer = true;
            uiUtil.warnAndOpenExternalLinkInNewTab(event, clickedAnchor);
        } else if (/\.pdf([?#]|$)/i.test(href) && params.zimType !== 'zimit' && !/UWP/.test(params.appType)) { // Not currently supported in UWP app
            // Due to the iframe sandbox, we have to prevent the PDF viewer from opening in the iframe and instead open it in a new tab
            event.preventDefault();
            event.stopPropagation();
            console.debug('filterClickEvent opening new window for PDF');
            clickedAnchor.newcontainer = true;
            // The href is unique per document, whereas the anchor's title is usually empty and is shared by every
            // link that repeats a caption such as "Download PDF", which would land them all in one window [#976]
            uiUtil.openUrlInNewContainer(clickedAnchor.href, encodeURIComponent(clickedAnchor.href));
            // Make sure that the last saved page is not a PDF, or else we'll have a CSP exception on restarting the app
            // @TODO - may not be necessary because params.lastPageVisit is only set when HTML is loaded
        } else {
            var decHref = decodeURIComponent(href);
            // Establish whether this click is destined for a new window or tab, either because the anchor targets another
            // browsing context, or because the user requested one with a modifier key or middle-click, or because the
            // popover's break-out icon set the newcontainer property on the anchor
            // DEV: _self, _parent and _top all stay within the current window, but any other target names a different
            // browsing context, which the browser will open as a new window or tab unless a frame of that name exists
            var anchorTarget = clickedAnchor.target;
            var opensNewContainer = clickedAnchor.newcontainer || event.ctrlKey || event.metaKey || event.shiftKey ||
                event.button === 1 || (anchorTarget && !/^_(self|parent|top)$/i.test(anchorTarget));
            // With the libzim backend, addListenersToLink does not run, so nothing actions the break-out icon's request for a
            // new container: we do it here. No further window management is needed, because the ServiceWorker asks this
            // instance for the content of the new window in any case [kiwix-js-pwa #912]
            if (params.useLibzim && clickedAnchor.newcontainer && params.windowOpener) {
                event.preventDefault();
                event.stopPropagation();
                clickedAnchor.newcontainer = false;
                console.debug('filterClickEvent opening new ' + params.windowOpener + ' for ' + decHref);
                window.open(clickedAnchor.href, params.windowOpener === 'tab' ? '_blank' : clickedAnchor.title,
                    params.windowOpener === 'window' ? 'toolbar=0,location=0,menubar=0,width=800,height=600,resizable=1,scrollbars=1' : null);
                return;
            }
            // We need to ensure that the link we wish to load is not already loaded in the article container, to handle links which are to the same document
            // e.g., those containing fragments at the end of a relative URL, or those containing querystrings
            var zimURL = uiUtil.deriveZimUrlFromRelativeUrl(href, appstate.expectedArticleURLToBeDisplayed);
            // Note that if the article is opening in a new window or tab, the current document stays where it is, so we must
            // neither tear it down nor show a spinner for a load that will not happen here [kiwix-js-pwa #572]
            if (!opensNewContainer && zimURL !== appstate.expectedArticleURLToBeDisplayed && !/^(?:#|javascript|null)/i.test(decHref)) {
                uiUtil.pollSpinner('Loading ' + decHref.replace(/([^/]+)$/, '$1').substring(0, 18) + '...');
                // Tear down contents of previous document -- this is needed when a link in a ZIM link in an external window hasn't had
                // an event listener attached. For example, links in popovers in external windows. UWP doesn't allow access to the contents
                // of the external window, so we can't clear it.
                if (!/UWP/.test(params.appType) && articleWindow && articleWindow.document && articleWindow.document.body) {
                    articleWindow.document.body.innerHTML = '';
                }
            }
        }
    }
};

var loaded = false;
var unhideArticleTries = 12; // Set up a repeasting loop 12 times (= 6 seconds max) to attempt to unhide the article container

// Function to unhide a hidden article
var unhideArticleContainer = function () {
    // console.debug('Unhiding article container...');
    if (articleWindow.document) {
        articleWindow.document.bgcolor = '';
        if (appstate.target === 'iframe') iframe.style.display = '';
        if (articleWindow.document.body && articleWindow.document.body.style) {
            articleWindow.document.body.style.display = 'block';
            // Some contents need this to be able to display correctly (e.g. masonry landing pages)
            iframe.style.height = 'auto';
            resizeIFrame();
            // Scroll down and up to kickstart lazy loading which might not happen if brower has been slow to display the content
            setTimeout(function () {
                if (!(/zimit/.test(params.zimType) || appstate.pureMode)) {
                    articleWindow.scrollBy(0, 5);
                    setTimeout(function () {
                        articleWindow.scrollBy(0, -5);
                        unhideArticleTries = 12; // Reset counter
                    }, 250);
                }
            }, 100);
        }
    }
};

/**
 * Applies fixes for Wikimedia ZIMs, including reference marker display fixes
 * and language direction corrections for mobile transformed content
 * @param {Document} doc The document to apply fixes to
 */
function applyWikimediaZimFixes (doc) {
    if (appstate.wikimediaZimLoaded && params.cssCache) {
        // Fix reference marker display issues in ActionParse ZIMs transformed to mobile
        if (params.cssSource === 'mobile' && /skins.vector.styles.css/.test(doc.head.innerHTML)) {
            // Override the display: none rule for reference link text
            var style = doc.createElement('style');
            style.textContent = 'span.mw-reflink-text { display: inline !important;}.mw-ref a:after { display: none !important; }';
            doc.head.appendChild(style);
        }
        // Fix hardcoded language direction
        var contentText = doc.getElementById('mw-content-text');
        var langDirection = contentText ? contentText.style ? contentText.style.direction : '' : '';
        if (langDirection) {
            doc.documentElement.setAttribute('dir', langDirection);
            var contentContainer = doc.querySelector('.mw-content-container');
            if (contentContainer) {
                contentContainer.style.direction = langDirection;
            }
        }
    }
}

/**
 * Prods a Masonry-style grid page into laying itself out again once its thumbnails have dimensions
 *
 * These pages (the all-image landing pages of flavoured Wikimedia ZIMs) run Masonry exactly once, and they run it
 * before any thumbnail has loaded. The ZIM gives the img tags no width or height attributes, so at that moment every
 * card measures zero, Masonry stacks the lot in the first column and sets an explicit `height: 0` on its container.
 * Nothing ever asks it to measure again, so the page stays blank however many images arrive afterwards. Masonry
 * (through Outlayer) binds its own layout to the window resize event, and that is the only handle we have on it
 * without a reference to the instance, so we dispatch one whenever the document changes size [kiwix-js-pwa #946]
 *
 * @param {Window} win The Window of the iframe or tab that contains the document
 */
function kickMasonryRelayout (win) {
    var doc = win ? win.document : null;
    if (!doc || !doc.body) return;
    // The grid markup on its own (`#content .item figure`) is generic enough to turn up in an unrelated archive, so we
    // also require one of the two things that identify these pages in the transform: the mwoffliner body class, or the
    // Masonry script itself. Without that, a chance match would collect ten stray resize events for nothing
    if (!(doc.querySelector('#content .item figure') &&
        (/\barticle-list-home\b/.test(doc.body.className) || doc.querySelector('script[src*="masonry"]')))) return;
    var kicks = 0;
    var maxKicks = 10; // Masonry settles in a handful of passes; the cap stops the observer feeding itself forever
    var fire = function (why) {
        var content = doc.getElementById('content');
        console.debug('Kicking Masonry relayout (' + why + ') #' + (kicks + 1) + ' of ' + maxKicks +
            '; #content inline height is currently "' + (content && content.style.height || 'unset') + '"');
        var ev = doc.createEvent('Event'); // DEV: createEvent rather than the Event constructor, to match house style
        ev.initEvent('resize', true, true);
        win.dispatchEvent(ev);
        kicks++;
    };
    var cards = doc.querySelectorAll('#content .item');
    console.debug('Masonry grid found in loaded document: arming relayout kicks for ' + cards.length + ' cards');
    // We watch the cards rather than the body, because the body is not a reliable proxy for them: as soon as Masonry
    // has laid out it pins an explicit height on #content and positions every card out of flow, so a thumbnail that
    // gains dimensions afterwards changes nothing the body can see. The cards are where the size change actually
    // happens, and a card resizing is exactly the moment Masonry needs to measure again
    if (typeof win.ResizeObserver === 'function') {
        var relayoutTimeout;
        var observer = new win.ResizeObserver(function () {
            clearTimeout(relayoutTimeout);
            relayoutTimeout = setTimeout(function () {
                if (kicks >= maxKicks) {
                    console.debug('Relayout kick cap reached: disconnecting observer');
                    observer.disconnect();
                    return;
                }
                fire('card resized');
            }, 250);
        });
        for (var c = cards.length; c--;) {
            observer.observe(cards[c]);
        }
    } else {
        console.debug('No ResizeObserver in this window: falling back to timed kicks only');
    }
    // Belt and braces for the case where no card ever changes size because every image is still pending. NB we are
    // called from the container's own onload handler (see articleLoadedSW's callers), so the window load event has
    // already fired by now and a listener for it would never run: check the readyState instead
    if (doc.readyState === 'complete') {
        fire('document already loaded');
    } else {
        win.addEventListener('load', function () {
            if (kicks < maxKicks) fire('window load');
        });
    }
    setTimeout(function () {
        if (kicks < maxKicks) fire('1500ms settle');
    }, 1500);
}

// The location of the last document processed by articleLoadedSW, so that a document is only added to the recently visited articles once
var lastLoadedArticleLocation = '';

/**
 * Records the visit to the document loaded in the given window. For classic Zimit, this runs both when #replay_iframe has loaded and
 * from articleLoadedSW, and articleLoadedSW also runs again for the document already displayed when the user opens an article in a
 * new tab or window, so we only record a document whose location has changed, or else it would move back above the article opened
 * there. The archive's home page is left out by recordVisitedArticle
 * @param {Window} win The window of the loaded document
 */
function recordLoadedDocument (win) {
    var loadedLocation = win.location.href;
    if (params.recordArticleHistory && loadedLocation !== lastLoadedArticleLocation) {
        recordVisitedArticle(getZimUrlFromLocation(win.location), win.document.title);
    }
    lastLoadedArticleLocation = loadedLocation;
}

// The main article loader for Service Worker mode
var articleLoadedSW = function (dirEntry, container) {
    // console.debug('Checking if article loaded... ' + loaded);
    if (loaded) {
        // Last-ditch attempt to unhide
        unhideArticleContainer();
        return;
    }
    loaded = true;
    // Get the container windows
    articleWindow = container.contentWindow || container;
    uiUtil.showSlidingUIElements();
    var doc = articleWindow ? articleWindow.document : null;
    articleDocument = articleWindow.document.documentElement;
    // DEV: libzim dirEntries carry a mimetype string (note the lowercase 't', as returned by the libzim worker) rather than a function
    var mimeType = params.useLibzim ? dirEntry.mimetype : dirEntry.getMimetype();
    // If we've successfully loaded an HTML document...
    if (doc && /\bx?html/i.test(mimeType)) {
        // console.debug('HTML appears to be available...');
        params.lastPageVisit = dirEntry.namespace + '/' + dirEntry.url + '@kiwixKey@' + appstate.selectedArchive.file.name;
        // Turn off failsafe for SW mode
        settingsStore.setItem('lastPageLoad', 'OK', Infinity);
        settingsStore.setItem('lastPageVisit', (params.rememberLastPage ? params.lastPageVisit : ''), Infinity);
        // Set or clear the ZIM store of last page
        var lastPage = params.rememberLastPage ? dirEntry.namespace + '/' + dirEntry.url : '';
        settingsStore.setItem(appstate.selectedArchive.file.name, lastPage, Infinity);
    }
    var docBody = doc ? doc.body : null;
    if (docBody && docBody.innerHTML) { // docBody must contain contents, otherwise we haven't loaded an article yet
        // console.debug('We appear to have a document body with HTML...');
        // Trap clicks in the iframe to enable us to work around the sandbox when opening external links and PDFs
        articleWindow.onclick = filterClickEvent;
        // Ensure the window target is permanently stored as a property of the articleWindow (since appstate.target can change)
        articleWindow.kiwixType = appstate.target;
        if (appstate.target === 'iframe') {
            // Deflect drag-and-drop of ZIM file on the iframe to Config
            if (!params.disableDragAndDrop) {
                docBody.addEventListener('dragover', handleIframeDragover);
                docBody.addEventListener('drop', handleIframeDrop);
            }
            setupTableOfContents();
            listenForKeyboardEvents(articleWindow);
        }
        // Note that switchCSSTheme() requires access to params.lastPageVisit
        if (!appstate.isReplayWorkerAvailable) switchCSSTheme(); // Gets called in articleLoader for replay_iframe
        if (appstate.selectedArchive.zimType === 'open') {
            // Set relative font size + Stackexchange-family multiplier
            setArticleZoom(params.relativeFontSize);
            // Only manipulate sections if we are not on a landing page
            if (!params.isLandingPage) {
                // And if an ActionParse ZIM is loaded and we're not on mobile style, we should not manipulate sections
                if (!(/skins.vector.styles.css/.test(doc.head.innerHTML) && params.cssSource !== 'mobile')) {
                    openOrCloseAllSections();
                }
            }
        }
        checkToolbar();
        // Set page width according to user preference
        removePageMaxWidth();
        if (appstate.wikimediaZimLoaded) {
            setupHeadings();
            applyWikimediaZimFixes(doc);
        }
        // NB this is deliberately outside every image-handling gate below, because those are skipped on landing pages
        // and with the libzim backend, which is exactly where the grid pages live [kiwix-js-pwa #946]
        kickMasonryRelayout(articleWindow);

        if (!appstate.isReplayWorkerAvailable) {
            // We need to keep tabs on the opened tabs or windows if the user wants right-click functionality, and also parse download links
            // We need to set a timeout so that dynamically generated URLs are parsed as well (e.g. in Gutenberg ZIMs)
            if ((params.windowOpener || appstate.wikimediaZimLoaded) && !appstate.pureMode && !params.useLibzim && dirEntry) {
                setTimeout(function () {
                    parseAnchorsJQuery(dirEntry);
                }, 1500);
            }
            if (((params.zimType === 'open' && !params.isLandingPage) || params.manipulateImages) && /manual|progressive/.test(params.imageDisplayMode) && !params.useLibzim) {
                images.prepareImagesServiceWorker(articleWindow);
            } else {
                setTimeout(function () {
                    images.loadMathJax(articleWindow);
                }, 1000);
            }
            if (params.allowHTMLExtraction && appstate.target === 'iframe') {
                var determinedTheme = params.cssTheme == 'auto' ? cssUIThemeGetOrSet('auto') : params.cssTheme;
                uiUtil.insertBreakoutLink(determinedTheme);
            }
            // Trap any clicks on the iframe to detect if mouse back or forward buttons have been pressed (Chromium does this natively)
            if (/UWP/.test(params.appType)) docBody.addEventListener('pointerup', onPointerUp);
            // The content is ready : we can hide the spinner
            setTab();
            // If the body is not yet displayed, we need to wait for it to be displayed before we can unhide the article container
            const intervalId = setInterval(function () {
                docBody = articleWindow.document.body;
                unhideArticleTries--;
                unhideArticleContainer();
                // Check that the contents of docBody aren't empty and that the unhiding worked
                if (unhideArticleTries < 1 || docBody.innerHTML && docBody.style.display === 'block') {
                    // console.debug('Attempt ' + (12 - unhideArticleTries) + ' to unhide article container...');
                    clearInterval(intervalId);
                }
            }, 500);
        }
        uiUtil.clearSpinner();
        // If we reloaded the page to print the desktop style, we need to return to the printIntercept dialogue
        if (params.printIntercept) printIntercept();
        // Jump to any anchor parameter
        if (anchorParameter) {
            var target = articleWindow.document.getElementById(anchorParameter);
            if (target) {
                setTimeout(function () {
                    target.scrollIntoView();
                }, 1000);
            }
            anchorParameter = '';
        }
        var title = params.useLibzim ? dirEntry.url : dirEntry.getTitleOrUrl();
        if (dirEntry) uiUtil.makeReturnLink(title);
        if (appstate.wikimediaZimLoaded && params.showPopoverPreviews) {
            var darkTheme = (params.cssUITheme == 'auto' ? cssUIThemeGetOrSet('auto', true) : params.cssUITheme) !== 'light';
            popovers.attachKiwixPopoverCss(doc, darkTheme);
            // With the libzim backend we do not run parseAnchorsJQuery (see above), so no popover listeners are attached to
            // individual anchors: instead we attach delegated listeners to the article window [kiwix-js #1336]
            if (params.useLibzim) attachPopoverTriggerEvents(articleWindow);
        }
        // Record the visit from the document that has just loaded, which is never a frame embedded in the article. For classic Zimit,
        // this is #replay_iframe, whose location has the ReplayWorker's form, whereas dirEntry may be the last asset requested
        // The landing page isn't recorded, but its location is kept, so that the article opened from it next is recorded even if it was
        // the one displayed before
        if (params.isLandingPage) {
            lastLoadedArticleLocation = articleWindow.location.href;
        } else {
            recordLoadedDocument(articleWindow);
        }
        params.isLandingPage = false;
    } else if (unhideArticleTries > 0) {
        // If we havent' loaded a text-type document, we probably haven't finished loading
        loaded = false;
        unhideArticleTries--;
        // Try again...
        // console.debug('Attempt ' + (12 - unhideArticleTries) + ' to process loaded article...');
        setTimeout(articleLoadedSW, 250, dirEntry, container);
    }

    // Show spinner when the article unloads
    // DEV: Note that this doesn't fire on the Replay iframe, because the src is set programmatically
    container.onunload = function () {
        if (articleWindow.kiwixType === 'iframe') {
            uiUtil.pollSpinner();
        }
    };
};

/**
 * Attaches delegated popover trigger events to the given window
 * DEV: This is only used with the libzim backend, because with the custom backend the equivalent listeners are attached
 * to each anchor individually in addListenersToLink (which additionally handles link interception and window opening)
 * @param {Window} win The window to which to attach popover trigger events
 */
function attachPopoverTriggerEvents (win) {
    // The popover feature requires as a minimum that the browser supports the css matches function
    // (having this condition prevents very erratic popover placement in IE11, for example, so the feature is disabled for such browsers)
    if (!win || !win.document || !appstate.wikimediaZimLoaded || !params.showPopoverPreviews || !('matches' in Element.prototype)) {
        return;
    }
    // Add event listeners to the article window to check when anchors are hovered, focused or touched
    // DEV: Duplicate registrations of the same function reference are ignored by the browser, so these are safe to re-attach
    win.addEventListener('mouseover', evokePopoverEvents, true);
    win.addEventListener('focus', evokePopoverEvents, true);
    // Conditionally add event listeners to support touch events with fallback to pointer events
    if (window.navigator.maxTouchPoints > 0) {
        win.addEventListener('touchstart', evokePopoverEvents, true);
    } else {
        win.addEventListener('pointerdown', evokePopoverEvents, true);
    }
}

// Throttle for the popover event handler to prevent multiple activations with mouse movement
var popoverThrottle = false;

/**
 * Conditionally evokes popover events subject to a throttle
 * @param {Event} event The event produced by the calling action
 */
function evokePopoverEvents (event) {
    // Check if the hovered or focused element or its parent is a link
    if (popoverThrottle) return;
    popoverThrottle = true;
    setTimeout(function () {
        handlePopoverEvents(event);
        popoverThrottle = false;
    }, 10);
};

/**
 * Event handler for attaching preview popovers
 * @param {Event} ev The event produced by the mouseover, focus, touchstart or pointerdown action
 */
function handlePopoverEvents (ev) {
    var anchor = ev.target;
    var articleDoc = anchor.ownerDocument;
    if (!articleDoc) return;
    var win = articleDoc.defaultView;
    while (anchor && anchor !== win && anchor.nodeName !== 'A') {
        anchor = anchor.parentNode;
    }
    // If we're not hovering a link, then we can exit
    if (!anchor || anchor.nodeName !== 'A') return;
    var suppressContextMenuHandler = function (e) {
        e.preventDefault();
        e.stopPropagation();
    };
    // Prevent context menu on this anchor element
    anchor.addEventListener('contextmenu', suppressContextMenuHandler, true);
    if (/touchstart/.test(ev.type) || (ev.type === 'pointerdown' && ev.pointerType !== 'mouse')) {
        anchor.touched = true; // Used to prevent dismissal of popover on mouseout if initiated by touch
    }
    if (anchor.style.userSelect === undefined) {
        // This prevents selection of the text in a touched link in Safari for iOS and Edge Legacy / UWP
        anchor.style.webkitUserSelect = 'none';
        anchor.style.msUserSelect = 'none';
    }
    // Check if a popover div is currently being hovered
    var divArray = Array.prototype.slice.call(articleDoc.getElementsByClassName('kiwixtooltip'));
    var divIsHovered = divArray.some(function (div) {
        return div.matches(':hover');
    });
    // Only add a popover to the link if a current popover is not being hovered (prevents popovers showing for links in a popover)
    if (!divIsHovered) {
        // Prevent text selection while popover is open in modern browsers
        anchor.style.userSelect = 'none';
        var darkTheme = (params.cssUITheme == 'auto' ? cssUIThemeGetOrSet('auto', true) : params.cssUITheme) !== 'light';
        // Get and populate the popover corresponding to the hovered or focused link
        popovers.populateKiwixPopoverDiv(ev, anchor, appstate, darkTheme, appstate.selectedArchive);
    }
    var outHandler = function (e) {
        setTimeout(function () {
            if (/blur/.test(e.type) || !anchor.touched) {
                popovers.removeKiwixPopoverDivs(articleDoc);
                anchor.touched = false;
            }
            anchor.style.webkitUserSelect = 'auto';
            anchor.style.msUserSelect = 'auto';
            anchor.style.userSelect = 'auto';
            anchor.removeEventListener(e.type, outHandler);
            anchor.removeEventListener('contextmenu', suppressContextMenuHandler, true);
        }, 250);
    };
    // Clean up when user stops hovering, lifts pointer, stops touching, or unfocuses (blurs) the link
    if (/mouseover/.test(ev.type)) {
        anchor.addEventListener('mouseleave', outHandler);
    }
    if (/pointerdown/.test(ev.type)) {
        anchor.addEventListener('pointerup', outHandler);
    }
    if (/touchstart/.test(ev.type)) {
        anchor.addEventListener('touchend', outHandler);
    }
    if (ev.type === 'focus') {
        anchor.addEventListener('blur', outHandler);
    }
}

// Handles a click on a Zimit link that has been processed by Wombat
function handleClickOnReplayLink (ev, anchor) {
    var basePath = window.location.href.replace(/^(.*?\/)www\/.*$/, '$1');
    var pathToZim = basePath + appstate.selectedArchive.file.name + '/';
    var pseudoNamespace = appstate.selectedArchive.zimitPseudoContentNamespace;
    var pseudoDomainPath = (anchor.hostname === window.location.hostname ? appstate.selectedArchive.zimitPrefix.replace(/\/$/, '') : anchor.hostname) + anchor.pathname;
    var containingDocDomainPath = anchor.ownerDocument.location.hostname + anchor.ownerDocument.location.pathname;
    // Normalize the protocols of the clicked anchor and the document, because some PDFs are served with a protocol of http: instead of https:
    var normalizedAnchorProtocol = anchor.protocol ? anchor.protocol.replace(/s:/, ':') : '';
    var normalizedDocumentProtocol = document.location.protocol.replace(/s:/, ':');
    // If the paths are identical, then we are dealing with a link to an anchor in the same document
    if (pseudoDomainPath === containingDocDomainPath) return;
    // If it's for a different protocol (e.g. javascript:) we may need to handle that, or if the user has pressed the ctrl or command key, the document
    // will open in a new window anyway, so we can return.
    if (normalizedAnchorProtocol && normalizedAnchorProtocol !== normalizedDocumentProtocol) {
        // DEV: Monitor whether you need to handle /blob:|data:|file:/ as well (probably not, as they would be blocked by the sandbox if loaded into iframe)
        if (/about:|javascript:/i.test(anchor.protocol) || ev.ctrlKey || ev.metaKey || ev.button === 1) return;
        // In some browsers, the chrome-extension: protocol is used for extensions, so if the link is relative, we can allow it through
        if (/chrome-extension:/i.test(normalizedDocumentProtocol) && /http:/.test(normalizedAnchorProtocol)) return;
        // So it's probably a URI scheme or protocol like mailto: that would violate the CSP, so we need to open it explicitly in a new tab
        ev.preventDefault();
        ev.stopPropagation();
        console.debug('handleClickOnReplayLink opening custom protocol ' + anchor.protocol + ' in new tab');
        uiUtil.warnAndOpenExternalLinkInNewTab(ev, anchor);
        return;
    }
    var zimUrl;
    // If it starts with the path to the ZIM file, then we are dealing with an untransformed absolute local ZIM link
    if (!anchor.href.indexOf(pathToZim)) {
        zimUrl = anchor.href.replace(pathToZim, '');
    // If it is the same as the pseudoDomainPath, then we are dealing with an untransformed pseuodo relative link that looks like an absolute https:// link
    // (this probably only applies to zimit2 without Wombat)
    } else if (anchor.href.replace(/^[^:]+:\/\//, '') === pseudoDomainPath && /\.zim\/[CA]\//.test(anchor.href)) {
        zimUrl = anchor.href.replace(/^(?:[^.]|\.(?!zim\/[CA]\/))+\.zim\//, '');
    } else {
        zimUrl = pseudoNamespace + pseudoDomainPath + anchor.search;
    }
    // It is necessary to fully decode zimit2, as these archives follow OpenZIM spec
    if (params.zimType === 'zimit2') {
        zimUrl = decodeURIComponent(zimUrl);
    }
    // We need to test the ZIM link
    if (zimUrl) {
        ev.preventDefault();
        ev.stopPropagation();
        // Note that true in the fourth argument instructs getDirEntryByPath to follow redirects by looking up the Header
        return appstate.selectedArchive.getDirEntryByPath(zimUrl, null, null, true).then(function (dirEntry) {
            var processDirEntry = function (dirEntry) {
                var pathToArticleDocumentRoot = document.location.href.replace(/www\/index\.html.*$/, appstate.selectedArchive.file.name + '/');
                var mimetype = dirEntry.getMimetype();
                // Due to the iframe sandbox, we have to prevent the PDF viewer from opening in the iframe and instead open it in a new tab
                // Note that some Replay PDFs have html mimetypes, or can be redirects to PDFs, we need to check the URL as well
                if (/pdf/i.test(mimetype) || /\.pdf(?:[#?]|$)/i.test(anchor.href) || /\.pdf(?:[#?]|$)/i.test(dirEntry.url)) {
                    if (/Android/.test(params.appType) || params.isNWJS) {
                        // User is on an Android device, where opening a PDF in a new tab is not sufficient to evade the sandbox
                        // so we need to download the PDF instead
                        var readAndDownloadBinaryContent = function (zimUrl) {
                            return appstate.selectedArchive.getDirEntryByPath(zimUrl).then(function (dirEntry) {
                                if (dirEntry) {
                                    appstate.selectedArchive.readBinaryFile(dirEntry, function (fileDirEntry, content) {
                                        var mimetype = fileDirEntry.getMimetype();
                                        uiUtil.displayFileDownloadAlert(zimUrl, true, mimetype, content);
                                        uiUtil.clearSpinner();
                                    });
                                } else {
                                    return uiUtil.systemAlert('We could not find a PDF document at ' + util.escapeHtml(zimUrl), 'PDF not found');
                                }
                            });
                        };
                        // If the document is in fact an html redirect, we need to follow it first till we get the underlying PDF document
                        if (/\bx?html\b/.test(mimetype)) {
                            appstate.selectedArchive.readUtf8File(dirEntry, function (fileDirEntry, data) {
                                var redirectURL = getMetaRedirectUrl(data);
                                if (redirectURL) {
                                    var contentUrl = pseudoNamespace + redirectURL.replace(/^[^/]+\/\//, '');
                                    return readAndDownloadBinaryContent(contentUrl);
                                } else {
                                    return readAndDownloadBinaryContent(zimUrl);
                                }
                            });
                        } else {
                            return readAndDownloadBinaryContent(zimUrl);
                        }
                    } else {
                        window.open(pathToArticleDocumentRoot + zimUrl, params.windowOpener === 'tab' ? '_blank' : dirEntry.title,
                            params.windowOpener === 'window' ? 'toolbar=0,location=0,menubar=0,width=800,height=600,resizable=1,scrollbars=1' : null);
                    }
                } else {
                    clearFindInArticle();
                    if (/\bx?html\b/i.test(mimetype)) {
                        // We need to remember this page as the last-visted page
                        params.lastPageVisit = dirEntry.namespace + '/' + dirEntry.url + '@kiwixKey@' + appstate.selectedArchive.file.name;
                        if (params.rememberLastPage) {
                            settingsStore.setItem('lastPageVisit', params.lastPageVisit, Infinity);
                            settingsStore.setItem(appstate.selectedArchive.file.name, dirEntry.namespace + '/' + dirEntry.url, Infinity);
                        }
                    }
                    // Handle middle-clicks and ctrl-clicks
                    if (ev.ctrlKey || ev.metaKey || ev.button === 1) {
                        var encodedTitle = encodeURIComponent(dirEntry.getTitleOrUrl());
                        articleWindow = window.open(pathToArticleDocumentRoot + zimUrl,
                            params.windowOpener === 'tab' ? '_blank' : encodedTitle,
                            params.windowOpener === 'window' ? 'toolbar=0,location=0,menubar=0,width=800,height=600,resizable=1,scrollbars=1' : null
                        );
                        // Conditional, because opening a new window can be blocked by the browser
                        if (articleWindow) {
                            appstate.target = 'window';
                            // This throws in the UWP app
                            if (!/UWP/.test(params.appType)) {
                                articleWindow.kiwixType = appstate.target;
                            }
                            articleContainer = articleWindow;
                        }
                        uiUtil.clearSpinner();
                    } else {
                        // Let Replay handle this link
                        anchor.passthrough = true;
                        articleContainer = document.getElementById('articleContent');
                        articleWindow = articleContainer.contentWindow;
                        appstate.target = 'iframe';
                        articleContainer.kiwixType = appstate.target;
                        if (appstate.selectedArchive.zimType === 'zimit2') {
                            // Since we know the URL works, normalize the href (this is needed for zimit2 relative links)
                            // NB We mustn't do this for zimit classic because it breaks wombat rewriting of absolute links!
                            anchor.href = pathToArticleDocumentRoot + zimUrl;
                        }
                        anchor.click();
                        // Poll spinner with abbreviated title
                        uiUtil.pollSpinner('Loading ' + dirEntry.getTitleOrUrl().replace(/([^/]+)$/, '$1').substring(0, 18) + '...');
                        var zimitIframe = appstate.selectedArchive.zimType === 'zimit' ? articleContainer.contentDocument.getElementById('replay_iframe')
                            : appstate.selectedArchive.zimType === 'zimit2' ? articleContainer : null;
                        if (params.cssTheme === 'darkReader' && zimitIframe) {
                            // articleContainer.style.display = 'none';
                            zimitIframe.style.display = 'none';
                            uiUtil.hideSlidingUIElements();
                        }
                    }
                }
            };
            if (dirEntry) {
                processDirEntry(dirEntry);
            } else {
                // If URL has final slash, we need to try it without the slash
                if (/\/$/.test(zimUrl)) {
                    zimUrl = zimUrl.replace(/\/$/, '');
                    return appstate.selectedArchive.getDirEntryByPath(zimUrl).then(function (dirEntry) {
                        if (dirEntry) {
                            processDirEntry(dirEntry);
                        } else {
                            // If dirEntry was still not-found, it's probably an external link, so warn user before opening a new tab/window
                            uiUtil.warnAndOpenExternalLinkInNewTab(null, anchor);
                        }
                    });
                } else {
                    // It's probably an external link, so warn user before opening a new tab/window
                    uiUtil.warnAndOpenExternalLinkInNewTab(null, anchor);
                }
            }
        }).catch(function (err) {
            console.error('Error getting dirEntry for ' + zimUrl, err);
            uiUtil.systemAlert('There was an error looking up ' + util.escapeHtml(zimUrl), 'Error reading directory entry');
        });
    }
}

function handleUnsupportedReplayWorker (unhandledDirEntry) {
    appstate.isReplayWorkerAvailable = false;
    // params.originalContentInjectionMode = params.contentInjectionMode;
    // params.contentInjectionMode = 'jquery';
    // The libzim reader serves content untransformed, bypassing the legacy Zimit transformations, so the pages navigate the
    // app in an endless loop that can lock the UI. We turn it off for this archive by changing params only, so the Settings
    // Store keeps the user's choice, and the ZIMArchive constructor restores it when the next archive is opened
    var libzimSuspended = params.useLibzim;
    if (libzimSuspended) {
        params.useLibzim = false;
        appstate.libzimSuspended = true;
    }
    readArticle(unhandledDirEntry);
    if (!params.hideActiveContentWarning || libzimSuspended) {
        // We only get here for a classic Zimit archive that has to fall back to the legacy reader, so name the type:
        // called with no argument, the warning silently matched none of its branches and nothing was shown [kiwix-js-pwa #928]
        if (!params.hideActiveContentWarning) uiUtil.displayActiveContentWarning('zimit');
        return uiUtil.systemAlert('<p>You are attempting to open a Zimit (classic) archive, ' +
            'which is not fully supported by your browser in ServiceWorker(Local) mode.</p><p>We are using a legacy ' +
            'fallback method to read this archive, but some highly dynamic content may not work.</p>' +
            (libzimSuspended ? '<p>The experimental libzim reader cannot read archives with this method, so it has been turned ' +
            'off for this archive.</p>' : ''),
            'Legacy support for Zimit archives'
        );
    }
}

/**
 * Function that handles a messaging from the Service Worker when using libzim as the backend.
 * It tries to read the content in the backend, and sends it back to the ServiceWorker
 *
 * @param {Event} event The event object of the message channel
 */
function handleMessageChannelForLibzim (event) {
    if (appstate.selectedArchive.libzimReady !== 'ready') {
        return uiUtil.systemAlert("We're sorry, but the experimental libzim file reader isn't ready yet. Please wait a few seconds and try again, or reload the app.");
    }
    // The ServiceWorker asks for some content
    loaded = false;
    var title = event.data.title;
    var messagePort = event.ports[0];
    return appstate.selectedArchive.callLibzimWorker({ action: 'getEntryByPath', path: title, follow: false })
    .then(function (dirEntry) {
        if (dirEntry === null) {
            console.error('Title ' + title + ' not found in archive.');
            messagePort.postMessage({ action: 'giveContent', title: title, content: '' });
        } else if (dirEntry.isRedirect) {
            var redirectPath = dirEntry.redirectPath;
            // Ask the ServiceWorker to send an HTTP redirect to the browser.
            messagePort.postMessage({ action: 'sendRedirect', title: title, redirectUrl: redirectPath });
            // We have to prevent a null load event from firing, or else we get CORS errors blocking the app
            // loaded = true;
        } else {
            // DEV: The libzim worker returns the full path, but the rest of the app expects a dirEntry to carry the namespace
            // and the url separately, and reconstructs the path as namespace + '/' + url (e.g. to store the last-visited page)
            var pathParts = title.match(/^([-ABCHIJMUVWX])\/(.*)$/);
            dirEntry.namespace = pathParts ? pathParts[1] : '';
            dirEntry.url = pathParts ? pathParts[2] : title;
            // DEV: Unlike with custom backend, libzim dirEntries contain a mimetype string rather than a function
            var message = { action: 'giveContent', title: title, content: dirEntry.content, mimetype: dirEntry.mimetype, origin: 'libzim' };
            // The ServiceWorker broadcasts its request to every window controlled by this app, so the content we are serving
            // may well be destined for a window or tab the user opened separately. In that case we must neither track it as
            // our own state nor touch our iframe, or we blank the article the user is still reading [kiwix-js-pwa #572]
            var contentIsForThisIframe = event.data.requestingFrameType !== 'top-level';
            // DEV: Do not be tempted to exclude the legacy Zimit fallback here (by testing appstate.isReplayWorkerAvailable):
            // reading a Zimit (classic) archive with the legacy method and the libzim backend loops whatever we do here, and
            // routing it back to the inline handler below additionally locks the UI, so the Configuration panel cannot be
            // opened to turn the legacy method off again
            var isZimitClassic = appstate.selectedArchive.zimType === 'zimit';
            if (/\bx?html\b/i.test(dirEntry.mimetype) && !dirEntry.isAsset && contentIsForThisIframe) {
                // Update appstate for HTML content, so that link-based navigation is tracked correctly (this is done by
                // addListenersToLink and readArticle with the custom backend, neither of which runs in libzim mode) [kiwix-js #1385]
                appstate.baseUrl = encodeURI(title.replace(/[^/]+$/, ''));
                appstate.expectedArticleURLToBeDisplayed = title;
                // For Zimit (classic) the article is not displayed in this container at all, but in the replay_iframe nested
                // inside it, so we leave the display and the load handling to articleLoader below
                if (!isZimitClassic) {
                    if (articleContainer.kiwixType === 'iframe') articleContainer.style.display = 'none';
                    articleContainer.onload = function () {
                        // if (loaded) return;
                        // articleContainer.style.display = '';
                        // resizeIFrame();
                        // // Trap clicks in the iframe to enable us to work around the sandbox when opening external links and PDFs
                        // articleWindow.removeEventListener('click', filterClickEvent, true);
                        // articleWindow.addEventListener('click', filterClickEvent, true);
                        articleLoadedSW(dirEntry, articleContainer);
                    };
                }
            }
            messagePort.postMessage(message);
            // With Zimit (classic) archives, it is articleLoader that attaches the load handling to the nested replay_iframe,
            // and that unhides that iframe and the sliding UI elements once the replay document has settled. It has to be called
            // for every entry, because comparing the replay document's location is how it detects that the document has navigated.
            // The custom backend does this from handleMessageChannelMessage; nothing did so in libzim mode [kiwix-js #1380]
            if (isZimitClassic && contentIsForThisIframe) {
                articleLoader(dirEntry, dirEntry.mimetype);
            }
        }
    }).catch(function () {
        messagePort.postMessage({ action: 'giveContent', title: title, content: new Uint8Array() });
    });
}

var loadingArticle = '';

/**
 * Function that handles a message of the messageChannel.
 * It tries to read the content in the backend, and sends it back to the ServiceWorker
 *
 * @param {Event} event The event object of the message channel
 */
function handleMessageChannelMessage (event) {
    // We received a message from the ServiceWorker
    loaded = false;
    var title = event.data.title;
    if (appstate.isReplayWorkerAvailable) {
        // Zimit ZIMs store assets with the querystring, so we need to add it!
        title = title + event.data.search;
    } else {
        // Zimit1 (classic) archives store URLs encoded, and also need the URI component (search parameter) if any
        if (params.zimType === 'zimit') {
            title = encodeURI(event.data.title) + event.data.search;
        }
        // If it's an asset, we have to mark the dirEntry so that we don't load it if it has an html MIME type
        var titleIsAsset = /\.(png|gif|jpe?g|svg|css|js|mpe?g|webp|webm|woff2?|eot|mp[43])(\?|$)/i.test(title);
        // For Zimit archives, articles will have a special parameter added to the URL to help distinguish an article from an asset
        if (params.zimType === 'zimit') {
            titleIsAsset = titleIsAsset || !/\??isKiwixHref/.test(title);
        }
        title = title.replace(/\??isKiwixHref/, ''); // Only applies to Zimit archives (added in transformZimit.js)
    }
    if (appstate.selectedArchive.landingPageUrl === title) params.isLandingPage = true;
    var messagePort = event.ports[0];
    if (!anchorParameter && event.data.anchorTarget) anchorParameter = event.data.anchorTarget;
    // Intercept landing page if already transformed (because this might have a fake dirEntry)
    // Note that due to inconsistencies in Zimit archives, we need to test the encoded and the decoded version of the title
    if (transformedHTML && transDirEntry && (title === transDirEntry.namespace + '/' + transDirEntry.url ||
        decodeURIComponent(title) === transDirEntry.namespace + '/' + transDirEntry.url)) {
        var message = {
            action: 'giveContent',
            title: title,
            mimetype: 'text/html'
        };
        postTransformedHTML(message, messagePort, transDirEntry);
        return;
    }
    var readFile = function (dirEntry) {
        if (dirEntry === null) {
            console.warn('Title ' + title.replace(/^(.{1,160}).*/, '$1...') + ' not found in archive.');
            if (!titleIsAsset && appstate.selectedArchive.zimType === 'zimit' && !appstate.isReplayWorkerAvailable) {
                // Use special routine to handle not-found titles for Zimit
                goToArticle(decodeURI(title));
            } else if (title === loadingArticle) {
                goToMainArticle();
            } else {
                // DEV: We send null for the content, so that the ServiceWorker knows that the article was not found (as opposed to being merely empty)
                messagePort.postMessage({ action: 'giveContent', title: title, content: null, zimType: appstate.selectedArchive.zimType });
            }
        } else if (dirEntry.isRedirect()) {
            appstate.selectedArchive.resolveRedirect(dirEntry, function (resolvedDirEntry) {
                var redirectURL = resolvedDirEntry.namespace + '/' + resolvedDirEntry.url;
                // Ask the ServiceWork to send an HTTP redirect to the browser.
                // We could send the final content directly, but it is necessary to let the browser know in which directory it ends up.
                // Else, if the redirect URL is in a different directory than the original URL,
                // the relative links in the HTML content would fail. See #312
                messagePort.postMessage({ action: 'sendRedirect', title: title, redirectUrl: redirectURL });
            });
        // Bypass all processing if we're using the Replay Worker
        } else if (appstate.isReplayWorkerAvailable) {
            // Let's read the content in the ZIM file
            appstate.selectedArchive.readBinaryFile(dirEntry, function (fileDirEntry, content) {
                var mimetype = fileDirEntry.getMimetype();
                // Show the spinner
                var shortTitle = dirEntry.getTitleOrUrl().replace(/^.*?([^/]{3,18})[^/]*\/?$/, '$1 ...');
                if (!/moved/i.test(shortTitle) && !/javascript|image|woff|warc-headers|jsonp?/.test(mimetype)) {
                    uiUtil.pollSpinner(shortTitle);
                }
                // Let's send the content to the ServiceWorker
                var buffer = content.buffer ? content.buffer : content;
                var message = { action: 'giveContent', title: title, content: buffer, mimetype: mimetype, zimType: appstate.selectedArchive.zimType };
                messagePort.postMessage(message);
                // Ensure the article onload event gets attached to the right iframe
                articleLoader(dirEntry, mimetype);
            });
        } else {
            var mimetype = dirEntry.getMimetype();
            var imageDisplayMode = params.imageDisplayMode;
            if (/\b(css|javascript|video|vtt|webm)\b/i.test(mimetype)) {
                var shortTitle = dirEntry.url.replace(/[^/]+\//g, '').substring(0, 18);
                uiUtil.pollSpinner('Getting ' + shortTitle + '...');
            }
            // If it's an HTML type and not an asset, and we're not using pureMode, then we load it in a new page instance
            if (/\bx?html\b/i.test(mimetype) && !appstate.pureMode &&
            !dirEntry.isAsset && !/\.(png|gif|jpe?g|svg|css|js|mpe?g|webp|webm|woff2?|eot|mp[43])(\?|$)/i.test(dirEntry.url)) {
                loadingArticle = title;
                // Intercept files of type html and apply transformations
                var message = {
                    action: 'giveContent',
                    title: title,
                    mimetype: mimetype,
                    imageDisplay: imageDisplayMode
                };
                if (!transformedHTML) {
                    // It's an unstransformed html file, so we need to do some content transforms and wait for the HTML to be available
                    if (!~params.lastPageVisit.indexOf(dirEntry.url)) params.lastPageVisit = '';
                    // Tell the read routine that the request comes from a messageChannel
                    messageChannelWaiting = true;
                    readArticle(dirEntry);
                    setTimeout(postTransformedHTML, 300, message, messagePort, dirEntry);
                } else {
                    postTransformedHTML(message, messagePort, dirEntry);
                }
                return;
            } else {
                loadingArticle = '';
            }
            var cacheKey = appstate.selectedArchive.file.name + '/' + title;
            cache.getItemFromCacheOrZIM(appstate.selectedArchive, cacheKey, dirEntry).then(function (content) {
                if (params.zimType === 'zimit' && (loadingArticle || /\bx?html/.test(mimetype) && /window._WBWombat/.test(content))) {
                    // We need to work around the redirection script in all Zimit HTML files in case we're loading the HTML in a frame
                    // or as a new window
                    content = content.replace(/!(window._WBWombat)/, '$1');
                }
                // Let's send the content to the ServiceWorker
                var buffer = content.buffer ? content.buffer : content;
                var message = {
                    action: 'giveContent',
                    title: title,
                    mimetype: mimetype,
                    imageDisplay: imageDisplayMode,
                    content: buffer
                };
                if (dirEntry.nullify) {
                    message.content = '';
                } else if (!params.windowOpener && /\/pdf\b/.test(mimetype)) {
                    // This is a last gasp attempt to avoid a CSP violation with PDFs. If windowOpener is set, then they should open
                    // in a new window, but if user has turned that off, we need to offer PDFs as a download
                    uiUtil.displayFileDownloadAlert(title, true, mimetype, content);
                    uiUtil.clearSpinner();
                    return;
                }
                messagePort.postMessage(message);
            });
        }
    };
    if (params.zimType === 'zimit' && !appstate.isReplayWorkerAvailable) {
        title = title.replace(/^([^?]+)(\?[^?]*)?$/, function (m0, m1, m2) {
            // Note that Zimit ZIMs store ZIM URLs encoded, but SOME incorrectly encode using encodeURIComponent, instead of encodeURI!
            return m1.replace(/[&]/g, '%26').replace(/,/g, '%2C') + (m2 || '');
        });
    }
    // Intercept YouTube video requests
    if (params.zimType === 'zimit' && !appstate.isReplayWorkerAvailable && /youtubei.*player/.test(title)) {
        var cns = appstate.selectedArchive.getContentNamespace();
        var newTitle = (cns === 'C' ? 'C/' : '') + 'A/' + 'youtube.com/embed/' + title.replace(/^[^?]+\?key=([^&]+).*/, '$1');
        newTitle = 'videoembed/' + newTitle; // This is purely to match the regex in transformZimit
        transformZimit.transformVideoUrl(newTitle, articleDocument, function (newVideoUrl) {
            // NB this will intentionally fail, as we don't want to look up content yet
            return newVideoUrl;
        });
        return;
    }
    appstate.selectedArchive.getDirEntryByPath(title).then(function (dirEntry) {
        if (dirEntry) dirEntry.isAsset = titleIsAsset;
        return readFile(dirEntry);
    }).catch(function (err) {
        console.error('Failed to read ' + title, err);
        messagePort.postMessage({ action: 'giveContent', title: title, content: new Uint8Array(), zimType: appstate.selectedArchive.zimType });
    });
}

function postTransformedHTML (thisMessage, thisMessagePort, thisDirEntry) {
    if (transformedHTML && /<html[^>]*>/i.test(transformedHTML)) {
        // Because UWP app window can only be controlled from the Service Worker, we have to allow all images
        // to be called from any external windows. NB messageChannelWaiting is only true when user requested article from a UWP window
        if (/UWP/.test(params.appType) && (appstate.target === 'window' || messageChannelWaiting) &&
            params.imageDisplay) { thisMessage.imageDisplay = 'all'; }
        // We need to do the same for Gutenberg and PHET ZIMs
        if (params.imageDisplay && (/gutenberg|phet/i.test(appstate.selectedArchive.file.name)
            // || params.isLandingPage
            )) {
            thisMessage.imageDisplay = 'all';
        }
        // Let's send the content to the ServiceWorker
        thisMessage.content = transformedHTML;
        transformedHTML = '';
        transDirEntry = null;
        loaded = false;
        // If loading the iframe, we can hide the frame for UWP apps (for others, the doc should already be hidden)
        // NB Test for messageChannelWaiting filters out requests coming from a UWP window
        if (articleContainer.kiwixType === 'iframe' && !messageChannelWaiting) {
            if (/UWP/.test(params.appType)) {
                articleContainer.style.display = 'none';
                setTimeout(function () {
                    if (!loaded) articleLoadedSW(thisDirEntry, articleContainer);
                }, 800);
            }
            articleContainer.onload = function () {
                if (!loaded) articleLoadedSW(thisDirEntry, articleContainer);
            };
        } else {
            // New windows do not respect the onload event because they've been pre-populated,
            // so we have to simulate this event (note potential for race condition if timeout is too short)
            // NB The UWP app cannot control the opened window, so it can only be controlled by the Service Worker
            setTimeout(function () {
                uiUtil.clearSpinner();
            }, 2000);
            if (!/UWP/.test(params.appType)) {
                setTimeout(function () {
                    if (!loaded) articleLoadedSW(thisDirEntry, articleContainer);
                }, 400);
            }
        }
        thisMessagePort.postMessage(thisMessage);
        messageChannelWaiting = false;
        // Failsafe to turn off spinner
        setTimeout(function () {
            uiUtil.clearSpinner();
        }, 5000);
    } else if (messageChannelWaiting) {
        setTimeout(postTransformedHTML, 500, thisMessage, thisMessagePort, thisDirEntry);
    }
}

// Compile some regular expressions needed to modify links

// Pattern to find the path in a url
var regexpPath = /^(.*\/)[^/]+$/;

// Pattern to find a ZIM URL (with its namespace) - see https://wiki.openzim.org/wiki/ZIM_file_format#Namespaces
params.regexpZIMUrlWithNamespace = /^[./]*([-ABCHIJMUVWX]\/.+)$/;

// The case-insensitive regex below finds images, scripts, and stylesheets with ZIM-type metadata and image namespaces.
// It first searches for <img, <script, <link, etc., then scans forward to find, on a word boundary, either src=["'] or href=["']
// (ignoring any extra whitespace), and it then tests the path of the URL with a non-capturing negative lookahead (?!...) that excludes
// absolute URIs with protocols that conform to RFC 3986 (e.g. 'http:', 'data:'). It then captures the whole of the URL up until any
// querystring (? character) which (if it is exists) is captured with its contents in another group. The regex then tests for the end
// of the URL with the opening delimiter (" or ', which is capture group \3) or a hash character (#). When the regex is used below, it
// will be further processed to calculate the ZIM URL from the relative path. This regex can cope with legitimate single quote marks (') in the URL.
params.regexpTagsWithZimUrl = /(<(?:img|script|link)\b[^>]*?\s)(?:src|href)(\s*=\s*(["']))(?![a-z][a-z0-9+.-]+:)(.+?)(\?.*?)?(?=\3|#)([\s\S]*?>)/ig;

// Similar to above, but tailored for Zimit links
// params.regexpZimitLinks = /(<(?:a|img|script|link|track)\b[^>]*?\s)(?:src|href)(=(["']))(?!#)(.+?)(?=\3|\?|#)([\s\S]*?>)/ig;

// Regex below tests the html of an article for active content [kiwix-js #466]
// It inspects every <script> block in the html and matches in the following cases: 1) the script is of type "module"; 2) the script
// loads a UI application called app.js, init.js, or other common scripts found in unsupported ZIMs; 3) the script block has inline
// content that does not contain "importScript()", "toggleOpenSection" or an "articleId" assignment (these strings are used widely in our
// fully supported wikimedia ZIMs, so they are excluded); 4) the script block is not of type "math" (these are MathJax markup scripts used
// extensively in Stackexchange ZIMs). Note that the regex will match ReactJS <script type="text/html"> markup, which is common in unsupported
// packaged UIs, e.g. PhET ZIMs.
var regexpActiveContent = /<script\b(?:(?![^>]+src\b)|(?=[^>]*type=["']module["'])|(?=[^>]+src\b=["'][^"']*?\b(?:app|init|ractive|l1[08]9)\.js))(?![^<]+(?:importScript\(\)|toggleOpenSection|articleId\s?=\s?['"]|window.NREUM))(?![^>]+type\s*=\s*["'](?:math\/|[^"']*?math))/i;

// DEV: The regex below matches ZIM links (anchor hrefs) that should have the html5 "donwnload" attribute added to
// the link. This is currently the case for epub and pdf files in Project Gutenberg ZIMs -- add any further types you need
// to support to this regex. The "zip" has been added here as an example of how to support further filetypes
var regexpDownloadLinks = /^.*?\.epub([?#]|$)|^.*?\.pdf([?#]|$)|^.*?\.odt([?#]|$)|^.*?\.zip([?#]|$)/i;

// This matches the data-kiwixurl of all <link> tags containing rel="stylesheet" or "...icon" in raw HTML unless commented out
var regexpSheetHref = /(<link\s+(?=[^>]*rel\s*=\s*["'](?:stylesheet|[^"']*icon))[^>]*(?:href|data-kiwixurl)\s*=\s*["'])([^"']+)(["'][^>]*>)(?!\s*--\s*>)/ig;

// A regex to find an HTML redirect stub, i.e. <meta http-equiv="refresh" content="0;url=...">, capturing the content
// attribute's value in whichever group matches the way it is quoted. The lookahead allows the two attributes to appear
// in either order
var regexpMetaRedirect = /<meta\b(?=[^>]*\bhttp-equiv\s*=\s*["']?refresh\b)[^>]*\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s">]+))/i;
// A regex to match the HTML character references that may appear in an attribute value
var regexpHtmlEntities = /&(?:#(\d+)|#[xX]([\da-fA-F]+)|(amp|apos|quot|lt|gt));/g;

// This matches a loading="lazy" attribute on an img tag, capturing everything before it so that a replace can drop the
// attribute alone. NB the value has to be matched in full: an unanchored "lazy" would eat the first four characters of
// a value such as "lazyload" and leave the rest of it welded to the tag name
var regexpLazyLoadingAttribute = /(<img\b[^>]*?)\sloading\s*=\s*(?:"lazy"|'lazy'|lazy(?=[\s>]))/gi;

// A string to hold any anchor parameter in clicked ZIM URLs (as we must strip these to find the article in the ZIM)
var anchorParameter;
// Counts consecutive HTML redirects we have followed, so that a circular chain of redirect stubs cannot loop forever
var htmlRedirectHops = 0;

/**
 * Decodes the HTML character references in the given string, as a browser would do before acting on an attribute value
 * DEV: We deliberately decode with a regex rather than with innerHTML, because the string comes from ZIM content, which
 * we cannot assume to be trustworthy, and assigning it to innerHTML could cause embedded markup to be parsed
 *
 * @param {String} str The string to decode
 * @returns {String} The decoded string
 */
function decodeHtmlEntities (str) {
    var namedEntities = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>' };
    return str.replace(regexpHtmlEntities, function (match, decimal, hex, name) {
        return name ? namedEntities[name] : String.fromCharCode(parseInt(decimal || hex, decimal ? 10 : 16));
    });
}

/**
 * Extracts the target URL from an HTML redirect stub, i.e. an article whose only content is a meta refresh directive
 * pointing at the real article
 *
 * @param {String} html The HTML of the article to test for a redirect
 * @returns {String|null} The URL the article redirects to, or null if it does not declare one
 */
function getMetaRedirectUrl (html) {
    var meta = html.match(regexpMetaRedirect);
    if (!meta) return null;
    // Only one of the three alternatives can have matched, according to how the attribute value was quoted. We decode
    // before extracting the URL, so that any escaped quote delimiters are stripped with the literal ones below
    var content = decodeHtmlEntities(meta[1] || meta[2] || meta[3] || '');
    var url = content.match(/;\s*url\s*=\s*(.+)$/i);
    // A refresh directive with no URL simply reloads the document, so it is not a redirect
    return url ? url[1].replace(/^["']+|["']+$/g, '').trim() : null;
}

params.containsMathTexRaw = false;
params.containsMathTex = false;
params.containsMathSVG = false;

/**
 * Display the the given HTML article in the web page,
 * and convert links to javascript calls
 * NB : in some error cases, the given title can be null, and the htmlArticle contains the error message
 * @param {DirEntry} dirEntry The Directory Entry of the article
 * @param {String} htmlArticle The decoded HTML of the article
 */
function displayArticleContentInContainer (dirEntry, htmlArticle) {
    // if (! isDirEntryExpectedToBeDisplayed(dirEntry)) {
    //    return;
    // }

    // TESTING
    console.log('** HTML received for article ' + dirEntry.url + ' **');

    if (!/\bx?html\b/.test(dirEntry.getMimetype())) {
        // Ensure the window target is permanently stored as a property of the articleWindow (since appstate.target can change)
        articleWindow.kiwixType = appstate.target;
        // Scroll the old container to the top
        articleWindow.scrollTo(0, 0);
        // Write an empty HTML document to wrap the content, then insert the content as text, so that it is displayed verbatim
        // and never parsed as markup
        var articleDoc = articleWindow.document;
        articleDoc.open();
        articleDoc.write('<html><body style="color:yellow;background:darkblue;"><pre></pre></body></html>');
        articleDoc.close();
        articleDoc.querySelector('pre').textContent = htmlArticle;
        return;
    }
    // If we find a stylesheet beginning with a root-relative link ('/something.css'), then we're in a very old legacy ZIM
    params.isLegacyZIM = false;
    if (params.zimType === 'open') {
        params.isLegacyZIM = /<link\b[^>]+href\s*=\s*["']\/[^."']+\.css["']/i.test(htmlArticle);
    }
    // A historical ZIM gives the paths to its assets as root-relative URLs, which are not parsed in Service Worker
    // mode, so switch to Restricted mode (which parses them more leniently) and read the article again. The banner
    // explaining the switch is raised by the gate below on that second pass, when the mode is no longer 'serviceworker'.
    // DEV: The switch is deliberately to params only, exactly as when the user declines the trust prompt in
    // verifyLoadedArchive(): the Settings Store keeps the user's real choice, so opening any non-legacy archive
    // afterwards restores it (see the block at the head of archiveReadyCallback). It is also deliberately outside the
    // gate below, whose Service Worker mode conditions are about the app's own image and HTML processing, and so left
    // a historical ZIM entirely unhandled at default settings [kiwix-js-pwa #902]
    if (params.isLegacyZIM && params.contentInjectionMode === 'serviceworker') {
        console.debug('Historical ZIM detected: switching to Restricted mode so that its stylesheets can be found');
        params.contentInjectionMode = 'jquery';
        document.getElementById('jQueryModeRadio').checked = true;
        // The gate below only lets the landing page raise a warning, but an archive reopened at its last visited
        // page never reaches it, so flag the switch to be announced on the second pass whatever page we are on
        appstate.legacyModeSwitched = true;
        return readArticle(dirEntry);
    }
    params.isLandingPage = appstate.selectedArchive.landingPageUrl === dirEntry.namespace + '/' + dirEntry.url
        ? true : params.isLandingPage;
    // Due to fast article retrieval algorithm, we need to embed a reference to the landing page in the html
    if (params.isLandingPage && !/<html[^>]*islandingpage/i.test(htmlArticle)) {
        htmlArticle = htmlArticle.replace(/(<html[^>]*)>/i, '$1 data-kiwixid="islandingpage">');
    }

    // Display Bootstrap warning alert if the landing page contains active content
    if (!params.hideActiveContentWarning && (params.isLandingPage || appstate.legacyModeSwitched ||
        appstate.selectedArchive.zimitStartPage === dirEntry.namespace + '/' + dirEntry.url) &&
        (params.contentInjectionMode === 'jquery' || params.manipulateImages || params.allowHTMLExtraction || /zimit/.test(appstate.selectedArchive.zimType))) {
        if (params.isLegacyZIM || regexpActiveContent.test(htmlArticle)) {
            // Exempted scripts: active content warning will not be displayed if any listed script is in the html [kiwix-js #889]
            if (params.isLegacyZIM || !/<script\b[^'"]+['"][^'"]*?mooc\.js/i.test(htmlArticle)) {
                // DEV: This delay must stay longer than the 1200ms timeout for displayHiddenBlockElements(), whose scroll
                // nudge (to trigger lazy loading) would otherwise dismiss the warning as soon as it appears [kiwix-js-pwa #1053]
                setTimeout(function () {
                    uiUtil.displayActiveContentWarning(params.isLegacyZIM ? 'legacy' : params.zimType);
                }, 1500);
            }
        }
    }
    // The switch is explained once, on the pass that follows it: clear the flag whether or not the conditions
    // above were met, so that it cannot raise a warning on some later article of the same archive
    appstate.legacyModeSwitched = false;

    // App appears to have successfully launched
    params.appIsLaunching = false;

    // Calculate the current article's ZIM baseUrl to use when processing relative links
    // (duplicated because we sometimes bypass readArticle above)
    params.baseURL = encodeURI(dirEntry.namespace + '/' + dirEntry.url.replace(/[^/]+$/, ''));
        // URI-encode anything that is not a '/'
        // .replace(/[^/]+/g, function(m) {
        //     return encodeURIComponent(m);
        // });

    // Handle HTML redirect stubs, i.e. articles whose only content is a <meta http-equiv="refresh"> pointing at the real
    // article. In Restricted mode the iframe document is article.html, so the URL in the meta is relative to the app, not
    // to the ZIM: if we let the browser follow it, the iframe navigates out of the app and we get a 404. Instead we
    // neutralize the refresh and resolve the target to a ZIM URL ourselves, exactly as we do for a clicked link. In
    // Service Worker mode the iframe URL is the ZIM path, so the same relative URL resolves correctly and the refresh is
    // left to work natively [kiwix-js #1405, kiwix-js-pwa #931]
    if (params.contentInjectionMode === 'jquery') {
        var metaRedirectUrl = getMetaRedirectUrl(htmlArticle);
        // Neutralize the refresh unconditionally: if we cannot resolve the target below, the browser must not follow it either
        htmlArticle = htmlArticle.replace(/(<meta\b[^>]*?)http-equiv(\s*=\s*["']?refresh)/ig, '$1data-kiwix-refresh$2');
        // We exclude Zimit archives (of either generation), whose URLs need the dedicated transformations in
        // parseAnchorsJQuery below: for those we simply display the stub, and the user can click the link it contains
        if (metaRedirectUrl && params.zimType === 'open' && htmlRedirectHops < 5) {
            htmlRedirectHops++;
            anchorParameter = metaRedirectUrl.match(/#([^#;]+)$/);
            anchorParameter = anchorParameter ? anchorParameter[1] : '';
            // NB deriveZimUrlFromRelativeUrl strips any anchor and returns a decoded URL, which is what goToArticle expects
            return goToArticle(uiUtil.deriveZimUrlFromRelativeUrl(metaRedirectUrl, params.baseURL));
        }
        // We are displaying a real article, so reset the redirect counter
        htmlRedirectHops = 0;
    }

    // Since page has been successfully loaded, store it in the browser history
    if (params.contentInjectionMode === 'jquery') pushBrowserHistoryState(dirEntry.namespace + '/' + dirEntry.url);
    // In Service Worker mode, the visit is recorded once the document has loaded (see articleLoadedSW)
    if (params.contentInjectionMode === 'jquery' && !params.isLandingPage) recordVisitedArticle(dirEntry.namespace + '/' + dirEntry.url, '', dirEntry);
    // Store for fast retrieval
    params.lastPageVisit = dirEntry.namespace + '/' + dirEntry.url + '@kiwixKey@' + appstate.selectedArchive.file.name;
    settingsStore.setItem('lastPageVisit', (params.rememberLastPage ? params.lastPageVisit : ''), Infinity);
    cache.setArticle(appstate.selectedArchive.file.name, dirEntry.namespace + '/' + dirEntry.url, htmlArticle, function () {});
    params.htmlArticle = htmlArticle;

    // Get the page theme type (desktop / mobile)
    appstate.zimThemeType = /<link\b[^>]+(?:minerva|mobile)/i.test(htmlArticle) ? 'mobile' : 'desktop';
    appstate.zimThemeType = /<link\b[^>]+(?:-\/s\/style\.css|vector)/i.test(htmlArticle) ? 'desktop' : appstate.zimThemeType;

    // Replaces ZIM-style URLs of img, script, link and media tags with a data-kiwixurl to prevent 404 errors [kiwix-js #272 #376]
    // This replacement also processes the URL relative to the page's ZIM URL so that we can find the ZIM URL of the asset
    // with the correct namespace (this works for old-style -,I,J namespaces and for new-style C namespace)
    if (params.linkToWikimediaImageFile && !params.isLandingPage && /(?:wikipedia|wikivoyage|wiktionary|mdwiki)_/i.test(appstate.selectedArchive.file.name)) {
        var wikiLang = appstate.selectedArchive.file.name.replace(/(?:wikipedia|wikivoyage|wiktionary|mdwiki)_([^_]+).+/i, '$1');
        var wikimediaZimFlavour = appstate.selectedArchive.file.name.replace(/_.+/, '');
    }
    var newBlock;
    var assetZIMUrlEnc;
    var indexRoot = window.location.pathname.replace(/[^/]+$/, '') + encodeURI(appstate.selectedArchive.file.name) + '/';
    if (params.contentInjectionMode == 'jquery') {
        htmlArticle = htmlArticle.replace(params.regexpTagsWithZimUrl, function (match, blockStart, equals, quote, relAssetUrl, querystring, blockClose) {
            // Don't process data URIs (yet)
            if (/data:image/i.test(relAssetUrl)) return match;
            // We need to save the query string if any for Zimit-style archives
            querystring = querystring || '';
            if (/zimit/.test(params.zimType)) {
                assetZIMUrlEnc = relAssetUrl.replace(indexRoot, '');
                assetZIMUrlEnc = assetZIMUrlEnc + querystring;
            }
            if (params.zimType !== 'zimit') {
                // DEV: Note that deriveZimUrlFromRelativeUrl produces a *decoded* URL (and incidentally would remove any URI component
                // if we had captured it). We therefore re-encode the URI with encodeURI (which does not encode forward slashes) instead
                // of encodeURIComponent.
                assetZIMUrlEnc = encodeURI(uiUtil.deriveZimUrlFromRelativeUrl(relAssetUrl, params.baseURL));
            }
            newBlock = blockStart + 'data-kiwixurl' + equals + assetZIMUrlEnc + blockClose;
            // Replace any srcset with data-kiwixsrcset
            newBlock = newBlock.replace(/\bsrcset\s*=/, 'data-kiwixsrcset=');
            // For Wikipedia archives, hyperlink the image to the File version
            if (wikiLang && /^<img/i.test(blockStart) && !/usemap=|math-fallback-image/i.test(match)) {
                newBlock = '<a href="https://' + (wikimediaZimFlavour !== 'mdwiki' ? wikiLang + '.' : '') + wikimediaZimFlavour +
                    '.org/wiki/File:' + assetZIMUrlEnc.replace(/^.+\/([^/]+?\.(?:jpe?g|svg|png|gif))[^/]*$/i, '$1') +
                    '" target="_blank">' + newBlock + '</a>';
            }
            return newBlock;
        });
        // We also need to process data:image/webp if the browser needs the WebPMachine
        if (webpMachine) htmlArticle = htmlArticle.replace(/(<img\b[^>]*?\s)src(\s*=\s*["'])(?=data:image\/webp)([^"']+)/ig, '$1data-kiwixurl$2$3');
        // Remove any empty media containers on page (they can cause layout issue in Restricted mode)
        htmlArticle = htmlArticle.replace(/(<(audio|video)\b(?:[^<]|<(?!\/\2))+<\/\2>)/ig, function (p0) {
            return /(?:src|data-kiwixurl)\s*=\s*["']/.test(p0) ? p0 : '';
        });
    } else if (wikiLang || params.manipulateImages) {
        htmlArticle = htmlArticle.replace(params.regexpTagsWithZimUrl, function (match, blockStart, equals, quote, relAssetUrl, querystring, blockClose) {
            // Don't process data URIs (yet)
            if (/data:image/i.test(relAssetUrl)) return match;
            newBlock = match;
            // Add the kiwix-display directive so that the SW sends a dummy image instead
            if (params.manipulateImages && params.imageDisplay !== 'all' && /^<img/i.test(blockStart)) {
                newBlock = newBlock.replace(relAssetUrl, relAssetUrl + '?kiwix-display');
            }
            if (wikiLang) {
                // For Wikipedia archives, hyperlink the image to the File version
                var assetZIMUrl = decodeURIComponent(relAssetUrl);
                if (/^<img/i.test(blockStart) && !/usemap=|math-fallback-image/i.test(match)) {
                    newBlock = '<a href="https://' + (wikimediaZimFlavour !== 'mdwiki' ? wikiLang + '.' : '') + wikimediaZimFlavour +
                        '.org/wiki/File:' + assetZIMUrl.replace(/^.+\/([^/]+?\.(?:jpe?g|svg|png|gif))[^/]*$/i, '$1') +
                        '" target="_blank">' + newBlock + '</a>';
                }
            }
            return newBlock;
        });
    }

    if (params.zimType === 'open') {
        // Some documents (e.g. Ray Charles Index) can't be scrolled to the very end, as some content remains benath the footer
        // so add some whitespace at the end of the document
        htmlArticle = htmlArticle.replace(/(<\/body>)/i, '\r\n<p>&nbsp;</p><p>&nbsp;</p><p>&nbsp;</p><p>&nbsp;</p>\r\n$1');
        htmlArticle = htmlArticle.replace(/(dditional\s+terms\s+may\s+apply\s+for\s+the\s+media\s+files[^<]+<\/div>\s*)/i, '$1\r\n<h1></h1><p>&nbsp;</p><p>&nbsp;</p><p>&nbsp;</p>\r\n');
        // Masonry-style grid pages (the all-image landing pages of flavoured Wikimedia ZIMs, and older main pages that
        // pull in masonry.min.js) size their thumbnails with `.item img { width: 100%; height: auto }`, and the ZIM
        // gives the img tags no width or height attributes. Until an image's bytes arrive it therefore has no intrinsic
        // aspect ratio, so `height: auto` resolves to zero in Firefox. Masonry then measures every card at zero height,
        // stacks them all in the first column and sets `#content { height: 0 }`, at which point the `overflow: hidden`
        // on that container clips the cards out of existence. The images are `loading="lazy"`, so once clipped they can
        // never intersect the viewport, never load, never gain dimensions, and Masonry is never asked to measure again:
        // the page stays blank. Chrome escapes the deadlock only because it falls back to the 300x150 default object
        // size, which happens to give the cards a plausible height on the first pass. Supplying a fallback ratio breaks
        // the deadlock at the measuring step, in every engine. NB `aspect-ratio: auto <ratio>` means "use the image's
        // own ratio once it has one, otherwise this", so it governs the pre-load box only.
        // DEV: this is injected ahead of the stylesheets resolved further down, but no main page stylesheet sets
        // aspect-ratio, so there is nothing for it to lose a specificity tie to [kiwix-js-pwa #946]
        // NB the grid markup is required, not merely one of the identifying markers: an ordinary article can pull in
        // masonry.min.js without being a grid at all (www/C/Wikipedia%3AWikiProject_Medicine/Open_Textbook_of_Medicine2
        // is one such), and stripping the lazy loading from an article's images would make it load them all eagerly for
        // no reason. This mirrors the runtime gate in kickMasonryRelayout, so the two cannot disagree
        var isMasonryGridPage = /<a\b[^>]*\bclass\s*=\s*["'][^"']*\bitem\b/i.test(htmlArticle) &&
            (/<body\b[^>]*\bclass\s*=\s*["'][^"']*\barticle-list-home\b/i.test(htmlArticle) ||
            /<script\b[^>]*\bsrc\s*=\s*["'][^"']*masonry(?:\.min)?\.js/i.test(htmlArticle));
        if (isMasonryGridPage) {
            var lazyCount = (htmlArticle.match(regexpLazyLoadingAttribute) || []).length;
            console.debug('Masonry grid page ' + dirEntry.namespace + '/' + dirEntry.url + ' | landingPage: ' +
                params.isLandingPage + ' | manipulateImages: ' + params.manipulateImages + ' | useLibzim: ' +
                !!params.useLibzim + ' | cssCache: ' + params.cssCache + ' | imageDisplayMode: ' + params.imageDisplayMode);
            htmlArticle = htmlArticle.replace(/(<\/head>)/i, '<style>.item img { aspect-ratio: auto 3 / 2; }</style>\r\n$1');
            // Firefox evaluates loading="lazy" against the layout as it stood before Masonry repositioned every card,
            // and does not re-evaluate when the layout later changes, so the thumbnails sit unloaded until the user
            // scrolls by hand. These pages are a grid of thumbnails and nothing else, so there is nothing worth
            // deferring. NB where the app extracts images itself, prepareImagesServiceWorker strips this attribute
            // already, but it is never reached on a landing page unless params.manipulateImages is set
            htmlArticle = htmlArticle.replace(regexpLazyLoadingAttribute, '$1');
            console.debug('Injected fallback aspect-ratio into head and stripped loading="lazy" from ' +
                lazyCount + ' of ' + (htmlArticle.match(/<img\b/gi) || []).length + ' images');
        }
        var i;
        // Dirty patches that improve performance or layout with Wikimedia ZIMs. DEV: review regularly and remove when no longer needed.
        if (appstate.wikimediaZimLoaded && params.cssCache) {
            // Reduce weight of unused JS archives for mediawiki ZIMs and troublesome JS in mobile-html endpoint ZIMs. This patch also removes mediawiki.page.ready.js which breakds the iframe kiwix-js #972
            htmlArticle = htmlArticle.replace(/<script\b[^<]+src=["'][^"']*(mediawiki|wikimedia|jquery|configvars|startup|visibilitytoggles|site|enhancements|scribunto|ext\.math|\.player|webp(?:Handler|Hero))[^"']*\.js\b[^<]+<\/script>/gi, '');
            // Hide title on landing pages
            if (params.isLandingPage) {
                // Remove the main title if it contains kiwix or popo
                htmlArticle = htmlArticle.replace(/<h1\s(?:[^<]|<(?!\/h1>))+?(?:kiwix|popo)(?:[^<]|<(?!\/h1>))+?<\/h1>\s?/i, '');
                // Remove any User:Popo spans
                htmlArticle = htmlArticle.replace(/<span\b[^>]+>[^/]*?User:Popo[^<]+<\/span>\s*/i, '');
                // Remove any initial div containing user:.*kiwix
                htmlArticle = htmlArticle.replace(/<div\b(?:[^<]|<(?!div|\/div>))+?user:[^<]*kiwix(?:[^<]|<(?!\/div>))+?<\/div>/i, '');
            }
            // Remove wm_mobile_override script that intercepts all clicks and causes CORS errors
            htmlArticle = htmlArticle.replace(/<script\b[^>]+wm_mobile_override_script\.js[^<]*<\/script>/i, '');
            // Edit sidebar style to make it an infobox
            htmlArticle = htmlArticle.replace(/(<table\s+class=["'][^"']*)sidebar\s/gi, '$1infobox ');
            // Remove the script.js that closes top-level sections if user requested this
            if (params.openAllSections) htmlArticle = htmlArticle.replace(/<script\b[^>]+-\/(j\/js_modules\/)?script\.js"[^<]*<\/script>/i, '');
            // @TODO Remove when fixed in https://github.com/openzim/mwoffliner/issues/1872
            // Add missing title to WikiMedia articles for post June 2023 scrapes, also post-June 2025
            htmlArticle = !params.isLandingPage && !/<h1\b[^>]+(?:section-heading|section-title|article-header|first-heading)/i.test(htmlArticle) ? htmlArticle.replace(/(<section\sdata-mw-section-id="0"[^>]+>\s*)/i, '$1<h1 style="margin:10px 0">' + dirEntry.getTitleOrUrl().replace(/&lt;/g, '<') + '</h1>') : htmlArticle;
            // Remove hard-coded image widths for new mobile-html endpoint ZIMs
            htmlArticle = htmlArticle.replace(/(<div\s+class=['"]thumb\stright['"][^<]+?<div\s+class=['"]thumbinner['"]\s+style=['"])width:\s*642px([^<]+?<img\s[^>]+?width=)[^>]+?height=['"][^'"]+?['"]/ig, '$1$2"320px"');
            htmlArticle = htmlArticle.replace(/(<img\s[^>]+(?:min-width:\s*|width=['"]))(\d+px)([^>]+>\s*<div\b[^>]+style=['"])/ig, '$1$2$3max-width: $2; ');
            // Remove reference to unusued pcs scripts (onBodyStart and onBodyEnd) in mobile-html endpoint ZIMs (causes unhandled type error)
            htmlArticle = htmlArticle.replace(/<script[^>]*>[^<]*pcs\.c1\.Page\.onBody[^<]+<\/script>\s*/ig, '');
            // Remove hard-coded width of 1em in table.infobox
            htmlArticle = htmlArticle.replace(/(<table\s[^>]*class=["']infobox[^>]+?style=["'][^"']*width:\s*)1(em;?)([^"']*?["'])/i, '$116$2$3');
            // Convert section tags to details tags if we're not on the landing page and if the ZIM style is mobile
            if (!params.isLandingPage && (appstate.zimThemeType === 'mobile' || params.cssSource === 'mobile') &&
                (/<section\b[^>]*data-mw-section-id=["'][1-9]/i.test(htmlArticle) || /<div\sclass=["']mw-heading[^>]*>/i.test(htmlArticle))) {
                // We have to loop because regex only matches innermost <section>...</section>
                if (/<section\b[^>]*data-mw-section-id=["'][1-9]/i.test(htmlArticle)) {
                    for (i = 5; i--;) {
                        htmlArticle = htmlArticle.replace(/<section\b([^>]*data-mw-section-id=["'][1-9][^>]*)>((?:(?=([^<]+))\3|<(?!section\b[^>]*>))*?)<\/section>/ig, function (m0, m1, m2) {
                            var summary = m2.replace(/(?:<div\s+class=["'](?:pcs-edit|mw-heading)[^>]+>)?(<(h[2-9])\b[^>]*>(?:[^<]|<(?!\2))+?<\/\2>)(?:<\/div>)?/i, '<summary class="section-heading collapsible-heading">$1</summary>');
                            return '<details ' + m1 + '>' + summary + '</details>';
                        });
                        // We can stop iterating if all sections are consumed
                        if (!/<section\b[^>]*data-mw-section-id=["'][1-9]/i.test(htmlArticle)) break;
                    }
                } else {
                    // We're dealing with an ActionParse ZIM that doesn't have section tags, so we convert the divs with mw-heading class to details-summary
                    htmlArticle = htmlArticle.replace(/<div class=["']mw-heading[^>]*>\s*(<h([2-9])(?:[^<]|<(?!\/h\2))+?<\/h\2>)(\s*<\/div>)((?:[^<]|<(?!div class=['"]mw-heading|\/div>\s*<!--htdig_noindex))+)/ig,
                        '<details><summary class="section-heading collapsible-heading">$1</summary>$4\r\n</details>\r\n');
                }
            }
        } else if (appstate.wikimediaZimLoaded && params.openAllSections) {
            // Remove incompatible webP handler that breaks on some Edge Legacy and conflicts with own webP handler
            // @TODO It appears webpHandler is loaded by script.js, so this line and equivalent in block above may be redundant. Check for latest ZIMs.
            // Maybe older ZIMs loaded them direct?
            htmlArticle = htmlArticle.replace(/<script\b[^>]+src=["'][^"']*(webp(?:Handler|Hero))[^"']*\.js\b[^<]+<\/script>/gi, '');
            htmlArticle = htmlArticle.replace(/<script\b[^>]+-\/(j\/js_modules\/)?script\.js"[^<]*<\/script>/i, '');
        }

        // Add a fake favicon to prevent the browser making a useless search for one
        if (!/<link\s[^>]*rel=["']icon["']/.test(htmlArticle)) htmlArticle = htmlArticle.replace(/(<head\b[^>]*>)(\s*)/i, '$1<link rel="icon" href="data:,">$2');

        // Gutenberg ZIMs try to initialize before all assets are fully loaded. Affect UWP app.
        htmlArticle = htmlArticle.replace(/(<body\s[^<]*onload=(['"]))([^'"]*init\([^'"]+showBooks\([^'"]+)\2/i, '$1setTimeout(function () {$3}, 300);$2');

        if (appstate.zimThemeType === 'mobile') {
            // Put misplaced hatnote headers inside <h1> block back in correct position @TODO remove this when fixed in mw-offliner
            var hatnote;
            var hatnotes = [];
            do {
                hatnote = util.matchOuter(htmlArticle, '<div\\b[^>]+\\b(?:hatnote|homonymie|dablink)\\b', '</div>\\s*', 'i');
                if (hatnote && hatnote.length) {
                    // Ensure the next matching hatnote is under h1
                    if (/<h1\b(?:[^<]|<(?!h2))+<div\b[^>]+\b(?:hatnote|homonymie|dablink)\b/i.test(htmlArticle)) {
                        htmlArticle = htmlArticle.replace(hatnote[0], '');
                        hatnotes.push(hatnote[0]);
                    } else {
                        break;
                    }
                }
            } while (hatnote.length);
            // Ensure we replace them in the right order
            for (i = hatnotes.length; i--;) {
                htmlArticle = htmlArticle.replace(/(<\/h1>\s*)/i, '$1' + hatnotes[i].replace(/(<div\s+)/i, '$1style="padding-top:10px;" '));
            }
            // Put misplaced disambiguation header back in its correct position @TODO remove this when fixed in mw-offliner
            var noexcerpt = htmlArticle.match(/<h1\b(?:[^<]|<(?!h2))+?(<dl\b(?:[^<]|<(?!\/dl>)){1,50}?(?:For\sother\s.{5,20}\swith\s|Not\sto\sbe\sconfused\swith|mw-redirect[^<]+travel\stopic|This\sarticle\sis\sa|See\salso:)(?:[^<]|<(?!\/dl>))+<\/dl>\s*)/i);
            if (noexcerpt && noexcerpt[1] && noexcerpt[1].length) {
                htmlArticle = htmlArticle.replace(noexcerpt[1], '');
                htmlArticle = htmlArticle.replace(/(<\/h1>\s*)/i, '$1' + noexcerpt[1]);
            }
        }
        // Remove white background colour (causes flashes in dark mode)
        htmlArticle = htmlArticle.replace(/(<body\b[^>]+style=["'][^"']*)background-color\s*:\s*[^;]+;\s*/i, '$1');
        htmlArticle = htmlArticle.replace(/(<div\b(?=[^>]+class=\s*["'][^"']*mw-body)[^>]+style=["'][^"']*)background-color\s*:\s*[^;]+;\s*/i, '$1');

        // Display IPA pronunciation info erroneously hidden in some ZIMs
        htmlArticle = htmlArticle.replace(/(<span\b[^>]+?class\s*=\s*"[^"]+?mcs-ipa[^>]+?display:\s*)none/i, '$1inline');

        // Remove any background:url statements in style blocks as they cause the system to attempt to load them
        htmlArticle = htmlArticle.replace(/background:url\([^)]+\)[^;}]*/ig, '');

        // Remove the details polyfill: it's poor and doesn't recognize Edgium
        htmlArticle = htmlArticle.replace(/<script\b[^<]+details[^"']*polyfill\.js[^<]+<\/script>\s*/i, '');

        // Remove article.js on youtube ZIMs as it erroneously hides description
        htmlArticle = /<video\b/i.test(htmlArticle) ? htmlArticle.replace(/<script\b[^<]+assets\/article\.js[^<]+<\/script>\s*/i, '') : htmlArticle;

        // Remove empty div that causes layout issues in desktop style (but don't remove in SW mode, as they are dynamically filled)
        if (params.contentInjectionMode === 'jquery') htmlArticle = htmlArticle.replace(/<div\b[^>]*?>\s*<\/div>\s*/, '');

        // Remove erroneous scrape of MDWiki owid iframes @TODO remove this when fixed in mw-offliner
        htmlArticle = htmlArticle.replace(/<iframe\b[^>]+class=["'][^"']*?owid-frame(?:[^<]|<(?!\/iframe>))+<\/iframe>\s*/ig, '');
    }

    if (params.contentInjectionMode == 'jquery') {
        // Neutralize all inline scripts for now (later use above), excluding math blocks or react templates
        htmlArticle = htmlArticle.replace(/<(script\b(?![^>]+type\s*=\s*["'](?:math\/|text\/html|[^"']*?math))(?![^<]*darkreader\.)(?:[^<]|<(?!\/script>))+<\/script)>/ig, function (p0, p1) {
            return '<!-- ' + p1 + ' --!>';
        });
        // Neutralize onload events, as they cause a crash in ZIMs with proprietary UIs
        htmlArticle = htmlArticle.replace(/(<[^>]+?)onload\s*=\s*["'][^"']+["']\s*/ig, '$1');
        // Neutralize onclick events
        htmlArticle = htmlArticle.replace(/(<[^>]+?)onclick\s*=\s*["'][^"']+["']\s*/ig, '$1');
        // Neutralize href="javascript:" links
        htmlArticle = htmlArticle.replace(/href\s*=\s*["']javascript:[^"']+["']/gi, 'href=""');
    // } else if (/journals\.openedition\.org/i.test(params.zimitPrefix)) {
    //     // Neutralize all inline scripts, excluding math blocks or react templates, as they cause a loop on loading article
    //     htmlArticle = htmlArticle.replace(/<(script\b(?![^>]+type\s*=\s*["'](?:math\/|text\/html|[^"']*?math))(?:[^<]|<(?!\/script>))+<\/script)>/ig, function (p0, p1) {
    //         return '<!-- ' + p1 + ' --!>';
    //     });
    }

    /**
     * MathML detection
     */

    // Get out of the way if Service Worker mode and there is an existing MathJax installation
    params.useMathJax = params.contentInjectionMode === 'serviceworker' && /<script\b[^>]+MathJax\.js/i.test(htmlArticle)
        ? false : params.useMathJax;
    // Detect raw MathML on page for certain ZIMs that are expected to have it
    params.containsMathTexRaw = params.useMathJax &&
        /stackexchange|askubuntu|superuser|stackoverflow|mathoverflow|serverfault|stackapps|proofwiki/i.test(appstate.selectedArchive.file.name)
        ? /[^\\](\$\$?)((?:\\\$|(?!\1)[\s\S])+)\1/.test(htmlArticle) : false;

    // if (params.containsMathTexRaw) {
    //    //Replace undefined \size controlscript with \normalsize (found on proofwiki)
    //    htmlArticle = htmlArticle.replace(/(\\)size\b/g, '$1normalsize');
    // }

    // Replace all TeX SVGs with MathJax scripts
    if (params.useMathJax && appstate.wikimediaZimLoaded) {
        // Make any Wikimedia MathJax compatible with KaTeX
        htmlArticle = htmlArticle.replace(/<img\s+(?=[^>]+?math-fallback-image)[^>]*?alt\s*=\s*(['"])((?:[^"']|(?!\1)[\s\S])+)[^>]+>/ig,
        function (p0, p1, math) {
            // Remove any rogue ampersands in MathJax due to double escaping (by Wikipedia)
            math = math.replace(/&amp;/g, '&');
            // Change any mbox commands to fbox (because KaTeX doesn't support mbox)
            math = math.replace(/mbox{/g, 'fbox{');
            return '<script type="math/tex">' + math + '</script>';
        });
    }

    params.containsMathTex = params.useMathJax ? /<(script|span)\s+(type|class)\s*=\s*['"]\s*(math\/tex|latex)\s*['"]/i.test(htmlArticle) : false;
    params.containsMathSVG = params.useMathJax ? /<img\s+(?=[^>]+?math-fallback-image)[^>]*?alt\s*=\s*['"][^'"]+[^>]+>/i.test(htmlArticle) : false;

    // Add CSP to prevent external scripts and content - note that any existing CSP can only be hardened, not loosened.
    // Restricted mode runs no inline script, so, as in article.html, it allows inline code only for styles (ZIM scripts run only in SW mode)
    var cspSources = '\'self\' data: file: blob: bingmaps: about:';
    var csp = params.contentInjectionMode === 'jquery'
        ? 'default-src ' + cspSources + '; style-src ' + cspSources + ' \'unsafe-inline\'; script-src \'self\' file: chrome-extension: ms-appx-web: \'unsafe-eval\';'
        : 'default-src ' + cspSources + ' \'unsafe-inline\' \'unsafe-eval\';';
    htmlArticle = htmlArticle.replace(/(<head\b[^>]*>)\s*/, '$1\n    <meta http-equiv="Content-Security-Policy" content="' + csp + '"></meta>\n    ');

    // Maker return links
    uiUtil.makeReturnLink(dirEntry.getTitleOrUrl());

    if (params.zimType === 'open') {
        // Adapt German Wikivoyage POI data format
        var regexpGeoLocationDE = /<span\s+class="[^"]+?listing-coordinates[\s\S]+?latitude">([^<]+)[\s\S]+?longitude">([^<]+)<[\s\S]+?(<bdi\s[^>]+?listing-name[^>]+>(?:<a\b\s+href[^>]+>)?([^<]+))/ig;
        htmlArticle = htmlArticle.replace(regexpGeoLocationDE, function (match, latitude, longitude, href, id) {
            var html;
            if (/bingmaps/.test(params.mapsURI)) {
                html = '<a href="' + params.mapsURI + '?collection=point.' + latitude + '_' + longitude + '_' + encodeURIComponent(id.replace(/_/g, ' ')) + '">\r\n';
            }
            if (/openstreetmap/.test(params.mapsURI)) {
                html = '<a href="' + params.mapsURI + '?mlat=' + latitude + '&mlon=' + longitude + '#map=18/' + latitude + '/' + longitude + '">\r\n';
            }
            html += '<img alt="Map marker" title="Diesen Ort auf einer Karte zeigen" src="app:///www/img/icons/map_marker-30px.png" width="18px" style="position:relative !important;top:-5px !important;margin-top:5px !important" />\r\n</a>' + href;
            return html;
        });

        // Adapt English Wikivoyage POI data format
        var regexpGeoLocationEN = /(href\s?=\s?")geo:([^,]+),([^"]+)("[^>]+?(?:data-zoom[^"]+"([^"]+))?[^>]+>)[^<]+(<\/a>[\s\S]+?<span\b(?=[^>]+listing-name)[\s\S]+?id\s?=\s?")([^"]+)/ig;
        var mapPin30 = '<img alt="Map marker" title="Show this place on a map" src="app:///www/img/icons/map_marker-30px.png" width="18px" style="position:relative !important;top:-5px !important;" />';
        htmlArticle = htmlArticle.replace(regexpGeoLocationEN, function (match, hrefAttr, latitude, longitude, p4, p5, p6, id) {
            var html;
            if (/bingmaps/.test(params.mapsURI)) {
                html = hrefAttr + params.mapsURI + '?collection=point.' + latitude + '_' + longitude + '_' +
                encodeURIComponent(id.replace(/_/g, ' ')).replace(/\.(\w\w)/g, '%$1') +
                (p5 ? '&lvl=' + p5 : '') + p4.replace(/style=["']\s?background:[^"']+["']/i, '');
            }
            if (/openstreetmap/.test(params.mapsURI)) {
                html = hrefAttr + params.mapsURI + '?mlat=' + latitude + '&mlon=' + longitude + '#map=18/' + latitude + '/' + longitude +
                    p4.replace(/style=["']\s?background:[^"']+["']/i, '');
            }
            html += mapPin30 + p6 + id;
            return html;
        });

        // Clean up remaining geo: links
        var mapPin18 = '<img alt="Map marker" title="Show this place on a map" src="app:///www/img/icons/map_marker-18px.png" width="12px" />';
        if (/bingmaps:/.test(params.mapsURI)) {
            htmlArticle = htmlArticle.replace(/href=['"]geo:([\d.-]+),([\d.-]+)[^"']*([^>]+>)/ig, 'href="' + params.mapsURI + '?collection=point.$1_$2_' +
            encodeURIComponent(dirEntry.getTitleOrUrl()) + '$3' + mapPin18 + '&nbsp;');
        }
        if (/openstreetmap/.test(params.mapsURI)) {
            htmlArticle = htmlArticle.replace(/href=['"]geo:([\d.-]+),([\d.-]+)[^"']*([^>]+>)/ig, 'href="' + params.mapsURI + '?mlat=$1&mlon=$2#map=18/$1/$2$3' + mapPin18 + '&nbsp;');
        }

        // Process any app:// links (these are always from the app payload) to match the current protocol
        htmlArticle = htmlArticle.replace(/(['"])app:\/\//g, function (p0, p1) {
            var appRootDir = window.location.href.replace(/\/www\/.*$/i, '');
            return p1 + appRootDir;
        });

        // Remove erroneous caption on maps that displaces the location marker in at least German Wikivoyage
        htmlArticle = htmlArticle.replace(/(<table\b(?=[^>]+class=["']locationMap)(?:[^<]|<(?!\/table>))+?<img\b[^>]+>)<div\s+class=['"]thumbcaption(?:[^<]|<(?!\/div>))+<\/div>((?:[^<]|<(?!\/table>))+?<div\s+style=['"]position:\s*absolute)/ig, '$1$2');

        // Setup endnote backlinks if the ZIM doesn't have any
        htmlArticle = htmlArticle.replace(/<li\b[^>]+id=["']cite[-_]note[-_]([^"']+)[^>]+>(?![^/]+?[↑^])/ig, function (match, id) {
            var fnReturnMatch = '';
            try {
                var fnSearchRegxp = new RegExp('id=["' + "'](cite[-_]ref[-_]" + id.replace(/[-_()+?]/g, '[-_()]+?') + '[^"' + "']*)", 'i');
                fnReturnMatch = htmlArticle.match(fnSearchRegxp);
            } catch (err) {
                console.error('Error constructiong regular expression in app.js', err);
            }
            var fnReturnID = fnReturnMatch ? fnReturnMatch[1] : '';
            return match + '\r\n<a href="#' + fnReturnID + '">^&nbsp;</a>';
        });

        // Exempt Nautilus and YouTube based ZIMs from stylesheet preloading
        var nautilus = params.contentInjectionMode === 'serviceworker'
            ? htmlArticle.match(/<script\b[^>]+['"][^'"]*(?:nautilus|zim_prefix)\.js[^'"]*[^>]*>[^<]*<\/script>\s*/i) : null;
    }

    if (params.zimType === 'open' && !nautilus) {
        // Preload stylesheets [kiwix-js #149]
        console.log('Loading stylesheets...');
        // Set up blobArray of promises
        var cssArray = htmlArticle.match(regexpSheetHref);
        var blobArray = [];
        var cssSource = params.cssSource;
        var cssCache = params.cssCache;
        var zimType = '';
        if (cssArray) {
            getBLOB(cssArray);
        } else {
            injectHTML();
        }
    } else {
        // Zimit ZIMs, or nautilus, should not manipulate styles
        injectHTML();
    }

    // Extract CSS URLs from given array of links
    function getBLOB (arr) {
        var testCSS = arr.join();
        zimType = /-\/static\/main\.css|statc\/css\/sotoki.css/i.test(testCSS) ? 'desktop-stx' : zimType; // Support stackexchange
        zimType = /gutenberg\.css/i.test(testCSS) ? 'desktop-gtb' : zimType; // Support Gutenberg
        zimType = /minerva|mobile/i.test(testCSS) ? 'mobile' : zimType;
        zimType = /-\/s\/style\.css|vector/i.test(testCSS) ? 'desktop' : zimType;
        cssSource = cssSource == 'auto' ? zimType : cssSource; // Default to in-built zimType if user has selected automatic detection of styles
        // Report ZIM style to config #zimstyle
        document.getElementById('zimtype').innerHTML = 'current ZIM style: <b>' + zimType + '</b>';
        if (/minerva|inserted.style|pcs\.css/i.test(testCSS) && (cssCache || zimType != cssSource)) {
            // Substitute ridiculously long style name TODO: move this code to transformStyles
            for (var i = arr.length; i--;) { // TODO: move to transfromStyles
                arr[i] = /minerva/i.test(arr[i]) ? '<link ' + (params.contentInjectionMode == 'jquery' ? 'data-kiwixurl' : 'href') +
                    '="-/s/style-mobile.css" rel="stylesheet" type="text/css">' : arr[i];
                // Delete stylesheet if will be inserted via minerva anyway (avoid linking it twice)
                if (/inserted.style/i.test(arr[i]) && /minerva/i.test(testCSS) ||
                  // We also remove the new pcs.css style as it is causing issues
                  /pcs\.css/i.test(arr[i])) {
                    arr.splice(i, 1);
                }
            }
        }
        for (i = 0; i < arr.length; i++) {
            var zimLink = arr[i].match(/(?:href|data-kiwixurl)\s*=\s*['"]([^'"]+)/i);
            zimLink = zimLink ? /zimit/.test(params.zimType) ? zimLink[1] : decodeURIComponent(uiUtil.removeUrlParameters(zimLink[1])) : '';
            /* zl = zimLink; zim = zimType; cc = cssCache; cs = cssSource; i  */
            var filteredLink = transformStyles.filterCSS(zimLink, zimType, cssCache, cssSource, i);
            if (filteredLink.rtnFunction == 'injectCSS') {
                blobArray[i] = filteredLink.zl;
                injectCSS();
            } else {
                resolveCSS(filteredLink.zl, i);
            }
        }
    }

    function resolveCSS (title, index) {
        if (appstate.selectedArchive.cssBlobCache.has(title)) {
            console.log('*** cssBlobCache hit ***');
            blobArray.push([title, appstate.selectedArchive.cssBlobCache.get(title)]);
            injectCSS();
        } else {
            var cacheKey = appstate.selectedArchive.file.name + '/' + title;
            cache.getItemFromCacheOrZIM(appstate.selectedArchive, cacheKey).then(function (content) {
                // DEV: Uncomment line below and break on next to capture cssContent for local filesystem cache
                // var cssContent = util.uintToString(content);
                var mimetype = /\.ico$/i.test(title) ? 'image' : 'text/css';
                var cssBlob;
                if (content) {
                    cssBlob = new Blob([content], {
                        type: mimetype
                    });
                }
                var newURL = cssBlob ? [title, URL.createObjectURL(cssBlob)] : [title, ''];
                blobArray.push(newURL);
                appstate.selectedArchive.cssBlobCache.set(newURL[0], newURL[1]);
                injectCSS(); // DO NOT move this: it must run within .then function to pass correct values
            }).catch(function (err) {
                console.error(err);
                var newURL = [title, ''];
                blobArray.push(newURL);
                appstate.selectedArchive.cssBlobCache.set(newURL[0], newURL[1]);
                injectCSS();
            });
        }
    }

    function injectCSS () {
        // We have to count the blobArray elements because some may have been spliced out
        // See https://stackoverflow.com/questions/28811911/find-array-length-in-javascript
        var blobArrayLength = blobArray.filter(function () {
            return true;
        }).length;
        if (blobArrayLength >= cssArray.length) { // If all promised values have been obtained
            var resultsArray = [];
            var testBlob;
            for (var i in cssArray) { // Put them back in the correct order
                var match = 0;
                for (var j in blobArray) { // Iterate the blobArray to find the matching entry
                    // console.log("blobArray[j]: " + blobArray[j] + "\r\nblobArray[j][0]: " + blobArray[j][0]);
                    testBlob = blobArray[j][0].length == 1 ? blobArray[j] : blobArray[j][0]; // What a kludge! TODO: fix this ugly mixing of arrays and strings
                    if (~cssArray[i].indexOf(testBlob)) {
                        match = 1;
                        break;
                    }
                }
                testBlob = match && /blob:/i.test(blobArray[j][1]) ? blobArray[j][1] : blobArray[i]; // Whoa!!! Steady on!
                resultsArray[i] = cssArray[i].replace(/(?:data-kiwixurl|href)\s*=\s*["']([^"']+)/i, 'href="' +
                    testBlob + '" data-kiwixhref="$1'); // Store the original URL for later use
                // DEV note: do not attempt to add onload="URL.revokeObjectURL...)": see [kiwix.js #284]
                // DEBUG:
                // console.log("BLOB CSS #" + i + ": " + resultsArray[i] + "\nshould correspond to: " + testBlob);
            }
            cssArray = resultsArray;
            htmlArticle = htmlArticle.replace(regexpSheetHref, ''); // Void existing stylesheets
            var cssArray$ = '\r\n' + cssArray.join('\r\n') + '\r\n';
            if (~cssSource.indexOf('mobile') && zimType === 'desktop') { // If user has selected mobile display mode...
                var mobileCSS = transformStyles.toMobileCSS(htmlArticle, zimType, cssCache, cssSource, cssArray$);
                htmlArticle = mobileCSS.html;
                cssArray$ = mobileCSS.css;
            }
            if (~cssSource.indexOf('desktop') && zimType === 'mobile') { // If user has selected desktop display mode...
                var desktopCSS = transformStyles.toDesktopCSS(htmlArticle, zimType, cssCache, cssSource, cssArray$);
                htmlArticle = desktopCSS.html;
                cssArray$ = desktopCSS.css;
            }
            // Remove any voided styles
            cssArray$ = cssArray$.replace(/<link\shref="#"[^>]+>\s*/g, '');
            // Ensure all headings are open
            // htmlArticle = htmlArticle.replace(/class\s*=\s*["']\s*client-js\s*["']\s*/i, "");
            htmlArticle = htmlArticle.replace(/\s*(<\/head>)/i, cssArray$ + '$1');
            console.log('All CSS resolved');
            injectHTML(); // Pass the revised HTML to the image and JS subroutine...
        }
    }
    // End of preload stylesheets code

    function injectHTML () {
        // For articles loaded in the iframe, we need to set the articleWindow (but if the user is opening a new tab/window,
        // then the articleWindow has already been set in the click event of the ZIM link)
        if (appstate.target === 'iframe') {
            // Tell jQuery we're removing the iframe document: clears jQuery cache and prevents memory leaks [kiwix-js #361]
            while (articleContainer.firstChild) {
                articleContainer.removeChild(articleContainer.firstChild);
            }
            articleContainer = document.getElementById('articleContent');
            articleContainer.kiwixType = 'iframe';
            articleWindow = articleContainer.contentWindow;
        }
        // We can't access the DOM of a new Window in the UWP app
        if (!(/UWP/.test(params.appType) && appstate.target !== 'iframe')) {
            articleDocument = articleWindow.document.documentElement;
        }

        // Inject htmlArticle into iframe
        // uiUtil.pollSpinner(); //Void progress messages
        // Extract any css classes from the html tag (they will be stripped when injected in iframe with .innerHTML)
        var htmlCSS;
        if (params.contentInjectionMode === 'jquery') htmlCSS = htmlArticle.match(/<html[^>]*class\s*=\s*["']\s*([^"']+)/i);
        htmlCSS = htmlCSS ? htmlCSS[1].replace(/\s+/g, ' ').split(' ') : '';

        // Hide any alert box that was activated in uiUtil.displayFileDownloadAlert function
        var downloadAlert = document.getElementById('downloadAlert');
        if (downloadAlert) downloadAlert.style.display = 'none';

        // Code below will run after we have written the new article to the articleContainer
        var articleLoaded = function () {
            // Clear the handler immediately: it is only ever intended to fire for the article we are injecting below, but
            // any subsequent navigation of the iframe (e.g. by a meta refresh in an HTML redirect stub) would otherwise
            // re-fire it and re-inject the same article, looping indefinitely [kiwix-js-pwa #931]
            if (appstate.target === 'iframe') articleContainer.onload = function () {};
            if (params.contentInjectionMode === 'serviceworker') return;
            // Set a global error handler for articleWindow
            articleWindow.onerror = function (msg, url, line, col, error) {
                console.error('Error caught in ZIM contents [' + url + ':' + line + ']:\n' + msg, error);
                return true;
            };
            uiUtil.showSlidingUIElements();
            uiUtil.clearSpinner();
            if (appstate.target === 'iframe' && !articleContainer.contentDocument && window.location.protocol === 'file:') {
                uiUtil.systemAlert("<p>You seem to be opening kiwix-js with the file:// protocol, which blocks access to the app's iframe. " +
                'We have tried to open your article in a separate window. You may be able to use it with limited functionality.</p>' +
                '<p>The easiest way to run this app fully is to download and run it as a browser extension (from the vendor store). ' +
                'Alternatively, you can open it through a web server: either use a local one (http://localhost/...) ' +
                'or a remote one. For example, you can try your ZIM out right now with our online version of the app: ' +
                "<a href='https://kiwix.github.io/kiwix-js/'>https://kiwix.github.io/kiwix-js/</a>.</p>" +
                '<p>Another option is to force your browser to accept file access (a potential security breach): ' +
                'on Chrome, you can start it with the <code>--allow-file-access-from-files</code> command-line argument; on Firefox, ' +
                'you can set <code>privacy.file_unique_origin</code> to <code>false</code> in about:config.</p>');
                articleContainer = window.open('', dirEntry.title, 'toolbar=0,location=0,menubar=0,width=800,height=600,resizable=1,scrollbars=1');
                if (articleContainer) {
                    params.windowOpener = 'window';
                    appstate.target = 'window';
                    articleContainer.kiwixType = appstate.target;
                    articleWindow = articleContainer;
                    trackArticleWindow(articleContainer);
                }
            }

            // Ensure the window target is permanently stored as a property of the articleWindow (since appstate.target can change)
            articleWindow.kiwixType = appstate.target;
            // Scroll the old container to the top
            articleWindow.scrollTo(0, 0);
            articleDocument = articleWindow.document.documentElement;

            // ** Write article html to the new article container **
            articleDocument.innerHTML = htmlArticle;
            // Scripts are disabled in this mode, so make the browser display the contents of any noscript tags
            uiUtil.unwrapNoscriptTags(articleDocument);

            var docBody = articleDocument.querySelector('body');

            if (articleWindow.kiwixType === 'iframe') {
                // Add any missing classes stripped from the <html> tag
                if (htmlCSS) {
                    htmlCSS.forEach(function (cl) {
                        docBody.classList.add(cl);
                    });
                }
                if (!params.disableDragAndDrop) {
                    // Deflect drag-and-drop of ZIM file on the iframe to Config
                    docBody.addEventListener('dragover', handleIframeDragover);
                    docBody.addEventListener('drop', handleIframeDrop);
                }
                listenForKeyboardEvents(articleWindow);
                // Trap clicks in the iframe to restore Fullscreen mode
                if (params.lockDisplayOrientation) articleWindow.addEventListener('mousedown', refreshFullScreen, true);
                setupTableOfContents();
            }
            // Set relative font size
            setArticleZoom(params.relativeFontSize);
            if (appstate.wikimediaZimLoaded) {
                // Set page width according to user preference
                removePageMaxWidth();
                setupHeadings();
                // if (appstate.target === 'iframe') uiUtil.initTouchZoom(articleDocument, docBody);
                // Process endnote references (so they open the reference block if closed)
                var refs = docBody.getElementsByClassName('mw-reflink-text');
                if (refs) {
                    for (var l = 0; l < refs.length; l++) {
                        var reference = refs[l].parentElement;
                        if (reference) {
                            reference.addEventListener('click', function (obj) {
                                var refID = obj.target.hash || obj.target.parentNode.hash;
                                if (!refID) return;
                                var refLocation = docBody.querySelector(refID);
                                if (!refLocation) return;
                                // In some ZIMs the id is in the parent node or in the parent of the parent
                                var returnID = obj.target.id || obj.target.parentNode.id || obj.target.parentNode.parentNode.id;
                                // Add backlink to refLocation if missing
                                if (returnID && !~refLocation.innerHTML.indexOf('#' + returnID)) {
                                    var returnLink = document.createElement('a');
                                    returnLink.href = '#' + returnID;
                                    returnLink.innerHTML = '↑';
                                    refLocation.insertBefore(returnLink, refLocation.firstChild);
                                }
                                var refNext = util.getClosestBack(refLocation, function (el) {
                                    return /^(H2|DETAILS)$/.test(el.tagName);
                                });
                                if (refNext) {
                                    if (/DETAILS/.test(refNext.tagName)) {
                                        refNext.open = true;
                                        return;
                                    }
                                    refNext.classList.add('open-block');
                                    // refNext.innerHTML = refNext.innerHTML.replace(/<br\s*\/?>$/i, "");
                                    refNext = refNext.nextElementSibling;
                                    while (refNext && refNext.classList.contains('collapsible-block')) {
                                        refNext.classList.add('open-block');
                                        refNext = refNext.nextElementSibling;
                                    }
                                }
                            });
                        }
                    }
                }
                var doc = articleWindow.document;
                // Only manipulate sections if we are not on a landing page
                if (!params.isLandingPage) {
                    // And if an ActionParse ZIM is loaded and we're not on mobile style, we should not manipulate sections
                    if (!(/skins.vector.styles.css/.test(doc.head.innerHTML) && params.cssSource !== 'mobile')) {
                        openOrCloseAllSections();
                    }
                }
                applyWikimediaZimFixes(doc);
            }

            parseAnchorsJQuery(dirEntry);
            switchCSSTheme();
            loadCSSJQuery();
            images.prepareImagesJQuery(articleWindow);
            if (appstate.wikimediaZimLoaded && params.showPopoverPreviews) {
                var darkTheme = (params.cssUITheme == 'auto' ? cssUIThemeGetOrSet('auto', true) : params.cssUITheme) !== 'light';
                popovers.attachKiwixPopoverCss(articleWindow.document, darkTheme);
            }
            var determinedTheme = params.cssTheme === 'auto' ? cssUIThemeGetOrSet('auto') : params.cssTheme;
            if (params.allowHTMLExtraction && appstate.target === 'iframe') {
                uiUtil.insertBreakoutLink(determinedTheme);
            }
            // Trap any clicks on the iframe to detect if mouse back or forward buttons have been pressed (Chromium does this natively)
            if (/UWP/.test(params.appType)) docBody.addEventListener('pointerup', onPointerUp);
            // Document has loaded except for images, so we can now change the startup failsafe [see init.js]
            settingsStore.setItem('lastPageLoad', 'OK', Infinity);

            // If we reloaded the page to print the desktop style, we need to return to the printIntercept dialogue
            if (params.printIntercept) printIntercept();

            // Make sure the article area is displayed
            setTab();
            checkToolbar();
            // Show the article
            unhideArticleContainer();
            // Jump to any anchor parameter
            if (anchorParameter) {
                var target = articleWindow.document.getElementById(anchorParameter);
                if (target) {
                    setTimeout(function () {
                        target.scrollIntoView();
                    }, 1000);
                }
                anchorParameter = '';
            }
            // Trap clicks in the iframe (currently only used for removing popovers in Restricted mode)
            articleWindow.onclick = filterClickEvent;
            params.isLandingPage = false;
        };

        // Hide the document to avoid display flash before stylesheets are loaded; also improves performance during loading of
        // assets in most browsers
        // DEV: We cannot do `articleWindow.document.documentElement.hidden = true;` because documentElement gets overwritten
        // during the document.write() process (if used); and since the latter is synchronous, we get slow display rewrites before it is
        // effective if we do it after document.close().
        // Note that UWP apps cannot communicate to a newly opened window except via postmessage, but Service Worker can still
        // control the Window. Additionally, Edge Legacy cannot build the DOM for a completely hidden document, hence we catch
        // these browser types with 'MSBlobBuilder' (and also IE11).
        if (!(/UWP/.test(params.appType) && (appstate.target === 'window' || messageChannelWaiting))) {
            htmlArticle = htmlArticle.replace(/(<html\b[^>]*)>/i, '$1 bgcolor="' +
                (cssUIThemeGetOrSet(params.cssTheme, true) !== 'light' ? 'grey' : 'whitesmoke') + '">');
            // NB Don't hide the document body if we don't have any window management, because native loading of documents in a new tab is slow, and we can't
            // guarantee to unhide the document in time
            if (!('MSBlobBuilder' in window) && params.windowOpener) htmlArticle = htmlArticle.replace(/(<body\b[^>]*)/i, '$1 style="display: none;"');
        }

        // Display any hidden block elements, with a timeout, so as not to interfere with image loading
        // DEV: If you change this timeout, keep it shorter than the delay for displayActiveContentWarning() in
        // displayArticleContentInContainer(), as the scroll nudge in displayHiddenBlockElements() dismisses the warning
        if (params.displayHiddenBlockElements && settingsStore.getItem('appVersion') === params.appVersion &&
          !(/UWP/.test(params.appType) && appstate.target !== 'iframe')) {
            setTimeout(function () {
                if (appstate.wikimediaZimLoaded || params.displayHiddenBlockElements === true) {
                    // Do nothing if user selected auto and we're displaying mobile style and all sections are closed
                    if (params.displayHiddenBlockElements === 'auto' && appstate.zimThemeType !== 'mobile' && params.cssSource !== 'desktop' && !params.openAllSections) return;
                    displayHiddenBlockElements(articleWindow, articleDocument);
                }
            }, 1200);
        }

        // Calculate the current article's encoded ZIM baseUrl to use when processing relative links (also needed for SW mode when params.windowOpener is set)
        params.baseURL = encodeURI(dirEntry.namespace + '/' + dirEntry.url.replace(/[^/]+$/, ''));
            // URI-encode anything that is not a '/'
        //     .replace(/[^/]+/g, function(m) {
        //         return encodeURIComponent(m);
        // });

        if (params.contentInjectionMode === 'serviceworker') {
            // For UWP apps, we need to add the Zoom level to the HTML if we are opening in external window
            if (/UWP/.test(params.appType) && appstate.target === 'window') {
                htmlArticle = htmlArticle.replace(/(<html\b[^>]+?style=['"])/i, '$1zoom:' + params.relativeFontSize + '%; ');
                htmlArticle = htmlArticle.replace(/(<html\b(?![^>]+?style=['"])\s)/i, '$1style="zoom:' + params.relativeFontSize + '%;" ');
            }
            // Add darkreader script to article
            var determinedWikiTheme = params.cssTheme == 'auto' ? cssUIThemeGetOrSet('auto', true) : params.cssTheme;
            if (determinedWikiTheme !== 'light' && params.cssTheme === 'darkReader') {
                htmlArticle = htmlArticle.replace(/(<\/head>)/i, '<script type="text/javascript" src="' +
                    document.location.pathname.replace(/index\.html/i, 'js/lib/darkreader.min.js') + '"></script>\r\n' +
                    '<script>DarkReader.setFetchMethod(window.fetch);\r\nDarkReader.enable();</script>\r\n$1');
            }
            // Prevent the script that detects whether wombat is loaded from running
            if (params.zimType === 'zimit') htmlArticle = htmlArticle.replace(/!(window._WBWombat)/, '$1');
            // Add doctype if missing so that scripts run in standards mode
            // (quirks mode prevents katex from running, and is incompatible with jQuery)
            transformedHTML = !/^\s*(?:<!DOCTYPE|<\?xml)\s+/i.test(htmlArticle) ? '<!DOCTYPE html>\n' + htmlArticle : htmlArticle;
            transDirEntry = dirEntry;
            // We will need the encoded URL on article load so that we can set the iframe's src correctly,
            // but we must not encode the '/' character or else relative links may fail [kiwix-js #498]
            var encodedUrl = dirEntry.url.replace(/[^/]+/g, function (matchedSubstring) {
                return encodeURIComponent(matchedSubstring);
            });
            // If the request was not initiated by an existing controlled window, we instantiate the request here
            if (!messageChannelWaiting) {
                // We put the ZIM filename as a prefix in the URL, so that browser caches are separate for each ZIM file
                var newLocation = '../' + appstate.selectedArchive.file.name + '/' + dirEntry.namespace + '/' + encodedUrl + (params.zimType === 'zimit' ? '?isKiwixHref' : '');
                if (navigator.serviceWorker.controller) {
                    loaded = false;
                    articleWindow.location.href = newLocation;
                } else {
                    console.warn('No Service Worker controller found while waiting for transformed HTML to be loaded! Let\'s wait...');
                    setTimeout(function () {
                        document.getElementById('btnHome').click();
                    }, 1800);
                }
            }
            return;
        }

        // Write article html to the article container
        // articleWindow.document.open('text/html', 'replace');
        // articleWindow.document.write(htmlArticle);
        // articleWindow.document.close();

        if (appstate.target === 'iframe') {
            // Store the frame article's target in the top-level window, so that when we retrieve the window with
            // history manipulation, we'll know where to place the iframe contentWindow
            window.kiwixType = appstate.target;
            articleContainer.onload = articleLoaded;
            articleContainer.src = 'article.html';
        } else {
            // Attempt to establish an independent history record for windows (Restricted / window-tab mode)
            articleWindow.onpopstate = historyPop;
            // The articleWindow has already been set in the click event of the ZIM link and the dummy article was loaded there
            // (to avoid popup blockers). Firefox loads windows asynchronously, so we need to wait for onclick load to be fully
            // cleared, or else Firefox overwrites the window immediately after we load the html content into it.
            setTimeout(articleLoaded, 400);
        }
        // Failsafe for spinner
        setTimeout(function () {
            uiUtil.clearSpinner();
        }, 6000);
    } // End of injectHtml
} // End of displayArticleInForm()

function parseAnchorsJQuery (dirEntry) {
    var currentProtocol = articleWindow.location.protocol;
    currentProtocol = currentProtocol === 'about:' ? ':' : currentProtocol;
    var currentHost = articleWindow.location.host;
    // Percent-encode dirEntry.url and add regex escape character \ to the RegExp special characters - see https://www.regular-expressions.info/characters.html;
    // NB dirEntry.url can also contain path separator / in some ZIMs (Stackexchange). } and ] do not need to be escaped as they have no meaning on their own.
    var escapedUrl = encodeURIComponent(dirEntry.url).replace(/([\\$^.|?*+/()[{])/g, '\\$1');
    // Pattern to match a local anchor in an href even if prefixed by escaped url; will also match # on its own
    // Note that we exclude any # with a semicolon between it and the end of the string, to avoid accidentally matching e.g. &#39;
    var regexpLocalAnchorHref = new RegExp('^(?:#|' + escapedUrl + '#)([^#;]*$)');
    Array.prototype.slice.call(articleDocument.querySelectorAll('a, area')).forEach(function (anchor) {
        // Attempts to access any properties of 'this' with malformed URLs causes app crash in Edge/UWP [kiwix-js #430]
        try {
            var testHref = anchor.href;
        } catch (err) {
            console.error('Malformed href caused error:' + err.message);
            return;
        }
        var href = anchor.getAttribute('href');
        if (href === null || href === undefined || /^javascript:/i.test(anchor.protocol)) return;
        var anchorTarget = href.match(regexpLocalAnchorHref);
        if (href.length === 0) {
            // It's a link with an empty href, pointing to the current page: do nothing.
        } else if (anchorTarget) {
            // It's a local anchor link : remove escapedUrl if any (see above)
            anchor.setAttribute('href', '#' + anchorTarget[1]);
        } else if (anchor.protocol && anchor.protocol !== currentProtocol || anchor.host && anchor.host !== currentHost) {
            // It's an external URL : we should open it in a new tab
            anchor.addEventListener('click', function (event) {
                if (anchor.protocol === 'bingmaps:') {
                    anchor.removeAttribute('target');
                    event.preventDefault();
                    window.location = href;
                } else {
                    // Find the closest enclosing A tag
                    var clickedAnchor = uiUtil.closestAnchorEnclosingElement(event.target);
                    uiUtil.warnAndOpenExternalLinkInNewTab(event, clickedAnchor);
                }
            });
        } else {
            // Intercept YouTube videos in Zimit archives
            if (params.zimType === 'zimit' && /youtu(?:be(?:-nocookie)?\.com|\.be)\//i.test(href)) {
                transformZimit.transformVideoUrl(href, articleDocument, function (transHref) {
                    addListenersToLink(anchor, transHref, params.baseURL);
                });
            } else {
                addListenersToLink(anchor, href, params.baseURL);
            }
        }
    });
    // Add event listeners to the main heading so user can open current document in new tab or window by clicking on it
    if (articleWindow.document.body) {
        var h1 = articleWindow.document.body.querySelector('h1');
        if (h1 && dirEntry) addListenersToLink(h1, encodeURIComponent(dirEntry.url.replace(/[^/]+\//g, '')), params.baseURL);
    }
}

function loadCSSJQuery () {
    // Ensure all sections are open for clients that lack JavaScript support, or that have some restrictive CSP [kiwix-js #355].
    // This is needed only for some versions of ZIM files generated by mwoffliner (at least in early 2018), where the article sections are closed by default on small screens.
    // These sections can be opened by clicking on them, but this is done with some javascript.
    // The code below is a workaround we still need for compatibility with ZIM files generated by mwoffliner in 2018.
    // A better fix has been made for more recent ZIM files, with the use of noscript tags : see https://github.com/openzim/mwoffliner/issues/324
    var collapsedBlocks = articleDocument.querySelectorAll('.collapsible-block:not(.open-block), .collapsible-heading:not(.open-block)');
    // Using decrementing loop to optimize performance : see https://stackoverflow.com/questions/3520688
    for (var i = collapsedBlocks.length; i--;) {
        collapsedBlocks[i].classList.add('open-block');
    }
    var cssCount = 0;
    var cssFulfilled = 0;
    Array.prototype.slice.call(articleDocument.querySelectorAll('link[data-kiwixurl]')).forEach(function (link) {
        cssCount++;
        var linkUrl = link.getAttribute('data-kiwixurl');
        var url = decodeURIComponent(/zimit/.test(appstate.selectedArchive.zimType) ? linkUrl : uiUtil.removeUrlParameters(linkUrl));
        // See if we can get asset from cache. However, if we don't have the link type, the assets cache can fail, so we had better extract the asset instead of getting it from the cache
        if (assetsCache.has(url) && link.type) {
            var nodeContent = assetsCache.get(url);
            uiUtil.feedNodeWithBlob(link, 'href', nodeContent, link.type, true);
            cssFulfilled++;
        } else {
            if (params.assetsCache) document.getElementById('cachingAssets').style.display = '';
            appstate.selectedArchive.getDirEntryByPath(url).then(function (dirEntry) {
                if (!dirEntry) {
                    assetsCache.set(url, ''); // Prevent repeated lookups of this unfindable asset
                    throw new Error('DirEntry ' + typeof dirEntry);
                }
                var mimetype = dirEntry.getMimetype();
                var readFile = /^text\//i.test(mimetype) ? appstate.selectedArchive.readUtf8File : appstate.selectedArchive.readBinaryFile;
                return readFile(dirEntry, function (fileDirEntry, content) {
                    var fullUrl = fileDirEntry.namespace + '/' + fileDirEntry.url;
                    if (params.assetsCache) assetsCache.set(fullUrl, content);
                    uiUtil.feedNodeWithBlob(link, 'href', content, mimetype, true);
                    cssFulfilled++;
                    renderIfCSSFulfilled(fileDirEntry.url);
                });
            }).catch(function (e) {
                console.error('Could not find DirEntry for link element: ' + url, e);
                cssCount--;
                renderIfCSSFulfilled();
            });
        }
    });
    renderIfCSSFulfilled();

    // Some pages are extremely heavy to render, so we prevent rendering by keeping the iframe hidden
    // until all CSS content is available [kiwix-js #381]
    function renderIfCSSFulfilled (title) {
        if (cssFulfilled >= cssCount) {
            uiUtil.clearSpinner();
            document.getElementById('articleContent').style.display = '';
            // We have to resize here for devices with On Screen Keyboards when loading from the article search list
            resizeIFrame();
        }
    }
}

/**
 * Add event listeners to a hyperlinked element to extract the linked article or file from the ZIM instead
 * of following links
 * @param {Node} a The anchor or other linked element to which event listeners will be attached
 * @param {String} href The href of the linked element
 * @param {String} baseUrl The baseUrl against which relative links will be calculated
 */
function addListenersToLink (a, href, baseUrl) {
    appstate.baseUrl = baseUrl;
    var uriComponent = uiUtil.removeUrlParameters(href);
    // var namespace = baseUrl.replace(/^([-ABCIJMUVWX])\/.+/, '$1');
    var loadingContainer = false;
    var contentType;
    var downloadAttrValue;
    // Some file types need to be downloaded rather than displayed (e.g. *.epub)
    // The HTML download attribute can be Boolean or a string representing the specified filename for saving the file
    // For Boolean values, getAttribute can return any of the following: download="" download="download" download="true"
    // So we need to test hasAttribute first: see https://developer.mozilla.org/en-US/docs/Web/API/Element/getAttribute
    // However, we cannot rely on the download attribute having been set, so we also need to test for known download file types
    var isDownloadableLink = a.hasAttribute('download') || regexpDownloadLinks.test(href);
    if (isDownloadableLink) {
        // if (!/UWP/.test(params.appType) && params.contentInjectionMode === 'serviceworker') return;
        downloadAttrValue = a.getAttribute('download');
        // Normalize the value to a true Boolean or a filename string or true if there is no download attribute
        downloadAttrValue = /^(download|true|\s*)$/i.test(downloadAttrValue) || downloadAttrValue || true;
        contentType = a.getAttribute('type');
    }
    // DEV: We need to use the '#' location trick here for cross-browser compatibility with opening a new tab/window
    // if (params.windowOpener && a.tagName !== 'IFRAME') a.setAttribute('href', '#' + href);
    // Store the current values, as they may be changed if user switches to another tab before returning to this one
    var kiwixTarget = appstate.target;
    var thisWindow = articleWindow;
    var thisContainer = articleContainer;
    var reset = function () {
        if (appstate.target === 'window') {
            // By delaying unblocking of the touch event, we prevent multiple touch events launching the same window
            a.touched = false;
            a.newcontainer = false;
        }
        loadingContainer = false;
        a.articleisloading = false;
        a.dataset.touchevoked = false;
    };
    var onDetectedClick = function (e) {
        // Restore original values for this window/tab
        appstate.target = kiwixTarget;
        articleWindow = thisWindow;
        articleContainer = thisContainer;
        var isNautilusPopup = a.dataset.popup && !/0|false/i.test(a.dataset.popup);
        if (a.tagName === 'H1' || isNautilusPopup) {
            // We have registered a click on the header or on a dynamic link (e.g. in Nautilus archives)
            if (isNautilusPopup) {
                // Pop-up window sometimes opens out of view, so we have to scroll into view
                iframe.contentWindow.scrollTo({
                    top: '0',
                    behavior: 'smooth'
                });
            }
            if (!a.newcontainer) return; // A new tab wasn't requested, so ignore
        }
        if (params.windowOpener) {
            // This processes Ctrl-click, Command-click, the long-press event, and middle-click
            if (a.newcontainer) {
                // We open the new window immediately so that it is a direct result of user action (click)
                // and we'll populate it later - this avoids most popup blockers
                loadingContainer = true;
                articleContainer = window.open('article.html', params.windowOpener === 'tab' ? '_blank' : a.title,
                    params.windowOpener === 'window' ? 'toolbar=0,location=0,menubar=0,width=800,height=600,resizable=1,scrollbars=1' : null);
                appstate.target = 'window';
                // We have to make this conditional, because sometimes this action is blocked by the browser
                if (articleContainer) {
                    articleContainer.kiwixType = appstate.target;
                    articleWindow = articleContainer;
                    trackArticleWindow(articleContainer);
                }
            }
        }
        e.preventDefault();
        e.stopPropagation();
        anchorParameter = href.match(/#([^#;]+)$/);
        anchorParameter = anchorParameter ? anchorParameter[1] : '';
        var indexRoot = window.location.pathname.replace(/[^/]+$/, '') + encodeURI(appstate.selectedArchive.file.name) + '/';
        var zimRoot = indexRoot.replace(/^.+?\/www\//, '/');
        var zimUrl = href;
        var zimUrlFullEncoding;
        // Some URLs are incorrectly given with spaces at the beginning and end, so we remove these
        zimUrl = zimUrl.replace(/^\s+|\s+$/g, '');
        if (/zimit/.test(params.zimType)) {
            // Deal with root-relative URLs in zimit ZIMs
            if (!zimUrl.indexOf(indexRoot)) { // If begins with indexRoot
                zimUrl = zimUrl.replace(indexRoot, '').replace('#' + anchorParameter, '');
            } else if (!zimUrl.indexOf(zimRoot)) { // If begins with zimRoot
                zimUrl = zimUrl.replace(zimRoot, '').replace('#' + anchorParameter, '');
            } else if (/^\//.test(zimUrl)) {
                zimUrl = zimUrl.replace(/^\//, appstate.selectedArchive.zimitPseudoContentNamespace + appstate.selectedArchive.zimitPrefix.replace(/^A\//, ''));
            } else if (!~zimUrl.indexOf(appstate.selectedArchive.zimitPseudoContentNamespace)) { // Doesn't begin with pseudoContentNamespace
                // Zimit ZIMs store URLs percent-encoded and with querystring and
                // deriveZimUrlFromRelativeUrls strips any querystring and decodes
                var zimUrlToTransform = zimUrl;
                zimUrl = encodeURI(uiUtil.deriveZimUrlFromRelativeUrl(zimUrlToTransform, baseUrl)) +
                    href.replace(uriComponent, '').replace('#' + anchorParameter, '');
                zimUrlFullEncoding = encodeURI(uiUtil.deriveZimUrlFromRelativeUrl(zimUrlToTransform, baseUrl) +
                    href.replace(uriComponent, '').replace('#' + anchorParameter, ''));
            }
        } else {
            zimUrl = uiUtil.deriveZimUrlFromRelativeUrl(uriComponent, baseUrl);
        }
        goToArticle(zimUrl, downloadAttrValue, contentType, zimUrlFullEncoding);
        setTimeout(reset, 1400);
    };

    var darkTheme = (params.cssUITheme == 'auto' ? cssUIThemeGetOrSet('auto', true) : params.cssUITheme) !== 'light';

    /* Event processing */
    a.addEventListener('touchstart', function (e) {
        // console.debug('a.touchstart');
        var timeout = 500;
        if (!appstate.wikimediaZimLoaded || !params.showPopoverPreviews) {
            if (!params.windowOpener || a.touched) return;
            loadingContainer = true;
        } else {
            timeout = 200;
        }
        a.touched = true;
        var event = e;
        // The link will be clicked if the user long-presses for more than 500ms (if the option is enabled), or 200ms for popover
        setTimeout(function () {
            // DEV: appstate.startVector indicates that the app is processing a touch zoom event, so we cancel any new windows
            // see uiUtil.pointermove_handler
            if (!a.touched || a.newcontainer || appstate.startVector) return;
            if (appstate.wikimediaZimLoaded && params.showPopoverPreviews) {
                a.dataset.touchevoked = true;
                popovers.populateKiwixPopoverDiv(event, a, appstate, darkTheme, appstate.selectedArchive);
            } else {
                a.newcontainer = true;
                onDetectedClick(event);
            }
            event.preventDefault();
        }, timeout);
    }, { passive: false });
    a.addEventListener('touchend', function () {
        // console.debug('a.touchend');
        a.touched = false;
        a.newcontainer = false;
        loadingContainer = false;
        // Cancel any popovers because user has clicked
        a.articleisloading = true;
        setTimeout(reset, 1000);
    });
    // This detects right-click in all browsers (only if the option is enabled)
    a.addEventListener('contextmenu', function (e) {
        // console.debug('contextmenu');
        if (appstate.wikimediaZimLoaded && params.showPopoverPreviews) {
            e.preventDefault();
            e.stopPropagation();
            // console.debug('suppressed contextmenu because processing popovers');
            var kiwixPopover = e.target.ownerDocument.querySelector('.kiwixtooltip');
            if (kiwixPopover) {
                // return;
            } else if (!a.touched) {
                a.touched = true;
                popovers.populateKiwixPopoverDiv(e, a, appstate, darkTheme, appstate.selectedArchive);
            }
        } else {
            if (!params.windowOpener) return;
            if (params.rightClickType === 'double' && !a.touched) {
                a.touched = true;
                setTimeout(function () {
                    a.touched = false;
                }, 700);
            } else {
                if (a.newcontainer) return; // Prevent accidental double activation
                e.preventDefault();
                e.stopPropagation();
                a.newcontainer = true;
                a.touched = false;
                onDetectedClick(e);
            }
        }
    });
    // This traps the middle-click event before tha auxclick event fires
    a.addEventListener('mousedown', function (e) {
        // console.debug('a.mousedown');
        a.dataset.touchevoked = true; // This is needed to simulate touch events in UWP app
        if (!params.windowOpener) return;
        e.preventDefault();
        e.stopPropagation();
        if (a.touched || a.newcontainer) return; // Prevent double activations
        if (e.ctrlKey || e.metaKey || e.which === 2 || e.button === 4) {
            a.newcontainer = true;
            onDetectedClick(e);
        } else {
            // console.debug('suppressed mousedown');
        }
    });
    a.addEventListener('mouseup', function (e) {
        setTimeout(reset, 1400); // Needed for UWP app which doesn't have touch events, so touchevoked simulates them
    });

    // This detects the middle-click event that opens a new tab in recent Firefox and Chrome
    // See https://developer.mozilla.org/en-US/docs/Web/API/Element/auxclick_event
    a.addEventListener('auxclick', function (e) {
        // console.debug('a.auxclick');
        if (!params.windowOpener) return;
        e.preventDefault();
        e.stopPropagation();
    });
    // The popover feature requires as a minimum that the browser supports the css matches function
    // (having this condition prevents very erratic popover placement in IE11, for example, so the feature is disabled)
    if (appstate.wikimediaZimLoaded && params.showPopoverPreviews && 'matches' in Element.prototype) {
        // Prevent accidental selection of the anchor text in some contexts
        if (a.style.userSelect === undefined && appstate.wikimediaZimLoaded && params.showPopoverPreviews) {
            // This prevents selection of the text in a touched link in iOS Safari
            a.style.webkitUserSelect = 'none';
            a.style.msUserSelect = 'none';
        }
        a.addEventListener('mouseover', function (e) {
            // console.debug('a.mouseover');
            if (a.dataset.touchevoked === 'true') return;
            popovers.populateKiwixPopoverDiv(e, a, appstate, darkTheme, appstate.selectedArchive);
        });
        a.addEventListener('mouseout', function (e) {
            if (a.dataset.touchevoked === 'true') return;
            popovers.removeKiwixPopoverDivs(e.target.ownerDocument);
            setTimeout(reset, 1000);
        });
        a.addEventListener('focus', function (e) {
            setTimeout(function () { // Delay focus event so touchstart can fire first
                // console.debug('a.focus');
                if (a.touched) return;
                a.focused = true;
                popovers.populateKiwixPopoverDiv(e, a, appstate, darkTheme, appstate.selectedArchive);
            }, 200);
        });
        a.addEventListener('blur', function (e) {
            // console.debug('a.blur');
            a.focused = false;
            setTimeout(reset, 1400);
        });
    }
    // The main click routine (called by other events above as well)
    a.addEventListener('click', function (e) {
        console.log('a.click', e);
        // Cancel any popovers because user has clicked
        a.articleisloading = true;
        // Prevent opening multiple windows
        if (loadingContainer || a.touched) {
            e.preventDefault();
            e.stopPropagation();
        } else {
            onDetectedClick(e);
        }
    });
}

/**
 * Unhides all hidden divs or tables, for use in Wikimedia mobile display style, which hides some crucial
 * elements that users want optionally to be able to access
 */
function displayHiddenBlockElements (win, doc) {
    if (!doc) return;
    console.debug('Searching for hidden block elements to display...');
    Array.prototype.slice.call(doc.querySelectorAll('table, div')).forEach(function (element) {
        if (win.getComputedStyle(element).display === 'none') {
            element.style.setProperty('display', 'block', 'important');
            if (!params.noHiddenElementsWarning) {
                var message;
                if (!appstate.wikimediaZimLoaded) {
                    message = '<p>The <i>Display hidden block elements setting</i> is currently set ' +
                    'to <b>always</b>, so it will apply to <i>any</i> ZIM type. This can have unexpected effects in non-Wikipedia ZIMs.</p>' +
                    '<p>We strongly recommend that you change this setting to <b>auto</b> in Configuration. This setting allows the ' +
                    'app to decide when to apply the setting. If you never want to see hidden elements, even in Wikimedia ZIMs, change the ' +
                    'setting to <b>never</b>.</p>';
                }
                if (message) {
                    message += '<p><i>This message will not be displayed again, unless you reset the app.</i></p>';
                    params.noHiddenElementsWarning = true;
                    uiUtil.systemAlert(message, 'One-time message!').then(function () {
                        settingsStore.setItem('noHiddenElementsWarning', true, Infinity);
                    });
                }
            }
        }
    });
    // Ensure images are picked up by lazy loading
    win.scrollBy(0, 5);
    win.scrollBy(0, -5);
}

var dropup = document.getElementById('dropup');
dropup.addEventListener('click', function (event) {
    // The dropup is a link with href="#": don't let the browser follow it, which would add an entry to the history
    event.preventDefault();
    var ToCList = document.getElementById('ToCList');
    ToCList.style.display = ToCList.style.display === 'block' ? 'none' : 'block';
});

function setupTableOfContents () {
    var ToCList = document.getElementById('ToCList');
    // Close the ToC whenever a new article loads, so that it never stays open over the new page
    ToCList.style.display = 'none';
    // Look up the article document afresh each time: for classic Zimit archives in ServiceWorker mode, the article
    // is not in #articleContent itself, but in the #replay_iframe nested inside it
    var iframe = document.getElementById('articleContent');
    var innerDoc = iframe.contentDocument;
    var replayIframe = innerDoc ? innerDoc.getElementById('replay_iframe') : null;
    if (replayIframe) {
        iframe = replayIframe;
        innerDoc = replayIframe.contentDocument;
    }
    if (!innerDoc) return;
    // Create a table of contents object and get all headings from the document
    var tableOfContents = new uiUtil.ToC(innerDoc);
    var headings = tableOfContents.getHeadingObjects();

    // If there are no headings, hide the dropup element and return
    var dropupElement = document.getElementById('dropup');
    if (headings.length <= 1) {
        dropupElement.classList.remove('btn-default');
        dropupElement.style.pointerEvents = 'none';
        dropupElement.innerHTML = '<b>&nbsp;ToC&nbsp;</b>';
        ToCList.style.visibility = 'hidden';
        return;
    } else {
        dropupElement.classList.add('btn-default');
        dropupElement.style.pointerEvents = 'auto';
        dropupElement.innerHTML = '<b>&nbsp;ToC&nbsp;</b><span class="caret"></span>';
        ToCList.style.visibility = 'visible';
    }

    dropup.style.fontSize = ~~(params.relativeUIFontSize * 0.14) + 'px';
    ToCList.style.maxHeight = ~~(window.innerHeight * 0.75) + 'px';
    ToCList.innerHTML = '';
    var fontScales = { h1: 1, h2: 0.9, h3: 0.8, h4: 0.7 };
    headings.forEach(function (heading) {
        var level = heading.tagName.toLowerCase();
        // Skip smaller headings (if there are any) to avoid making list too long
        if (!fontScales[level]) return;
        // Build the entries with DOM methods rather than an HTML string, so that heading text such as
        // "Uppercase<StringType>" is shown as typed, and is not parsed as markup in the app's document
        var listItem = document.createElement('li');
        listItem.style.fontSize = ~~(params.relativeFontSize * fontScales[level]) + '%';
        var link = document.createElement('a');
        link.href = '#';
        link.dataset.headingId = heading.id;
        link.textContent = heading.textContent;
        listItem.appendChild(link);
        ToCList.appendChild(listItem);
    });
    Array.prototype.slice.call(ToCList.getElementsByTagName('a')).forEach(function (listElement) {
        listElement.addEventListener('click', function (event) {
            // Don't let the browser follow href="#", which would add an entry to the history on every click,
            // so that the next Back or Forward would only return to that entry instead of changing article
            event.preventDefault();
            var sectionEle = innerDoc.getElementById(this.dataset.headingId);
            var csec = util.closest(sectionEle, 'details, section');
            csec = csec && /DETAILS|SECTION/.test(csec.parentElement.tagName) ? csec.parentElement : csec;
            openOrCloseAllSections(true, csec);
            // Scroll to element
            sectionEle.scrollIntoView();
            // Scrolling up then down ensures that the toolbars show according to user settings
            iframe.contentWindow.scrollBy(0, -5);
            setTimeout(function () {
                iframe.contentWindow.scrollBy(0, 5);
                iframe.contentWindow.focus();
            }, 250);
            ToCList.style.display = 'none';
        });
    });
}

/**
 * Sets the state of collapsible sections for the iframe document, or for the given node
 * @param {Boolean} override An optional value that overrides params.openAllSections (true to open, false to close)
 * @param {Node} node An optional node within which elements will be opened or closed (this will normally be a details element)
 */
// Sets state of collapsible sections
function openOrCloseAllSections (override, node) {
    if (!appstate.wikimediaZimLoaded) return;
    var open = override === false ? false : override || params.openAllSections;
    var container = node || articleDocument;
    if (container) {
        var blocks = container.querySelectorAll('details, section:not([data-mw-section-id="0"]), .collapsible-block, .collapsible-heading');
        if (node) processSection(open, node);
        for (var x = blocks.length; x--;) {
            processSection(open, blocks[x]);
        }
    }
}

function processSection (open, node) {
    if (/DETAILS|SECTION/.test(node.tagName)) {
        if (open) {
            node.setAttribute('open', '');
            node.style.display = '';
        } else {
            node.removeAttribute('open');
        }
        if (typeof HTMLDetailsElement === 'undefined' || node.tagName === 'SECTION') {
            var children = node.children;
            for (var y = children.length; y--;) {
                if (/SUMMARY|H\d/.test(children[y].tagName)) continue;
                if (open) {
                    if (/DETAILS|SECTION/.test(children[y].tagName)) children[y].setAttribute('open', '');
                    children[y].style.removeProperty('display');
                } else {
                    if (/DETAILS|SECTION/.test(children[y].tagName)) children[y].removeAttribute('open');
                    children[y].style.display = 'none';
                }
            }
        }
    } else {
        if (open) node.classList.add('open-block');
        else node.classList.remove('open-block');
    }
}

// Attach listeners to headers to open-close following sections
function setupHeadings () {
    var headings = articleDocument.querySelectorAll('h2, h3, h4, h5');
    for (var i = headings.length; i--;) {
        // Prevent heading from being selected when user clicks on it
        headings[i].style.userSelect = 'none';
        headings[i].style.msUserSelect = 'none';
        headings[i].addEventListener('click', function (e) {
            // Override the built-in simplistic polyfill
            e.preventDefault();
            var that = e.currentTarget;
            var detailsEl = util.closest(that, 'details, section');
            if (detailsEl) {
                var toggle = !detailsEl.hasAttribute('open');
                openOrCloseAllSections(toggle, detailsEl);
            }
        });
    }
}

params.preloadAllImages = function () {
    if (params.preloadingAllImages !== true) {
        setTimeout(function () {
            if (params.preloadingAllImages) {
                uiUtil.pollSpinner('Extracting images...');
            }
        }, 1000);
        params.preloadingAllImages = true;
        if (params.imageDisplay) {
            params.contentInjectionMode === 'jquery'
            ? images.prepareImagesJQuery(articleWindow, true) : images.prepareImagesServiceWorker(articleWindow, true);
        }
        return;
    }
    // All images should now be loaded, or else user did not request loading images
    uiUtil.clearSpinner();
    uiUtil.extractHTML();
    uiUtil.clearSpinner();
};

/**
 * Pushes the current article title or search term to the window's history state
 * so that the user can navigate back and forward.
 * The browser URL is updated with the page pathname (clearing any launch querystring)
 * while deliberately omitting the title or search query from the URL to protect user privacy
 * and prevent parameter corruption.
 *
 * @param {String} title The title of the article to store (if storing an article)
 * @param {String} titleSearch The title of the search (if storing a search)
 */
function pushBrowserHistoryState (title, titleSearch) {
    // DEV: Note that appstate.target will always be 'iframe' for title searches, so we do not need to account for that
    var targetWin = appstate.target === 'iframe' ? window : articleWindow;
    var stateObj = {};
    var stateLabel;
    if (title && !(title === '')) {
        // Prevents creating a double history for the same page (wrapped to prevent exception in IE and Edge Legacy for tabs)
        try {
            if (targetWin.history.state && targetWin.history.state.title === title) return;
        } catch (err) { console.error('Unable to access History for this window', err); return; }
        stateObj.title = title;
        stateLabel = 'Wikipedia Article : ' + title;
    } else if (titleSearch && !(titleSearch === '')) {
        stateObj.titleSearch = titleSearch;
        stateLabel = 'Wikipedia search : ' + titleSearch;
    } else return;
    // Edge Legacy and IE cannot push history state to another window/tab and produce an exception;
    // independent navigation history is therefore disabled for these browsers
    try {
        targetWin.history.pushState(stateObj, stateLabel, targetWin.location.pathname);
    } catch (error) {
        history.pushState(stateObj, stateLabel, window.location.pathname);
    }
}

/**
 * Gets the ZIM URL (namespace and url) of a document displayed in ServiceWorker mode from its location
 * @param {Location|URL} location The location of the document
 * @returns {String|null} The ZIM URL, or null if the document is not in the loaded archive
 */
function getZimUrlFromLocation (location) {
    var archive = appstate.selectedArchive;
    var parts = /\/([^/]+)\/([-ABCIJMUVWX]\/.+)$/.exec(location.pathname);
    if (!parts || !archive || decodeURIComponent(parts[1]) !== archive.file.name) return null;
    if (archive.zimType !== 'zimit') return decodeURIComponent(parts[2]);
    // Classic Zimit archives store their URLs encoded and with any querystring. The document in #replay_iframe, and a link opened
    // in a new tab from the browser's context menu, have the ReplayWorker's form (e.g. C/A/mp_/https://iep.utm.edu/), so we turn
    // it into the ZIM URL form (C/A/iep.utm.edu/)
    return parts[2].replace(/^((?:[-ABCIJMUVWX]\/)+)mp_\/[a-z]+:\/\//i, '$1') + location.search;
}

/**
 * Adds an article to the list of recently visited articles for the loaded archive (unless the user has turned this off).
 * A redirect is recorded as its target, so that an article only appears once whichever backend loaded it, and only
 * HTML documents are recorded. The archive's home page is not added, because the Home button already opens it
 * @param {String} path The ZIM URL of the document the user navigated to
 * @param {String} title Optional title of the displayed document (if empty, the title of the dirEntry is used)
 * @param {DirEntry} dirEntry Optional dirEntry of the displayed article, if already known, which saves looking it up again
 */
function recordVisitedArticle (path, title, dirEntry) {
    if (!params.recordArticleHistory || !path) return;
    var archive = appstate.selectedArchive;
    // DEV: When the dirEntry isn't known, this lookup uses the JS reader even when libzim is serving the content, which works
    // because the JS reader is always loaded
    var lookup = dirEntry ? Promise.resolve(dirEntry) : archive.getDirEntryByPath(path);
    lookup.then(function (dirEntry) {
        if (dirEntry && dirEntry.isRedirect()) {
            return new Promise(function (resolve) {
                archive.resolveRedirect(dirEntry, resolve);
            });
        }
        return dirEntry;
    }).then(function (dirEntry) {
        // Check the user hasn't opened another archive in the meantime
        if (!dirEntry || archive !== appstate.selectedArchive || !/\bx?html/i.test(dirEntry.getMimetype())) return;
        var zimUrl = dirEntry.namespace + '/' + dirEntry.url;
        // For classic Zimit archives, the main-page entry is only a loader page, so we also compare the real start page
        var homePages = [archive.landingPageUrl, archive.zimitStartPage].map(function (url) {
            return url ? url.replace(/\/$/, '') : url;
        });
        // The user may have turned history off in another tab in the meantime
        if (~homePages.indexOf(zimUrl.replace(/\/$/, '')) || !isArticleHistoryOn()) return;
        articleHistory.record(zimUrl, title || dirEntry.getTitleOrUrl());
    }).catch(function (err) {
        console.warn('Could not record the visit to', path, err);
    });
}

/**
 * Says whether history is on, as it is unless the user has turned it off. The setting is read again from the settings store, because
 * the user may have changed it in another tab, and if it has been turned off there, the list that this tab holds in memory is deleted
 * as well, with any links to it
 * @returns {Boolean} True if history is on
 */
function isArticleHistoryOn () {
    if (params.storeType === 'local_storage' || params.storeType === 'cookie') {
        // History is on by default, so it only counts as off if the user has turned it off
        var isOn = settingsStore.getItem('recordArticleHistory') !== 'false';
        if (isOn !== params.recordArticleHistory) {
            params.recordArticleHistory = isOn;
            document.getElementById('recordArticleHistoryCheck').checked = isOn;
            if (!isOn) clearArticleHistory();
        }
    }
    return params.recordArticleHistory;
}

/**
 * Deletes the lists of recently visited articles for all archives and removes any links to them, when the user clears the history
 * or turns it off. The article displayed now can then be recorded again when it is next opened
 */
function clearArticleHistory () {
    articleHistory.clear();
    removeArticleHistoryLinks();
    lastLoadedArticleLocation = '';
}

/**
 * Removes the links to the recently visited articles from #articleList and hides the list, so that a history that has been cleared
 * or turned off, in this or another instance of the app, can't be opened again with Enter in the search field. Ordinary search
 * results are left alone
 */
function removeArticleHistoryLinks () {
    var articleList = document.getElementById('articleList');
    if (!articleList.querySelector('[data-history-path]')) return;
    while (articleList.firstChild) articleList.removeChild(articleList.firstChild);
    document.getElementById('articleListHeaderMessage').textContent = '';
    document.getElementById('articleListWithHeader').style.display = 'none';
}

/**
 * Shows the list of recently visited articles in place of the search results, if history is on and the list is not empty
 */
function showArticleHistory () {
    // Show no more entries than the user has chosen for search results. All the stored entries are kept, so that lowering
    // that setting doesn't delete any history
    var entries = isArticleHistoryOn() ? articleHistory.getEntries().slice(0, params.maxSearchResultsSize) : [];
    // The list may have been cleared in another instance of the app without this one being told, so any links still here are removed
    if (!entries.length) {
        removeArticleHistoryLinks();
        return;
    }
    if (!appstate.selectedArchive || !appstate.selectedArchive.isReady()) return;
    var articleList = document.getElementById('articleList');
    while (articleList.firstChild) articleList.removeChild(articleList.firstChild);
    document.getElementById('articleListHeaderMessage').textContent = 'Recently visited articles';
    entries.forEach(function (entry, i) {
        var link = document.createElement('a');
        link.href = '#';
        link.className = 'list-group-item' + (i === 0 ? ' hover' : '');
        link.setAttribute('role', 'option');
        link.setAttribute('data-history-path', entry.path);
        // We use a text node so that a title from the ZIM is never interpreted as HTML
        link.appendChild(document.createTextNode(entry.title));
        var time = document.createElement('small');
        time.className = 'text-muted float-right';
        time.textContent = new Date(entry.time).toLocaleString();
        link.appendChild(time);
        // We have to use mousedown instead of click, as otherwise the blur event of the search box hides the list first
        link.addEventListener('mousedown', function (e) {
            e.preventDefault();
            goToHistoryEntry(entry.path);
        });
        articleList.appendChild(link);
    });
    document.getElementById('articleListWithHeader').style.display = '';
    var headerHeight = document.getElementById('top').getBoundingClientRect().height;
    var footerHeight = document.getElementById('footer').getBoundingClientRect().height;
    scrollbox.style.height = window.innerHeight - headerHeight - footerHeight + 'px';
}

/**
 * Opens an article from the list of recently visited articles
 * @param {String} path The ZIM path of the article
 */
function goToHistoryEntry (path) {
    document.getElementById('articleListWithHeader').style.display = 'none';
    document.getElementById('articleContent').contentWindow.focus();
    // Ensure the article is displayed in the iframe, not a new window or tab
    appstate.target = 'iframe';
    params.isLandingPage = false;
    goToArticle(path);
}

/**
 * Extracts the content of the given article pathname, or a downloadable file, from the ZIM
 *
 * @param {String} path The pathname (namespace + filename) to the article or file to be extracted
 * @param {Boolean|String} download A Bolean value that will trigger download of title, or the filename that should
 *     be used to save the file in local FS (in HTML5 spec, a string value for the download attribute is optional)
 * @param {String} contentType The mimetype of the downloadable file, if known
 * @param {String} pathEnc The fully encoded version of the path for use with some Zimit archives
 */
function goToArticle (path, download, contentType, pathEnc) {
    var pathForServiceWorker = path;
    path = path.replace(/\??isKiwixHref/, '');
    appstate.expectedArticleURLToBeDisplayed = path;
    // This removes any search highlighting
    clearFindInArticle();
    var shortTitle = path.replace(/[^/]+\//g, '').substring(0, 18);
    uiUtil.pollSpinner('Loading ' + shortTitle);
    var zimName = appstate.selectedArchive.file.name.replace(/\.[^.]+$/, '').replace(/_\d+-\d+$/, '');
    if (~path.indexOf(params.cachedStartPages[zimName])) {
        goToMainArticle();
        return;
    }
    appstate.selectedArchive.getDirEntryByPath(path).then(function (dirEntry) {
        var mimetype = contentType || dirEntry ? dirEntry.getMimetype() : '';
        if (dirEntry === null || dirEntry === undefined) {
            // We did not reach an article, so any chain of HTML redirects ends here [kiwix-js-pwa #931]
            htmlRedirectHops = 0;
            uiUtil.clearSpinner();
            console.error('Article with title ' + path + ' not found in the archive');
            if (params.zimType === 'zimit') {
                if (pathEnc) {
                    // We failed to get path, so we should try the fully encoded version instead
                    goToArticle(pathEnc, download, contentType);
                } else {
                    var anchor = {
                        href: path.replace(/^(C\/)?A\//, ''),
                        target: '_blank'
                    };
                    uiUtil.warnAndOpenExternalLinkInNewTab(null, anchor);
                    setTab();
                }
            } else {
                uiUtil.systemAlert('<p>Sorry, but we couldn\'t find the article:</p><p><i>' + util.escapeHtml(path) + '</i></p><p>in this archive!</p>');
            }
        } else if (download || /\/(epub|pdf|zip|.*opendocument|.*officedocument|tiff|mp4|webm|mpeg|octet-stream)\b/i.test(mimetype)) {
            // We are opening or downloading a file rather than displaying an article, so any chain of HTML redirects ends here
            htmlRedirectHops = 0;
            // PDFs can be treated as a special case, as they can be displayed directly in a browser window or tab in most browsers (but not UWP)
            if (!/UWP/.test(params.appType) && params.contentInjectionMode === 'serviceworker' && (/\/pdf\b/.test(mimetype) || /\.pdf([?#]|$)/i.test(dirEntry.url))) {
                window.open(document.location.pathname.replace(/[^/]+$/, '') + appstate.selectedArchive.file.name + '/' + pathForServiceWorker,
                    params.windowOpener === 'tab' ? '_blank' : 'Download PDF',
                    params.windowOpener === 'window' ? 'toolbar=0,location=0,menubar=0,width=800,height=600,resizable=1,scrollbars=1' : null);
            } else {
                download = true;
                appstate.selectedArchive.readBinaryFile(dirEntry, function (fileDirEntry, content) {
                    uiUtil.displayFileDownloadAlert(path, download, mimetype, content);
                    uiUtil.clearSpinner();
                });
            }
        } else {
            // params.isLandingPage = false;
            document.querySelectorAll('.alert').forEach(function (el) {
                el.style.display = 'none';
            });
            document.getElementById('welcomeText').style.display = 'none';
            resizeIFrame();
            readArticle(dirEntry);
        }
    }).catch(function (e) {
        htmlRedirectHops = 0;
        console.error('Error reading article with title ' + path, e);
        uiUtil.clearSpinner();
        if (params.appIsLaunching) {
            goToMainArticle();
        } else {
            // Tell the user, e.g. if the archive's folder has been renamed since it was loaded
            uiUtil.systemAlert(uiUtil.isFileAccessError(e) ? uiUtil.fileAccessErrorMessage(e)
                : '<p>Sorry, but we could not read the article:</p><p><i>' + util.escapeHtml(path) + '</i></p>' +
                '<p>[System error message: ' + util.escapeHtml(e && e.message || e) + ']</p>', 'Error reading article');
        }
        // Line below prevents bootloop
        params.appIsLaunching = false;
    });
}

function goToRandomArticle () {
    if (appstate.selectedArchive !== null && appstate.selectedArchive.isReady()) {
        uiUtil.pollSpinner();
        appstate.selectedArchive.getRandomDirEntry(function (dirEntry) {
            if (dirEntry === null || dirEntry === undefined) {
                uiUtil.clearSpinner();
                uiUtil.systemAlert('Error finding random article', 'Error finding article');
            } else {
                // We fall back to the old A namespace to support old ZIM files without a text/html MIME type for articles
                // DEV: If minorVersion is 1, then we are using a v1 article-only title listing. By definition,
                // all dirEntries in an article-only listing must be articles.
                if (appstate.selectedArchive.file.minorVersion >= 1 || /text\/html\b/i.test(dirEntry.getMimetype()) ||
                    params.zimType !== 'zimit' && dirEntry.namespace === 'A') {
                    params.isLandingPage = false;
                    uiUtil.hideActiveContentWarning();
                    readArticle(dirEntry);
                } else {
                    // If the random title search did not end up on an article,
                    // we try again, until we find one
                    goToRandomArticle();
                }
            }
        });
    } else {
        // Showing the relevant error message and redirecting to config page for adding the ZIM file
        uiUtil.systemAlert('Archive not set: please select an archive', 'No archive selected').then(function () {
            document.getElementById('btnConfigure').click();
        });
    }
}

function goToMainArticle () {
    uiUtil.pollSpinner();
    params.isLandingPage = true;
    appstate.selectedArchive.getMainPageDirEntry(function (dirEntry) {
        if (dirEntry === null || dirEntry === undefined) {
            params.isLandingPage = false;
            console.error('Error finding main article.');
            uiUtil.clearSpinner();
            document.getElementById('welcomeText').style.display = '';
            uiUtil.systemAlert('We cannot find the landing page!<br />' +
                    'Please check that this ZIM archive is valid. You may be able to search for other pages in the ZIM above.',
                    'Main page not found!');
        } else {
            // DEV: see comment above under goToRandomArticle()
            var setMainPage = function (dirEntry) {
                params.isLandingPage = true;
                appstate.selectedArchive.landingPageUrl = dirEntry.namespace + '/' + dirEntry.url;
                readArticle(dirEntry);
            };
            if (dirEntry.redirect) {
                appstate.selectedArchive.resolveRedirect(dirEntry, setMainPage);
            } else if (/text/.test(dirEntry.getMimetype()) || dirEntry.namespace === 'A') {
                setMainPage(dirEntry);
            } else {
                params.isLandingPage = false;
                console.error('The main page of this archive does not seem to be an article');
                uiUtil.clearSpinner();
                document.getElementById('welcomeText').style.display = '';
                uiUtil.systemAlert('The main page of this archive does not seem to be an article!<br />' +
                    'Please check that this ZIM archive is valid. You may be able to search for other pages in the ZIM above.',
                    'Invalid article!');
            }
        }
    });
}

export default {};
