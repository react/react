'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const os = require('os');
const {performance} = require('perf_hooks');
const {JSDOM} = require('jsdom');

const args = new Map();
for (let i = 2; i < process.argv.length; i++) {
  const [key, value] = process.argv[i].replace(/^--/, '').split('=');
  args.set(key, value === undefined ? 'true' : value);
}

const buildRoot = path.resolve(
  args.get('build-root') || path.join(__dirname, '../../../build/node_modules')
);
const renderer = args.get('renderer') || 'profiling';
const rounds = Number(args.get('rounds') || 21);
const gcRounds = Number(args.get('gc-rounds') || 7);
const requireRecovery = args.get('require-recovery') === 'true';
const sizes = (args.get('sizes') || '100,1000,10000,100000')
  .split(',')
  .map(Number);
const outputPath = args.get('output');

process.env.NODE_ENV = 'production';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost/',
});
global.window = dom.window;
global.document = dom.window.document;
global.Node = dom.window.Node;
global.NodeFilter = dom.window.NodeFilter;
global.HTMLElement = dom.window.HTMLElement;
global.MutationObserver = dom.window.MutationObserver;
Object.defineProperty(global, 'navigator', {
  configurable: true,
  value: dom.window.navigator,
});

const React = require(path.join(buildRoot, 'react'));
const ReactDOM = require(
  path.join(
    buildRoot,
    'react-dom',
    renderer === 'profiling' ? 'profiling.js' : 'index.js'
  )
);
const ReactDOMClient =
  renderer === 'profiling'
    ? ReactDOM
    : require(path.join(buildRoot, 'react-dom', 'client.js'));

const sampleProfile = {current: null};
let commitProbeTime = null;

function CommitProbe() {
  React.useLayoutEffect(() => {
    commitProbeTime = performance.now();
  });
  return null;
}

function onRender(
  id,
  phase,
  actualDuration,
  baseDuration,
  startTime,
  commitTime
) {
  sampleProfile.current = {
    phase,
    actualDuration,
    baseDuration,
    startTime,
    commitTime,
    commitPhaseMs:
      commitProbeTime === null
        ? null
        : Math.max(0, commitProbeTime - commitTime),
  };
}

function createTree(size, text, largeVersion) {
  // The target needs a sibling so React creates a HostText Fiber instead of
  // using the HostComponent's direct-text-content optimization.
  const emptySpanCount = size - 4;
  const children = new Array(emptySpanCount);
  for (let i = 0; i < emptySpanCount; i++) {
    const changed = largeVersion !== null && i % 2 === 0;
    children[i] = React.createElement('span', {
      key: i,
      'data-value': changed ? largeVersion : undefined,
    });
  }
  children.push(
    React.createElement(
      'span',
      {key: 'target', 'data-target': ''},
      React.createElement('i'),
      text
    )
  );
  return React.createElement(
    React.Profiler,
    {id: 'external-dom-mutation', onRender},
    React.createElement(
      React.Fragment,
      null,
      React.createElement('main', null, children),
      React.createElement(CommitProbe)
    )
  );
}

function createRootContainer() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return container;
}

function render(root, size, text, largeVersion) {
  sampleProfile.current = null;
  commitProbeTime = null;
  const start = performance.now();
  const cpuStart = process.threadCpuUsage();
  ReactDOM.flushSync(() => {
    root.render(createTree(size, text, largeVersion));
  });
  const cpu = process.threadCpuUsage(cpuStart);
  const wallMs = performance.now() - start;
  const cpuMs = (cpu.user + cpu.system) / 1000;
  const profile = sampleProfile.current;
  return {
    wallMs,
    cpuMs,
    renderMs: profile === null ? null : profile.actualDuration,
    commitPhaseMs: profile === null ? null : profile.commitPhaseMs,
    commitEstimateMs:
      profile === null ? null : Math.max(0, wallMs - profile.actualDuration),
  };
}

function startBatch() {
  return {cpu: process.threadCpuUsage(), start: performance.now()};
}

function finishBatch(batch, operations) {
  const cpu = process.threadCpuUsage(batch.cpu);
  const elapsedMs = performance.now() - batch.start;
  const cpuMs = (cpu.user + cpu.system) / 1000;
  return {
    operations,
    elapsedMs,
    cpuMs,
    cpuMsPerOperation: cpuMs / operations,
    cpuPercent: elapsedMs === 0 ? 0 : (cpuMs / elapsedMs) * 100,
  };
}

