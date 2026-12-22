'use strict';

const path = require('path');
const url = require('url');

const SERVER_REFERENCE = Symbol.for('react.server.reference');

async function buildServerActionManifest(actionsModulePath) {
  const moduleUrl = url.pathToFileURL(path.resolve(actionsModulePath)).href;
  const mod = await import(moduleUrl);
  const manifest = new Map();

  for (const exportName of Object.keys(mod)) {
    const action = mod[exportName];
    if (typeof action === 'function' && action.$$typeof === SERVER_REFERENCE) {
      manifest.set(moduleUrl + '#' + exportName, action);
    }
  }

  return manifest;
}

function resolveServerActionFromManifest(manifest, reference) {
  return manifest.get(reference);
}

module.exports = {
  buildServerActionManifest,
  resolveServerActionFromManifest,
};
