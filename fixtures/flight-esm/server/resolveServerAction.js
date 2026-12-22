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

function getServerActionIdFromFormData(formData) {
  let actionKey = null;
  for (const key of formData.keys()) {
    if (key.startsWith('$ACTION_REF_') || key.startsWith('$ACTION_ID_')) {
      actionKey = key;
    }
  }
  if (actionKey == null) {
    return null;
  }
  if (actionKey.startsWith('$ACTION_ID_')) {
    return actionKey.slice('$ACTION_ID_'.length);
  }
  const metadata = formData.get(
    '$ACTION_' + actionKey.slice('$ACTION_REF_'.length) + ':0'
  );
  if (typeof metadata !== 'string') {
    return null;
  }
  try {
    const parsed = JSON.parse(metadata);
    return typeof parsed.id === 'string' ? parsed.id : null;
  } catch (x) {
    return null;
  }
}

module.exports = {
  buildServerActionManifest,
  resolveServerActionFromManifest,
  getServerActionIdFromFormData,
};