function makeRoot() {
  const container = createRootContainer();
  const root = ReactDOMClient.createRoot(container);
  return {container, root};
}

function destroyRoot(container, root) {
  ReactDOM.flushSync(() => root.unmount());
  container.remove();
}

function translateTarget(container) {
  const target = container.querySelector('[data-target]');
  const oldText = target.lastChild;
  const outer = document.createElement('font');
  const inner = document.createElement('font');
  inner.textContent = 'translated text';
  outer.appendChild(inner);
  const start = performance.now();
  target.insertBefore(outer, oldText);
  target.removeChild(oldText);
  return performance.now() - start;
}

function summarize(values) {
  const finiteValues = values.filter(value => Number.isFinite(value));
  const sorted = finiteValues.slice().sort((a, b) => a - b);
  if (sorted.length === 0) {
    return {n: 0, p50: null, p95: null, p99: null, mean: null, stddev: null};
  }
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  const variance =
    sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / sorted.length;
  const percentile = p => {
    const position = (sorted.length - 1) * p;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    if (lower === upper) {
      return sorted[lower];
    }
    const fraction = position - lower;
    return sorted[lower] + (sorted[upper] - sorted[lower]) * fraction;
  };
  return {
    n: sorted.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
    mean,
    stddev: Math.sqrt(variance),
  };
}

function summarizeSamples(samples, additionalMetrics = []) {
  const metrics = [
    'wallMs',
    'cpuMs',
    'renderMs',
    'commitPhaseMs',
    'commitEstimateMs',
    ...additionalMetrics,
  ];
  const summary = {};
  for (const metric of metrics) {
    summary[metric] = summarize(samples.map(sample => sample[metric]));
  }
  return summary;
}

function countDOMNodes(container) {
  let textNodes = 0;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  while (walker.nextNode() !== null) {
    textNodes++;
  }
  return container.querySelectorAll('*').length + textNodes;
}

function runInitialRender(size, runCount) {
  const samples = [];
  const batch = startBatch();
  for (let i = 0; i < runCount; i++) {
    const {container, root} = makeRoot();
    samples.push(render(root, size, `initial-${i}`, null));
    if (i === 0 && countDOMNodes(container) !== size) {
      throw new Error(
        `Expected ${size} DOM nodes, found ${countDOMNodes(container)}.`
      );
    }
    destroyRoot(container, root);
  }
  return {samples, batch: finishBatch(batch, runCount)};
}

function runRerender(size, runCount) {
  const {container, root} = makeRoot();
  render(root, size, 'warmup', null);
  const samples = [];
  const batch = startBatch();
  for (let i = 0; i < runCount; i++) {
    samples.push(render(root, size, `rerender-${i}`, null));
  }
  const batchMetrics = finishBatch(batch, runCount);
  destroyRoot(container, root);
  return {samples, batch: batchMetrics};
}

function runLargeUpdate(size, runCount) {
  const {container, root} = makeRoot();
  render(root, size, 'warmup', '0');
  const samples = [];
  const batch = startBatch();
  for (let i = 0; i < runCount; i++) {
    const version = i % 2 === 0 ? '1' : '0';
    samples.push(render(root, size, `large-${i}`, version));
  }
  const batchMetrics = finishBatch(batch, runCount);
  destroyRoot(container, root);
  return {samples, batch: batchMetrics};
}

function runRecovery(size, runCount) {
  const {container, root} = makeRoot();
  render(root, size, 'warmup', null);
  const samples = [];
  const batch = startBatch();
  for (let i = 0; i < runCount; i++) {
    const endToEndStart = performance.now();
    const endToEndCpuStart = process.threadCpuUsage();
    const translationMutationMs = translateTarget(container);
    const text = `recovered-${i}`;
    const sample = render(root, size, text, null);
    const target = container.querySelector('[data-target]');
    const endToEndCpu = process.threadCpuUsage(endToEndCpuStart);
    sample.translationMutationMs = translationMutationMs;
    sample.endToEndWallMs = performance.now() - endToEndStart;
    sample.endToEndCpuMs = (endToEndCpu.user + endToEndCpu.system) / 1000;
    sample.correct =
      target.childNodes.length === 2 &&
      target.firstChild.nodeType === Node.ELEMENT_NODE &&
      target.lastChild.nodeType === Node.TEXT_NODE &&
      target.lastChild.nodeValue === text;
    samples.push(sample);
    if (requireRecovery && !sample.correct) {
      throw new Error(`DOM recovery failed at sample ${i} for ${size} nodes.`);
    }
  }
  const batchMetrics = finishBatch(batch, runCount);
  destroyRoot(container, root);
  return {samples, batch: batchMetrics};
}

