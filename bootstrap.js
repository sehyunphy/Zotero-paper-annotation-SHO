/* Paper Annotation SHO for Zotero — bootstrap.js
 * Lifecycle hooks only. The plugin lives in src/core.js (pure logic) and src/app.js (Zotero UI).
 */
/* global Zotero, Services */
var ShoaCore;
var ShoaApp;

function install() {}
function uninstall() {}

async function startup({ id, version, rootURI }) {
  await Zotero.initializationPromise;
  Services.scriptloader.loadSubScript(rootURI + 'src/core.js');
  Services.scriptloader.loadSubScript(rootURI + 'src/app.js');
  await ShoaApp.startup({ id, version, rootURI });
}

function onMainWindowLoad({ window }) {
  if (ShoaApp) ShoaApp.addWindow(window);
}

function onMainWindowUnload({ window }) {
  if (ShoaApp) ShoaApp.removeWindow(window);
}

async function shutdown() {
  if (ShoaApp) await ShoaApp.shutdown();
  ShoaApp = undefined;
  ShoaCore = undefined;
}
