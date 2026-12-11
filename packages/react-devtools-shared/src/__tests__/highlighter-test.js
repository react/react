/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

describe('Highlighter', () => {
  let setupHighlighter;
  let isReactNativeEnvironment;
  let bridgeListeners: Map<string, Function>;
  let bridge;
  let agent;

  function setNavigatorProduct(product: string) {
    Object.defineProperty(navigator, 'product', {
      value: product,
      configurable: true,
    });
  }

  beforeEach(() => {
    jest.resetModules();
    setupHighlighter =
      require('react-devtools-shared/src/backend/views/Highlighter').default;
    isReactNativeEnvironment =
      require('react-devtools-shared/src/backend/utils').isReactNativeEnvironment;

    bridgeListeners = new Map();
    bridge = {
      addListener: (event: string, listener: Function) => {
        bridgeListeners.set(event, listener);
      },
      send: jest.fn(),
    };
    agent = {emit: jest.fn()};
    setupHighlighter((bridge: any), (agent: any));
  });

  afterEach(() => {
    // Restore the jsdom default (defined on Navigator.prototype).
    delete (navigator: any).product;
    jest.restoreAllMocks();
  });

  function startInspectingHost() {
    const listener = bridgeListeners.get('startInspectingHost');
    if (listener == null) {
      throw new Error('startInspectingHost listener not registered');
    }
    listener(false);
  }

  function stopInspectingHost() {
    const listener = bridgeListeners.get('stopInspectingHost');
    if (listener == null) {
      throw new Error('stopInspectingHost listener not registered');
    }
    listener();
  }

  it('uses DOM listeners in the browser', () => {
    const addEventListener = jest.spyOn(window, 'addEventListener');
    const removeEventListener = jest.spyOn(window, 'removeEventListener');

    expect(isReactNativeEnvironment()).toBe(false);

    startInspectingHost();
    expect(addEventListener).toHaveBeenCalledWith(
      'click',
      expect.any(Function),
      true,
    );
    expect(agent.emit).not.toHaveBeenCalledWith('startInspectingNative');

    stopInspectingHost();
    expect(removeEventListener).toHaveBeenCalledWith(
      'click',
      expect.any(Function),
      true,
    );
    expect(agent.emit).not.toHaveBeenCalledWith('stopInspectingNative');
  });

  it('delegates to React Native when the global is an EventTarget with a document', () => {
    setNavigatorProduct('ReactNative');
    const addEventListener = jest.spyOn(window, 'addEventListener');
    const removeEventListener = jest.spyOn(window, 'removeEventListener');

    // jsdom provides window.addEventListener and window.document, which
    // previously made React Native look like a browser.
    expect(typeof window.addEventListener).toBe('function');
    expect(window.document).not.toBe(undefined);
    expect(isReactNativeEnvironment()).toBe(true);

    startInspectingHost();
    expect(agent.emit).toHaveBeenCalledWith('startInspectingNative');
    expect(addEventListener).not.toHaveBeenCalled();

    stopInspectingHost();
    expect(agent.emit).toHaveBeenCalledWith('stopInspectingNative');
    expect(removeEventListener).not.toHaveBeenCalled();
  });
});
