import {Suspense, use} from 'react';
import {renderToPipeableStream} from 'react-dom/server';
import {parseMs, toTree} from './shared';

// The Fizz version of a scenario. The server renders the same boundaries as the
// client version and resolves each one's data on a timer, measured from when
// the request arrived. The page isn't hydrated, so the reveals are done by the
// Fizz runtime alone: the inline <script> instructions, or the external
// runtime.
//
// A MutationObserver in the <head> records when each fallback and each
// boundary's content becomes visible, relative to the page's navigation start.
// Content streams into a hidden <div> first, so it only counts once the runtime
// has moved it into place. The parent page reads the events from
// window.__fizzEvents.

const recorder = `(function () {
  var events = [];
  var seen = {};
  function scan() {
    var time = Math.round(performance.now());
    var nodes = document.querySelectorAll('[data-fallback],[data-reveal]');
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (node.closest('[hidden]')) {
        continue;
      }
      var isReveal = node.hasAttribute('data-reveal');
      var id = isReveal ? node.dataset.reveal : node.dataset.fallback;
      var key = (isReveal ? 'reveal:' : 'fallback:') + id;
      if (seen[key]) {
        continue;
      }
      seen[key] = true;
      events.push({time: time, type: isReveal ? 'reveal' : 'fallback', id: id});
      if (isReveal) {
        // When the server resolved the data, relative to when the request
        // arrived.
        events.push({time: +node.dataset.resolvedAt, type: 'resolve', id: id});
      }
    }
  }
  new MutationObserver(scan).observe(document, {childList: true, subtree: true});
  window.__fizzEvents = events;
})();`;

function Fallback({id}) {
  return (
    <span className="box fallback" data-fallback={id}>
      Loading {id}…
    </span>
  );
}

function Content({boundary, data}) {
  const resolvedAt = use(data[boundary.id]);
  return (
    <span
      className="box"
      data-reveal={boundary.id}
      data-resolved-at={resolvedAt}>
      {boundary.id}
      {boundary.children ? (
        <Boundaries boundaries={boundary.children} data={data} />
      ) : null}
    </span>
  );
}

function Boundaries({boundaries, data}) {
  return boundaries.map(boundary => (
    <Suspense
      key={boundary.id}
      fallback={<Fallback id={boundary.id} />}
      {...(boundary.throttle !== undefined
        ? {unstable_throttle: boundary.throttle}
        : null)}>
      <Content boundary={boundary} data={data} />
    </Suspense>
  ));
}

function Document({config, data}) {
  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <title>{'Fizz: ' + config.name}</title>
        <script dangerouslySetInnerHTML={{__html: recorder}} />
        <style>{`
          body { font-family: system-ui, sans-serif; margin: 12px; }
          .box { display: inline-block; border: 1px solid #999; border-radius: 4px; padding: 8px 12px; margin: 4px; }
          .fallback { color: #888; border-style: dashed; }
        `}</style>
      </head>
      <body>
        <Boundaries boundaries={toTree(config.boundaries)} data={data} />
      </body>
    </html>
  );
}

// Called by the Vite dev server middleware in vite.config.js for /ssr.
export function render(config, {externalRuntime}, res) {
  const start = performance.now();
  const data = {};
  for (const boundary of config.boundaries) {
    data[boundary.id] = new Promise(resolve => {
      setTimeout(
        () => resolve(Math.round(performance.now() - start)),
        Number(boundary.resolveAt) || 0
      );
    });
  }
  const options = {
    onShellReady() {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      pipe(res);
    },
    onShellError(error) {
      res.statusCode = 500;
      res.end(String(error && error.stack));
    },
    onError(error) {
      console.error(error);
    },
  };
  const rootThrottle = parseMs(config.rootThrottle);
  if (rootThrottle !== undefined) {
    options.unstable_suspenseThrottle = rootThrottle;
  }
  if (externalRuntime) {
    options.unstable_externalRuntimeSrc = '/fizz-external-runtime.js';
  }
  const {pipe} = renderToPipeableStream(
    <Document config={config} data={data} />,
    options
  );
}
