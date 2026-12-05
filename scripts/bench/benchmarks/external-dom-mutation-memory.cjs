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
const sizes = (args.get('sizes') || '100,1000,10000,100000')
  .split(',')
  .map(Number);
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
  const results = {
    metadata: {
      node: process.version,
      sourceRevision: args.get('source-revision') || null,
      platform: `${process.platform} ${os.release()} (${os.arch()})`,
      cpuModel: os.cpus()[0].model,
      jsdom: require('jsdom/package.json').version,
      rounds,
      sizes,
      note: 'Every sample runs in a fresh Node process to avoid retained heap from earlier rounds. Each worker forces GC before and after mounting. The text-heavy tree has the requested DOM-node count and about half its spans own direct text children.',
    },
    cases: {},
  };

  for (const size of sizes) {
    results.cases[size] = {};
    for (const [name, textHeavy] of [
      ['sparseTextTree', false],
      ['textHeavyTree', true],
    ]) {
      const samples = [];
      for (let i = 0; i < rounds; i++) {
        const worker = spawnSync(
          process.execPath,
          [
            '--expose-gc',
            __filename,
            `--build-root=${buildRoot}`,
            `--size=${size}`,
            `--text-heavy=${textHeavy}`,
            '--worker=true',
          ],
          {encoding: 'utf8', maxBuffer: 1024 * 1024}
        );
        if (worker.error || worker.status !== 0) {
          throw new Error(
            `Memory worker failed for ${size} nodes (${name}): ${
              worker.error || worker.stderr
            }`
          );
        }
        samples.push(JSON.parse(worker.stdout));
      }
      results.cases[size][name] = {
        rounds,
        samples,
        retainedBytes: summarize(samples.map(sample => sample.retainedBytes)),
        forcedGCms: summarize(samples.map(sample => sample.forcedGCms)),
      };
    }
  }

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
  global.NodeFilter = dom.window.NodeFilter;
  global.HTMLElement = dom.window.HTMLElement;
  global.MutationObserver = dom.window.MutationObserver;

  const React = require(path.join(buildRoot, 'react'));
  const ReactDOM = require(path.join(buildRoot, 'react-dom', 'profiling.js'));
  const size = Number(args.get('size'));
  const textHeavy = args.get('text-heavy') === 'true';

  function createTree() {
    const textParentCount = textHeavy ? Math.floor((size - 1) / 2) : 1;
    const emptySpanCount = size - 1 - textParentCount * 2;
    const children = new Array(textParentCount + emptySpanCount);
    for (let i = 0; i < textParentCount; i++) {
      children[i] = React.createElement(
        'span',
        {key: `text-${i}`},
        textHeavy ? 'Text' : 'Original text'
      );
    }
    for (let i = 0; i < emptySpanCount; i++) {
      children[textParentCount + i] = React.createElement('span', {
        key: `empty-${i}`,
      });
    }
    return React.createElement('main', null, children);
  }

  function countDOMNodes(container) {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let textNodes = 0;
    while (walker.nextNode() !== null) {
      textNodes++;
    }
    return container.querySelectorAll('*').length + textNodes;
  }

  global.gc();
  const beforeBytes = process.memoryUsage().heapUsed;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = ReactDOM.createRoot(container);
  ReactDOM.flushSync(() => root.render(createTree()));
  if (countDOMNodes(container) !== size) {
    throw new Error(`Expected ${size} DOM nodes in the heap benchmark.`);
  }
  global.gc();
  const mountedBytes = process.memoryUsage().heapUsed;
  ReactDOM.flushSync(() => root.unmount());
  container.remove();
  const gcStart = performance.now();
  global.gc();
  const forcedGCms = performance.now() - gcStart;
  writeResults({
    beforeBytes,
    mountedBytes,
    retainedBytes: mountedBytes - beforeBytes,
    afterUnmountBytes: process.memoryUsage().heapUsed,
    forcedGCms,
  });
  dom.window.close();
}
