/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment node
 */

'use strict';

let React;
let ReactFabric;
let createReactNativeComponentClass;
let act;
let View;
let Text;

describe('Fabric FragmentRefs', () => {
  beforeEach(() => {
    jest.resetModules();

    require('react-native/Libraries/ReactPrivate/InitializeNativeFabricUIManager');

    React = require('react');
    ReactFabric = require('react-native-renderer/fabric');
    createReactNativeComponentClass =
      require('react-native/react-private-interface')
        .ReactNativeViewConfigRegistry.register;
    ({act} = require('internal-test-utils'));
    View = createReactNativeComponentClass('RCTView', () => ({
      validAttributes: {nativeID: true},
      uiViewClassName: 'RCTView',
    }));
    Text = createReactNativeComponentClass('RCTText', () => ({
      validAttributes: {nativeID: true},
      uiViewClassName: 'RCTText',
    }));
  });

  it('attaches a ref to Fragment', async () => {
    const fragmentRef = React.createRef();

    await act(() =>
      ReactFabric.render(
        <View>
          <React.Fragment ref={fragmentRef}>
            <View>
              <Text>Hi</Text>
            </View>
          </React.Fragment>
        </View>,
        11,
        null,
        true,
      ),
    );

    expect(fragmentRef.current).not.toBe(null);
  });

  it('accepts a ref callback', async () => {
    let fragmentRef;

    await act(() => {
      ReactFabric.render(
        <React.Fragment ref={ref => (fragmentRef = ref)}>
          <View nativeID="child">
            <Text>Hi</Text>
          </View>
        </React.Fragment>,
        11,
        null,
        true,
      );
    });

    expect(fragmentRef && fragmentRef._fragmentFiber).toBeTruthy();
  });

  it('attaches a ref to Fragment with direct text children', async () => {
    const fragmentRef = React.createRef();

    await act(() =>
      ReactFabric.render(
        <Text>
          <React.Fragment ref={fragmentRef}>hello</React.Fragment>
        </Text>,
        11,
        null,
        true,
      ),
    );

    expect(fragmentRef.current).not.toBe(null);
  });

  describe('text children', () => {
    it('skips text in observeUsing, unobserveUsing and getClientRects', async () => {
      const fragmentRef = React.createRef();
      const nestedRef = React.createRef();
      const observed = [];
      const unobserved = [];
      const observer = {
        observe: entry => {
          observed.push(entry.__internalInstanceHandle.pendingProps.nativeID);
        },
        unobserve: entry => {
          unobserved.push(entry.__internalInstanceHandle.pendingProps.nativeID);
        },
      };

      await act(() =>
        ReactFabric.render(
          <Text>
            <React.Fragment ref={fragmentRef}>
              hello
              <Text nativeID="A" ref={nestedRef}>
                nested
              </Text>
            </React.Fragment>
          </Text>,
          11,
          null,
          true,
        ),
      );

      const rect = {x: 1, y: 2, width: 3, height: 4};
      nestedRef.current.getBoundingClientRect = jest.fn(() => rect);

      fragmentRef.current.observeUsing(observer);
      expect(observed).toEqual(['A']);
      fragmentRef.current.unobserveUsing(observer);
      expect(unobserved).toEqual(['A']);
      expect(fragmentRef.current.getClientRects()).toEqual([rect]);
    });

    it('compareDocumentPosition resolves text children', async () => {
      const fragmentRef = React.createRef();
      const otherRef = React.createRef();

      await act(() =>
        ReactFabric.render(
          <Text>
            <React.Fragment ref={fragmentRef}>hello</React.Fragment>
            <Text ref={otherRef}>other</Text>
          </Text>,
          11,
          null,
          true,
        ),
      );

      // The mocked public text instance has no compareDocumentPosition,
      // so provide one to verify the text child is resolved.
      const textFiber = fragmentRef.current._fragmentFiber.child;
      const compareDocumentPosition = jest.fn(() => 4);
      textFiber.stateNode.publicInstance = {compareDocumentPosition};

      const previousNode = global.Node;
      global.Node = {
        DOCUMENT_POSITION_DISCONNECTED: 1,
        DOCUMENT_POSITION_PRECEDING: 2,
        DOCUMENT_POSITION_FOLLOWING: 4,
        DOCUMENT_POSITION_CONTAINS: 8,
        DOCUMENT_POSITION_CONTAINED_BY: 16,
        DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC: 32,
      };
      try {
        fragmentRef.current.compareDocumentPosition(otherRef.current);
      } finally {
        global.Node = previousNode;
      }
      expect(compareDocumentPosition).toHaveBeenCalledWith(otherRef.current);
    });
  });

  describe('observers', () => {
    it('does not observe raw text with a canonical record', async () => {
      const {
        ReactNativeFeatureFlags,
      } = require('react-native/react-private-interface');
      ReactNativeFeatureFlags.enableStableFabricTextIdentity = () => true;
      const fragmentRef = React.createRef();
      const childRef = React.createRef();
      const observer = {observe: jest.fn(), unobserve: jest.fn()};
      const render = show => {
        ReactFabric.render(
          <Text>
            <React.Fragment ref={fragmentRef}>
              {show && 'raw text'}
              {show && <Text ref={childRef}>nested text</Text>}
            </React.Fragment>
          </Text>,
          11,
          null,
          true,
        );
      };
      await act(() => render(false));
      fragmentRef.current.observeUsing(observer);
      await act(() => render(true));
      expect(observer.observe).toHaveBeenCalledTimes(1);
      expect(observer.observe).toHaveBeenCalledWith(childRef.current);
      await act(() => render(false));
      fragmentRef.current.unobserveUsing(observer);
    });

    it('observes children, newly added children', async () => {
      let logs = [];
      const observer = {
        observe: entry => {
          // Here we reference internals because we don't need to mock the native observer
          // We only need to test that each child node is observed on insertion
          logs.push(entry.__internalInstanceHandle.pendingProps.nativeID);
        },
      };
      function Test({showB}) {
        const fragmentRef = React.useRef(null);
        React.useEffect(() => {
          fragmentRef.current.observeUsing(observer);
          const lastRefValue = fragmentRef.current;
          return () => {
            lastRefValue.unobserveUsing(observer);
          };
        }, []);
        return (
          <View nativeID="parent">
            <React.Fragment ref={fragmentRef}>
              <View nativeID="A" />
              {showB && <View nativeID="B" />}
            </React.Fragment>
          </View>
        );
      }

      await act(() => {
        ReactFabric.render(<Test showB={false} />, 11, null, true);
      });
      expect(logs).toEqual(['A']);
      logs = [];
      await act(() => {
        ReactFabric.render(<Test showB={true} />, 11, null, true);
      });
      expect(logs).toEqual(['B']);
    });
  });
});
