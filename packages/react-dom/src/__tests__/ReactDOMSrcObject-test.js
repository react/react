/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment ./scripts/jest/ReactDOMServerIntegrationEnvironment
 */

'use strict';

// Polyfills for test environment
global.ReadableStream =
  require('web-streams-polyfill/ponyfill/es6').ReadableStream;
global.TextEncoder = require('util').TextEncoder;

describe('ReactDOMSrcObject', () => {
  let React;
  let ReactDOMClient;
  let ReactDOMFizzServer;
  let act;
  let container;
  let assertConsoleErrorDev;

  function mockSrcObject() {
    const prototype = window.HTMLMediaElement.prototype;
    const original = Object.getOwnPropertyDescriptor(prototype, 'srcObject');
    const values = new WeakMap();
    Object.defineProperty(prototype, 'srcObject', {
      configurable: true,
      get() {
        return values.get(this) || null;
      },
      set(value) {
        values.set(this, value);
      },
    });
    return () => {
      if (original) {
        Object.defineProperty(prototype, 'srcObject', original);
      } else {
        delete prototype.srcObject;
      }
    };
  }

  function createStream(id) {
    return {id, getTracks() {}};
  }

  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactDOMClient = require('react-dom/client');
    ReactDOMFizzServer = require('react-dom/server.edge');
    act = require('internal-test-utils').act;

    assertConsoleErrorDev =
      require('internal-test-utils').assertConsoleErrorDev;

    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
    jest.restoreAllMocks();
  });

  // @gate enableSrcObject
  it('can render a Blob as an img src', async () => {
    const root = ReactDOMClient.createRoot(container);
    const ref = React.createRef();

    const blob = new Blob();
    await act(() => {
      root.render(<img src={blob} ref={ref} />);
    });

    expect(ref.current.src).toMatch(/^blob:/);
  });

  // @gate enableSrcObject
  it('can render a Blob as a picture img src', async () => {
    const root = ReactDOMClient.createRoot(container);
    const ref = React.createRef();

    const blob = new Blob();
    await act(() => {
      root.render(
        <picture>
          <img src={blob} ref={ref} />
        </picture>,
      );
    });

    expect(ref.current.src).toMatch(/^blob:/);
  });

  // @gate enableSrcObject
  it('can render a Blob as a video and audio src', async () => {
    const root = ReactDOMClient.createRoot(container);
    const videoRef = React.createRef();
    const audioRef = React.createRef();

    const blob = new Blob();
    await act(() => {
      root.render(
        <>
          <video src={blob} ref={videoRef} />
          <audio src={blob} ref={audioRef} />
        </>,
      );
    });

    expect(videoRef.current.src).toMatch(/^blob:/);
    expect(audioRef.current.src).toMatch(/^blob:/);
  });

  // @gate enableSrcObject
  it('falls back to srcObject when createObjectURL rejects a media source', async () => {
    const root = ReactDOMClient.createRoot(container);
    const ref = React.createRef();
    const stream = createStream('stream');
    const restoreSrcObject = mockSrcObject();
    jest.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      throw new TypeError('Unsupported object type');
    });

    try {
      await act(() => {
        root.render(<video src={stream} ref={ref} />);
      });

      expect(URL.createObjectURL).toHaveBeenCalledWith(stream);
      expect(ref.current.srcObject).toBe(stream);
      expect(ref.current.hasAttribute('src')).toBe(false);

      await act(() => {
        root.render(<video src="next.mp4" ref={ref} />);
      });

      expect(ref.current.srcObject).toBe(null);
      expect(ref.current.getAttribute('src')).toBe('next.mp4');

      await act(() => {
        root.render(<video ref={ref} />);
      });

      expect(ref.current.srcObject).toBe(null);
      expect(ref.current.hasAttribute('src')).toBe(false);
    } finally {
      await act(() => {
        root.unmount();
      });
      restoreSrcObject();
    }
  });

  // @gate enableSrcObject
  it('hydrates a media source through srcObject when createObjectURL throws', async () => {
    const stream = createStream('hydrated stream');
    const restoreSrcObject = mockSrcObject();
    container.innerHTML = '<video src="server-video.mp4"></video>';
    jest.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      throw new TypeError('Unsupported object type');
    });

    let root;
    try {
      await act(() => {
        root = ReactDOMClient.hydrateRoot(container, <video src={stream} />);
      });

      const video = container.firstChild;
      expect(video.srcObject).toBe(stream);
      expect(video.hasAttribute('src')).toBe(false);
    } finally {
      await act(() => {
        root.unmount();
      });
      restoreSrcObject();
    }
  });

  // @gate enableSrcObject
  it('hydrates a non-Blob media source when createObjectURL succeeds', async () => {
    const source = {id: 'object URL source'};
    const restoreSrcObject = mockSrcObject();
    container.innerHTML = '<video src="server-video.mp4"></video>';
    jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:hydrated-source');

    let root;
    try {
      await act(() => {
        root = ReactDOMClient.hydrateRoot(container, <video src={source} />);
      });

      const video = container.firstChild;
      expect(video.getAttribute('src')).toBe('blob:hydrated-source');
      expect(video.srcObject).toBe(null);
    } finally {
      await act(() => {
        root.unmount();
      });
      restoreSrcObject();
    }
  });

  // @gate enableSrcObject
  it('clears stale srcObject and src attributes across media source transitions', async () => {
    const root = ReactDOMClient.createRoot(container);
    const ref = React.createRef();
    const streamA = createStream('A');
    const streamB = createStream('B');
    const blob = new Blob(['blob source'], {type: 'video/mp4'});
    const streams = new WeakSet([streamA, streamB]);
    const restoreSrcObject = mockSrcObject();
    let nextObjectURL = 0;

    jest.spyOn(URL, 'createObjectURL').mockImplementation(value => {
      if (streams.has(value)) {
        throw new TypeError('MediaStream uses srcObject');
      }
      return `blob:transition-${++nextObjectURL}`;
    });

    async function render(src) {
      await act(() => {
        root.render(<video ref={ref} src={src} />);
      });
    }

    try {
      await render(streamA);
      expect(ref.current.srcObject).toBe(streamA);
      expect(ref.current.hasAttribute('src')).toBe(false);

      await render(streamB);
      expect(ref.current.srcObject).toBe(streamB);
      expect(ref.current.hasAttribute('src')).toBe(false);

      await render(null);
      expect(ref.current.srcObject).toBe(null);
      expect(ref.current.hasAttribute('src')).toBe(false);

      await render(streamA);
      expect(ref.current.srcObject).toBe(streamA);
      expect(ref.current.hasAttribute('src')).toBe(false);

      await render(blob);
      expect(ref.current.srcObject).toBe(null);
      expect(ref.current.getAttribute('src')).toMatch(/^blob:transition-/);

      await render(streamB);
      expect(ref.current.srcObject).toBe(streamB);
      expect(ref.current.hasAttribute('src')).toBe(false);

      await render('https://example.com/video.mp4');
      expect(ref.current.srcObject).toBe(null);
      expect(ref.current.getAttribute('src')).toBe(
        'https://example.com/video.mp4',
      );
    } finally {
      await act(() => {
        root.unmount();
      });
      restoreSrcObject();
    }
  });

  // @gate enableSrcObject || !__DEV__
  it('warn when rendering a Blob as a source src of a video, audio or picture element', async () => {
    const root = ReactDOMClient.createRoot(container);
    const videoRef = React.createRef();
    const audioRef = React.createRef();
    const pictureRef = React.createRef();

    const blob = new Blob();
    await act(() => {
      root.render(
        <>
          <video ref={videoRef}>
            <source src={blob} />
          </video>
          <audio ref={audioRef}>
            <source src={blob} />
          </audio>
          <picture ref={pictureRef}>
            <source src={blob} />
            <img />
          </picture>
        </>,
      );
    });

    assertConsoleErrorDev([
      'Passing Blob, MediaSource or MediaStream to <source src> is not supported. ' +
        'Pass it directly to <img src>, <video src> or <audio src> instead.' +
        '\n    in source (at **)',
      'Passing Blob, MediaSource or MediaStream to <source src> is not supported. ' +
        'Pass it directly to <img src>, <video src> or <audio src> instead.' +
        '\n    in source (at **)',
      'Passing Blob, MediaSource or MediaStream to <source src> is not supported. ' +
        'Pass it directly to <img src>, <video src> or <audio src> instead.' +
        '\n    in source (at **)',
    ]);
    expect(videoRef.current.firstChild.src).not.toMatch(/^blob:/);
    expect(videoRef.current.firstChild.src).toContain('[object%20Blob]'); // toString:ed
    expect(audioRef.current.firstChild.src).not.toMatch(/^blob:/);
    expect(audioRef.current.firstChild.src).toContain('[object%20Blob]'); // toString:ed
    expect(pictureRef.current.firstChild.src).not.toMatch(/^blob:/);
    expect(pictureRef.current.firstChild.src).toContain('[object%20Blob]'); // toString:ed
  });

  async function readContent(stream) {
    const reader = stream.getReader();
    let content = '';
    while (true) {
      const {done, value} = await reader.read();
      if (done) {
        return content;
      }
      content += Buffer.from(value).toString('utf8');
    }
  }

  // @gate enableSrcObject
  it('can SSR a Blob as an img src', async () => {
    const blob = new Blob([new Uint8Array([69, 230, 156, 181, 68, 75])], {
      type: 'image/jpeg',
    });

    const ref = React.createRef();

    function App() {
      return <img src={blob} ref={ref} />;
    }

    const stream = await ReactDOMFizzServer.renderToReadableStream(<App />);
    container.innerHTML = await readContent(stream);

    expect(container.firstChild.src).toBe('data:image/jpeg;base64,ReactURL');

    await act(() => {
      ReactDOMClient.hydrateRoot(container, <App />);
    });

    expect(container.firstChild.src).toBe('data:image/jpeg;base64,ReactURL');
  });

  // @gate enableSrcObject
  it('errors in DEV when mismatching a Blob during hydration', async () => {
    const blob = new Blob([new Uint8Array([69, 230, 156, 181, 68, 75])], {
      type: 'image/jpeg',
    });

    const ref = React.createRef();

    const stream = await ReactDOMFizzServer.renderToReadableStream(
      <img src={blob} ref={ref} />,
    );
    container.innerHTML = await readContent(stream);

    expect(container.firstChild.src).toBe('data:image/jpeg;base64,ReactURL');

    const clientBlob = new Blob([new Uint8Array([69, 230, 156, 181, 68])], {
      type: 'image/jpeg',
    });

    await act(() => {
      ReactDOMClient.hydrateRoot(container, <img src={clientBlob} ref={ref} />);
    });

    assertConsoleErrorDev([
      "A tree hydrated but some attributes of the server rendered HTML didn't match the client properties. " +
        "This won't be patched up. This can happen if a SSR-ed Client Component used:\n\n" +
        "- A server/client branch `if (typeof window !== 'undefined')`.\n" +
        "- Variable input such as `Date.now()` or `Math.random()` which changes each time it's called.\n" +
        "- Date formatting in a user's locale which doesn't match the server.\n" +
        '- External changing data without sending a snapshot of it along with the HTML.\n' +
        '- Invalid HTML tag nesting.\n\n' +
        'It can also happen if the client has a browser extension installed which messes with the HTML before React loaded.\n\n' +
        'https://react.dev/link/hydration-mismatch\n\n' +
        '  <img\n' +
        '+   src={Blob:image/jpeg}\n' +
        '-   src="data:image/jpeg;base64,ReactURL"\n' +
        '    ref={{current:null}}\n' +
        '  >\n' +
        '\n    in img (at **)',
    ]);

    // The original URL left in place.
    expect(container.firstChild.src).toBe('data:image/jpeg;base64,ReactURL');
  });
});