function measureRetainedHeap(size) {
  if (typeof global.gc !== 'function') {
    return null;
  }
  global.gc();
  const baselineBytes = process.memoryUsage().heapUsed;
  const {container, root} = makeRoot();
  render(root, size, 'heap-sample', null);
  global.gc();
  const mountedBytes = process.memoryUsage().heapUsed;
  destroyRoot(container, root);
  global.gc();
  return {
    baselineBytes,
    mountedBytes,
    retainedBytes: Math.max(0, mountedBytes - baselineBytes),
    afterUnmountBytes: process.memoryUsage().heapUsed,
  };
}

function measureForcedGC(size, runCount) {
  if (typeof global.gc !== 'function') {
    return null;
  }
  const samples = [];
  for (let i = 0; i < runCount; i++) {
    let {container, root} = makeRoot();
    render(root, size, `gc-${i}`, null);
    destroyRoot(container, root);
    container = null;
    root = null;
    const start = performance.now();
    global.gc();
    samples.push(performance.now() - start);
  }
  return summarize(samples);
}

function bundleSize(relativePath) {
  const filePath = path.join(buildRoot, relativePath);
  const contents = fs.readFileSync(filePath);
  return {
    file: relativePath.replace(/\\/g, '/'),
    bytes: contents.length,
    gzipBytes: zlib.gzipSync(contents).length,
  };
}

const results = {
  metadata: {
    renderer,
    sourceRevision: args.get('source-revision') || null,
    node: process.version,
    platform: `${process.platform} ${os.release()} (${os.arch()})`,
    cpuModel: os.cpus()[0].model,
    logicalCPUs: os.cpus().length,
    jsdom: require('jsdom/package.json').version,
    rounds,
    gcRounds,
    requireRecovery,
    sizes,
    profilerCallbacks: false,
    profilerBuild: renderer === 'profiling',
    note: 'JSDOM and Node measurements. The translatedTextUpdate workload times the insert-before/remove TextNode mutation separately, then measures React render and end-to-end wall/CPU time. Its correctness check requires one Text node with the new React string and no remaining Translate wrapper. cpuMs samples process.threadCpuUsage around each flushSync and is quantized for sub-millisecond operations; batch CPU also includes setup and cleanup where applicable. commitPhaseMs is Profiler commitTime to a layout-effect probe after the host subtree; commitEstimateMs is flushSync wall time minus Profiler actualDuration and is not a direct commit timer. GC samples use explicit global.gc().',
  },
  bundle: {
    reactDOMClientProduction: bundleSize(
      path.join('react-dom', 'cjs', 'react-dom-client.production.js')
    ),
    reactDOMProduction: bundleSize(
      path.join('react-dom', 'cjs', 'react-dom.production.js')
    ),
  },
  cases: {},
};

for (const size of sizes) {
  const runCount = rounds;
  const measurements = {
    initialRender: runInitialRender(size, runCount),
    rerender: runRerender(size, runCount),
    largeUpdate: runLargeUpdate(size, runCount),
    translatedTextUpdate: runRecovery(size, runCount),
  };
  const samples = {};
  const summary = {};
  const cpu = {};
  for (const [name, measurement] of Object.entries(measurements)) {
    const values = measurement.samples;
    samples[name] = values;
    summary[name] = summarizeSamples(
      values,
      name === 'translatedTextUpdate'
        ? ['translationMutationMs', 'endToEndWallMs', 'endToEndCpuMs']
        : []
    );
    cpu[name] = measurement.batch;
  }
  const retainedHeap = measureRetainedHeap(size);
  const gc = measureForcedGC(
    size,
    Math.min(gcRounds, size >= 100000 ? 3 : gcRounds)
  );
  results.cases[size] = {
    runCount,
    samples,
    summary,
    cpu,
    translatedTextUpdateSuccesses: samples.translatedTextUpdate.filter(
      sample => sample.correct
    ).length,
    retainedHeap,
    forcedGC: gc,
  };
  results.metadata.profilerCallbacks =
    results.metadata.profilerCallbacks ||
    samples.rerender.some(sample => sample.renderMs !== null);
}

const json = JSON.stringify(results, null, 2) + '\n';
if (outputPath) {
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), {recursive: true});
  fs.writeFileSync(path.resolve(outputPath), json);
}
process.stdout.write(json);
