'use strict';

const fs = require('fs');
const path = require('path');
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
const rounds = Number(args.get('rounds') || 21);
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

const React = require(path.join(buildRoot, 'react'));
const ReactDOM = require(path.join(buildRoot, 'react-dom', 'profiling.js'));

function createTree(size, targetText = 'Original text', targetVersion) {
  const children = new Array(size - 3);
  for (let i = 0; i < children.length; i++) {
    children[i] = React.createElement('span', {key: i});
  }
  children.push(
    React.createElement(
      'span',
      {
        key: 'target',
        'data-target': '',
        'data-version': targetVersion,
      },
      targetText
    )
  );
  return React.createElement('main', null, children);
}

function summarize(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  const variance =
    sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / sorted.length;
  const percentile = p => {
    const position = (sorted.length - 1) * p;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    return lower === upper
      ? sorted[lower]
      : sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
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

function createRoot(size) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = ReactDOM.createRoot(container);
  ReactDOM.flushSync(() => root.render(createTree(size)));
  return {container, root};
}

function hasTranslatedStandIn(target) {
  return (
    target.childNodes.length === 1 &&
    target.firstChild.nodeType === Node.ELEMENT_NODE &&
    target.firstChild.localName === 'font' &&
    target.firstChild.childElementCount === 1 &&
    target.firstChild.firstElementChild.localName === 'font' &&
    target.firstChild.firstElementChild.textContent === 'translated text'
  );
}

function measureReactTextUpdate(
  container,
  root,
  size,
  text,
  version,
  expectTranslated
) {
  const cpuStart = process.threadCpuUsage();
  const start = performance.now();
  ReactDOM.flushSync(() => root.render(createTree(size, text, version)));
  const wallMs = performance.now() - start;
  const cpu = process.threadCpuUsage(cpuStart);
  const target = container.querySelector('[data-target]');
  const correct = expectTranslated
    ? hasTranslatedStandIn(target)
    : target.childNodes.length === 0 && target.textContent === '';
  return {
    wallMs,
    cpuMs: (cpu.user + cpu.system) / 1000,
    correct,
  };
}

async function measureTranslateStandInObservation(container) {
  const target = container.querySelector('[data-target]');
  const textNode = target.lastChild;
  const outer = document.createElement('font');
  const inner = document.createElement('font');
  inner.textContent = 'translated text';
  outer.appendChild(inner);

  let mutationMs = 0;
  const observerLatencyMs = await new Promise((resolve, reject) => {
    const observationStart = performance.now();
    let timeout;
    const observer = new MutationObserver(() => {
      if (
        target.childNodes.length === 1 &&
        target.firstChild.nodeType === Node.ELEMENT_NODE &&
        target.firstChild.localName === 'font' &&
        target.firstChild.childElementCount === 1 &&
        target.firstChild.firstElementChild.localName === 'font' &&
        target.firstChild.firstElementChild.textContent === 'translated text'
      ) {
        observer.disconnect();
        clearTimeout(timeout);
        resolve(performance.now() - observationStart);
      }
    });
    observer.observe(target, {childList: true, subtree: true});

    const mutationStart = performance.now();
    target.insertBefore(outer, textNode);
    target.removeChild(textNode);
    mutationMs = performance.now() - mutationStart;
    timeout = setTimeout(() => {
      observer.disconnect();
      reject(new Error('Timed out waiting for observer-based DOM recovery.'));
    }, 1000);
  });

  return {
    mutationMs,
    observerLatencyMs,
    correct:
      target.textContent === 'translated text' &&
      target.childNodes.length === 1 &&
      target.firstChild.nodeType === Node.ELEMENT_NODE &&
      target.firstChild.localName === 'font' &&
      target.firstChild.childElementCount === 1 &&
      target.firstChild.firstElementChild.localName === 'font',
  };
}

async function measureCharacterDataRecovery(container, expectedText) {
  const target = container.querySelector('[data-target]');
  const textNode = target.firstChild;

  const recoveryMs = await new Promise((resolve, reject) => {
    const recoveryStart = performance.now();
    let timeout;
    const observer = new MutationObserver(() => {
      if (textNode.nodeValue === expectedText) {
        observer.disconnect();
        clearTimeout(timeout);
        resolve(performance.now() - recoveryStart);
      }
    });
    observer.observe(target, {characterData: true, subtree: true});

    textNode.nodeValue = 'Externally changed text';
    timeout = setTimeout(() => {
      observer.disconnect();
      reject(new Error('Timed out waiting for character-data recovery.'));
    }, 1000);
  });

  return {
    recoveryMs,
    correct:
      target.textContent === expectedText && target.firstChild === textNode,
  };
}

async function measureOrderRecovery(container) {
  const parent = container.querySelector('main');
  const expectedChildren = Array.from(parent.childNodes);
  const firstChild = expectedChildren[0];
  const lastChild = expectedChildren[expectedChildren.length - 1];
  let mutationMs = 0;

  const recoveryMs = await new Promise((resolve, reject) => {
    const recoveryStart = performance.now();
    let timeout;
    const observer = new MutationObserver(() => {
      if (parent.firstChild === firstChild && parent.lastChild === lastChild) {
        observer.disconnect();
        clearTimeout(timeout);
        resolve(performance.now() - recoveryStart);
      }
    });
    observer.observe(parent, {childList: true});

    const mutationStart = performance.now();
    parent.insertBefore(lastChild, firstChild);
    mutationMs = performance.now() - mutationStart;
    timeout = setTimeout(() => {
      observer.disconnect();
      reject(new Error('Timed out waiting for host-parent order recovery.'));
    }, 10000);
  });

  const actualChildren = Array.from(parent.childNodes);
  let correct = actualChildren.length === expectedChildren.length;
  for (let i = 0; correct && i < expectedChildren.length; i++) {
    correct = actualChildren[i] === expectedChildren[i];
  }
  return {mutationMs, recoveryMs, correct};
}

async function main() {
  const results = {
    metadata: {
      node: process.version,
      sourceRevision: args.get('source-revision') || null,
      platform: `${process.platform} ${os.release()} (${os.arch()})`,
      cpuModel: os.cpus()[0].model,
      jsdom: require('jsdom/package.json').version,
      rounds,
      sizes,
      note: 'The Translate case measures external mutation plus second-observer callback latency while React adopts and preserves the complete nested font wrapper. It does not measure a DOM repair, because preserving the translated output requires no DOM write. Each sample then measures a host-prop commit with unchanged React text, followed by a React text removal; a changed-text commit resets the direct text between samples outside these timers. Character-data and sibling-order cases measure actual observer-driven DOM recovery. These are Node/JSDOM measurements, not browser paint timings.',
    },
    cases: {},
  };

  for (const size of sizes) {
    const runCount = rounds;
    const {container, root} = createRoot(size);
    const translateSamples = [];
    const unchangedTextUpdateSamples = [];
    const translatedTextRemovalSamples = [];
    for (let i = 0; i < runCount; i++) {
      translateSamples.push(
        await measureTranslateStandInObservation(container)
      );
      const sourceText = i === 0 ? 'Original text' : `Recovery source ${i}`;
      unchangedTextUpdateSamples.push(
        measureReactTextUpdate(container, root, size, sourceText, i + 1, true)
      );
      translatedTextRemovalSamples.push(
        measureReactTextUpdate(container, root, size, '', i + 1, false)
      );
      ReactDOM.flushSync(() =>
        root.render(createTree(size, `Recovery source ${i + 1}`))
      );
    }
    results.cases[size] = {
      runCount,
      translateStandInObservation: {
        successes: translateSamples.filter(sample => sample.correct).length,
        mutationMs: summarize(
          translateSamples.map(sample => sample.mutationMs)
        ),
        observerLatencyMs: summarize(
          translateSamples.map(sample => sample.observerLatencyMs)
        ),
        samples: translateSamples,
      },
      unchangedTextUpdate: {
        successes: unchangedTextUpdateSamples.filter(sample => sample.correct)
          .length,
        wallMs: summarize(
          unchangedTextUpdateSamples.map(sample => sample.wallMs)
        ),
        cpuMs: summarize(
          unchangedTextUpdateSamples.map(sample => sample.cpuMs)
        ),
        samples: unchangedTextUpdateSamples,
      },
      translatedTextRemoval: {
        successes: translatedTextRemovalSamples.filter(sample => sample.correct)
          .length,
        wallMs: summarize(
          translatedTextRemovalSamples.map(sample => sample.wallMs)
        ),
        cpuMs: summarize(
          translatedTextRemovalSamples.map(sample => sample.cpuMs)
        ),
        samples: translatedTextRemovalSamples,
      },
    };

    const characterDataSamples = [];
    for (let i = 0; i < runCount; i++) {
      characterDataSamples.push(
        await measureCharacterDataRecovery(
          container,
          `Recovery source ${runCount}`
        )
      );
    }
    results.cases[size].characterDataRecovery = {
      recoverySuccesses: characterDataSamples.filter(sample => sample.correct)
        .length,
      recoveryMs: summarize(
        characterDataSamples.map(sample => sample.recoveryMs)
      ),
      samples: characterDataSamples,
    };

    const orderSamples = [];
    for (let i = 0; i < runCount; i++) {
      orderSamples.push(await measureOrderRecovery(container));
    }
    results.cases[size].externalOrderRecovery = {
      recoverySuccesses: orderSamples.filter(sample => sample.correct).length,
      mutationMs: summarize(orderSamples.map(sample => sample.mutationMs)),
      recoveryMs: summarize(orderSamples.map(sample => sample.recoveryMs)),
      samples: orderSamples,
    };

    ReactDOM.flushSync(() => root.unmount());
    container.remove();
  }

  const json = JSON.stringify(results, null, 2) + '\n';
  if (outputPath) {
    fs.mkdirSync(path.dirname(path.resolve(outputPath)), {recursive: true});
    fs.writeFileSync(path.resolve(outputPath), json);
  }
  process.stdout.write(json);
}

main().catch(error => {
  process.stderr.write(String(error.stack || error) + '\n');
  process.exitCode = 1;
});
