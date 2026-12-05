'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const {spawnSync} = require('child_process');
const {performance} = require('perf_hooks');

const args = new Map();
for (let i = 2; i < process.argv.length; i++) {
  const [key, value] = process.argv[i].replace(/^--/, '').split('=');
  args.set(key, value === undefined ? 'true' : value);
}

const buildRoot = path.resolve(
  args.get('build-root') || path.join(__dirname, '../../../build/node_modules')
);
const rounds = Number(args.get('rounds') || 21);
const rootCount = Number(args.get('root-count') || 1000);
const outputPath = args.get('output');
const isWorker = args.get('worker') === 'true';

function summarize(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  const variance =
    sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / sorted.length;
  const percentile = p => {
    const position = (sorted.length - 1) * p;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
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

function writeResults(results) {
  const json = JSON.stringify(results, null, 2) + '\n';
  if (outputPath) {
    fs.mkdirSync(path.dirname(path.resolve(outputPath)), {recursive: true});
    fs.writeFileSync(path.resolve(outputPath), json);
  }
  process.stdout.write(json);
}

if (!isWorker) {
  const samples = [];
  for (let i = 0; i < rounds; i++) {
    const worker = spawnSync(
      process.execPath,
      [
        '--expose-gc',
        __filename,
        `--build-root=${buildRoot}`,
        `--root-count=${rootCount}`,
        '--worker=true',
      ],
      {encoding: 'utf8', maxBuffer: 1024 * 1024}
    );
    if (worker.error || worker.status !== 0) {
      throw new Error(
        `Root memory worker failed: ${worker.error || worker.stderr}`
      );
    }
    samples.push(JSON.parse(worker.stdout));
  }

  const results = {
    metadata: {
      node: process.version,
      sourceRevision: args.get('source-revision') || null,
      platform: `${process.platform} ${os.release()} (${os.arch()})`,
      cpuModel: os.cpus()[0].model,
      jsdom: require('jsdom/package.json').version,
      rootCount,
      rounds,
      note: 'Every sample runs in a fresh Node process to avoid retained heap from earlier rounds. Each worker measures many active independent roots after forced GC; the delta includes each React root and its small host tree.',
    },
    activeRoots: {
      rootCount,
      rounds,
      samples,
      retainedBytes: summarize(samples.map(sample => sample.retainedBytes)),
      bytesPerRoot: summarize(samples.map(sample => sample.bytesPerRoot)),
      mountMs: summarize(samples.map(sample => sample.mountMs)),
      unmountMs: summarize(samples.map(sample => sample.unmountMs)),
      forcedGCms: summarize(samples.map(sample => sample.forcedGCms)),
    },
  };
  writeResults(results);
} else {
  if (typeof global.gc !== 'function') {
    throw new Error('Run this benchmark with --expose-gc.');
  }

  process.env.NODE_ENV = 'production';
  const {JSDOM} = require('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'http://localhost/',
  });
  global.window = dom.window;
  global.document = dom.window.document;
  global.Node = dom.window.Node;
  global.MutationObserver = dom.window.MutationObserver;

  const React = require(path.join(buildRoot, 'react'));
  const ReactDOM = require(path.join(buildRoot, 'react-dom', 'profiling.js'));
  global.gc();
  const beforeBytes = process.memoryUsage().heapUsed;
  const roots = new Array(rootCount);
  const start = performance.now();
  for (let i = 0; i < rootCount; i++) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = ReactDOM.createRoot(container);
    ReactDOM.flushSync(() => root.render(React.createElement('span', null)));
    roots[i] = {container, root};
  }
  const mountMs = performance.now() - start;
  global.gc();
  const mountedBytes = process.memoryUsage().heapUsed;
  const retainedBytes = mountedBytes - beforeBytes;

  const unmountStart = performance.now();
  for (let i = 0; i < roots.length; i++) {
    const {container, root} = roots[i];
    ReactDOM.flushSync(() => root.unmount());
    container.remove();
  }
  const unmountMs = performance.now() - unmountStart;
  const gcStart = performance.now();
  global.gc();
  const forcedGCms = performance.now() - gcStart;
  writeResults({
    beforeBytes,
    mountedBytes,
    retainedBytes,
    bytesPerRoot: retainedBytes / rootCount,
    mountMs,
    unmountMs,
    forcedGCms,
  });
  dom.window.close();
}
