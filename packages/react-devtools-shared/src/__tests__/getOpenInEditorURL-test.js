/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

jest.mock('react-devtools-shared/src/storage', () => ({
  localStorageGetItem: jest.fn(),
  localStorageSetItem: jest.fn(),
  sessionStorageGetItem: jest.fn(),
  sessionStorageRemoveItem: jest.fn(),
  sessionStorageSetItem: jest.fn(),
}));

const {localStorageGetItem} = require('react-devtools-shared/src/storage');
const {getOpenInEditorURL} = require('react-devtools-shared/src/utils');
const {
  LOCAL_STORAGE_OPEN_IN_EDITOR_URL,
  LOCAL_STORAGE_OPEN_IN_EDITOR_URL_PRESET,
} = require('react-devtools-shared/src/constants');

describe('getOpenInEditorURL', () => {
  beforeEach(() => {
    localStorageGetItem.mockReset();
  });

  it('returns a valid persisted URL string', () => {
    localStorageGetItem.mockImplementation(key => {
      if (key === LOCAL_STORAGE_OPEN_IN_EDITOR_URL) {
        return JSON.stringify('my-editor://open/{path}:{line}');
      }
      return null;
    });

    expect(getOpenInEditorURL()).toBe('my-editor://open/{path}:{line}');
  });

  it('falls back to the default URL when the persisted value is not a string', () => {
    for (const raw of [
      '123',
      'true',
      'null',
      '{"url":"my-editor://open"}',
      '[]',
    ]) {
      localStorageGetItem.mockImplementation(key => {
        if (key === LOCAL_STORAGE_OPEN_IN_EDITOR_URL) {
          return raw;
        }
        return null;
      });

      expect(typeof getOpenInEditorURL()).toBe('string');
      expect(getOpenInEditorURL()).toContain('{path}');
    }
  });

  it('still honors the vscode preset', () => {
    localStorageGetItem.mockImplementation(key => {
      if (key === LOCAL_STORAGE_OPEN_IN_EDITOR_URL_PRESET) {
        return '"vscode"';
      }
      return null;
    });

    expect(getOpenInEditorURL()).toBe('vscode://file/{path}:{line}:{column}');
  });
});
