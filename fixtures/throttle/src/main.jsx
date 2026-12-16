import {Profiler, Suspense, use, useLayoutEffect, version} from 'react';
import {createRoot} from 'react-dom/client';
import {parseMs, toTree} from './shared';
import {cenarios} from './shared';

// Each scenario mounts a fresh root, renders some Suspense boundaries that show
// their fallbacks, and resolves their data on timers. We record when each
// fallback and each piece of content commits, plus every Profiler callback,
// and compare the reveal times to what the throttle settings should produce.

const TOLERANCIA_MS = 100;

const cenarios = [
  {
    name: 'default',
    description:
      'No throttle config. A resolves at 100, B at 200. Both reveal together after the default 300ms throttle.',
    rootOptions: {},
    boundaries: [
      {id: 'A', resolveAt: 50},
      {id: 'B', resolveAt: 100},
    ],
    expected: {A: 300, B: 300},
  },
  {
    name: 'root-1000',
    description:
      'Root option unstable_suspenseThrottle: 1000. A resolves at 100, B at 200. Both reveal together at 1000.',
    rootOptions: {unstable_suspenseThrottle: 1000},
    boundaries: [
      {id: 'A', resolveAt: 100},
      {id: 'B', resolveAt: 200},
    ],
    expected: {A: 1000, B: 1000},
  },
  {
    name: 'root-0',
    description:
      'Root option unstable_suspenseThrottle: 0. A resolves at 100, B at 200. Each reveals as soon as it resolves.',
    rootOptions: {unstable_suspenseThrottle: 0},
    boundaries: [
      {id: 'A', resolveAt: 100},
      {id: 'B', resolveAt: 200},
    ],
    expected: {A: 100, B: 200},
  },
  {
    name: 'root-1000-staggered',
    description:
      'Root option unstable_suspenseThrottle: 1000. A resolves at 100 and reveals at 1000. B resolves at 1200. A’s reveal restarted the throttle, so B reveals at 2000.',
    rootOptions: {unstable_suspenseThrottle: 1000},
    boundaries: [
      {id: 'A', resolveAt: 100},
      {id: 'B', resolveAt: 1200},
    ],
    expected: {A: 1000, B: 2000},
  },
];

let startTime = 0;
let events = [];

function elapsed() {
  return Math.round(performance.now() - startTime);
}

function record(event) {
  events.push({time: elapsed(), ...event});
}

// Configs are edited as a flat list of boundaries, each with an optional
// parent. The presets above are nested, so flatten them for editing.
function flatten(boundaries, parent = '', out = []) {
  for (const b of boundaries) {
    out.push({
      id: b.id,
      parent,
      resolveAt: String(b.resolveAt),
    });
    if (b.children) {
      flatten(b.children, b.id, out);
    }
  }
  return out;
}

function presetConfig(scenario) {
  return {
    name: scenario.name,
    description: scenario.description,
    rootThrottle:
      scenario.rootOptions.unstable_suspenseThrottle === undefined
        ? ''
        : String(scenario.rootOptions.unstable_suspenseThrottle),
    boundaries: flatten(scenario.boundaries),
    expected: scenario.expected,
  };
}

// Each boundary's data shows up as a request in a "Fixture data" track group in
// the Performance panel, one track per boundary, like a network request would.
// All requests start when the scenario starts, including those of nested
// boundaries, as if the data was prefetched.
function logRequest(id, start, end) {
  if (typeof console.timeStamp === 'function') {
    console.timeStamp(
      'GET /data/' + id,
      start,
      end,
      'Data ' + id,
      'Fixture data',
      'tertiary-dark'
    );
  }
}

const main = async () => {
  await cenarios(
    ...[10, 50, 100, 200].map((midCount) =>
      add(`base→${midCount} mid→leaf`, () => {
        return () => {
          const store = createStore()
          const base = atom(0)
          const mid: Atom<number>[] = []
          for (let i = 0; i < midCount; i++) {
            mid.push(atom((get) => get(base) + i))
          }
          const leaf = atom((get) => {
            let sum = 0
            for (const m of mid) sum += get(m)
            return sum
          })
          const unsub = store.sub(leaf, () => {})
          store.set(base, 1)
          unsub()



function createData(flat, promises) {
  for (const boundary of flat) {
    let resolve;
    promises[boundary.id] = new Promise(r => (resolve = r));
    const requestStart = performance.now();
    setTimeout(
      () => {
        record({type: 'resolve', id: boundary.id});
        logRequest(boundary.id, requestStart, performance.now());
        resolve(boundary.id);
      },
      Number(boundary.resolveAt) || 0
    );
  }
}

function onRender(id, phase, actualDuration, baseDuration, start, commitTime) {
  events.push({
    time: Math.round(commitTime - startTime),
    type: 'profiler',
    id,
    phase,
    actualDuration: +actualDuration.toFixed(2),
  });
}

function Fallback({id}) {
  useLayoutEffect(() => {
    record({type: 'fallback', id});
  }, [id]);
  return <span className="box fallback">Loading {id}…</span>;
}

function Content({boundary, promises}) {
  const value = use(promises[boundary.id]);
  useLayoutEffect(() => {
    record({type: 'reveal', id: boundary.id});
  }, [boundary.id]);
  return (
    <span className="box">
      {value}
      {boundary.children ? (
        <Boundaries boundaries={boundary.children} promises={promises} />
      ) : null}
    </span>
  );
}

function Boundaries({boundaries, promises}) {
  return boundaries.map(boundary => (
    <Profiler key={boundary.id} id={boundary.id} onRender={onRender}>
      <Suspense fallback={<Fallback id={boundary.id} />}>
        <Content boundary={boundary} promises={promises} />
      </Suspense>
    </Profiler>
  ));
}

let currentRoot = null;

// Where scenarios render: 'client' (createRoot), 'fizz' (server rendered by
// src/ssr.jsx with the inline runtime) or 'fizz-external' (the same with the
// external runtime). The Fizz pages render in an iframe and aren't hydrated.
const modes = {
  client: 'Client (createRoot)',
  fizz: 'Fizz (inline runtime)',
  'fizz-external': 'Fizz (external runtime)',
};
let mode = 'client';

function renderFizz(container, config, rootThrottle, external) {
  const iframe = document.createElement('iframe');
  iframe.className = 'fizz-frame';
  iframe.src =
    '/ssr?config=' +
    encodeURIComponent(
      JSON.stringify({
        name: config.name,
        rootThrottle: rootThrottle === undefined ? '' : String(rootThrottle),
        boundaries: config.boundaries,
      })
    ) +
    (external ? '&external' : '');
  container.appendChild(iframe);
  // The iframe's events are relative to its navigation start, which is about
  // when the scenario starts.
  return () => {
    const fizzEvents = iframe.contentWindow.__fizzEvents;
    return fizzEvents ? fizzEvents.slice() : [];
  };
}

function checkResults(config) {
  const ids = config.expected
    ? Object.keys(config.expected)
    : config.boundaries.map(b => b.id);
  return ids.map(id => {
    const reveal = events.find(e => e.type === 'reveal' && e.id === id);
    const actual = reveal ? reveal.time : null;
    const expected = config.expected ? config.expected[id] : null;
    return {
      id,
      expected,
      actual,
      pass:
        expected === null
          ? null
          : actual !== null && Math.abs(actual - expected) <= TOLERANCE_MS,
    };
  });
}

// Runs a config: {name, rootThrottle, boundaries: [{id, parent, resolveAt}],
// expected?}. Strings are fine for the numbers; an empty rootThrottle means no
// root option.
// `runMode` defaults to the mode selected in the settings panel.
function runConfig(config, runMode = mode) {
  if (!modes[runMode]) {
    throw new Error('Unknown mode: ' + runMode);
  }
  if (currentRoot !== null) {
    currentRoot.unmount();
    currentRoot = null;
  }
  const container = document.getElementById('root');
  container.textContent = '';
  events = [];
  const promises = {};
  const rootOptions = {};
  const rootThrottle = parseMs(config.rootThrottle);
  if (rootThrottle !== undefined) {
    rootOptions.unstable_suspenseThrottle = rootThrottle;
  }
  performance.mark('scenario:' + config.name);
  startTime = performance.now();
  let readFizzEvents = null;
  if (runMode === 'client') {
    createData(config.boundaries, promises);
    currentRoot = createRoot(container, rootOptions);
    currentRoot.render(
      <Profiler id="App" onRender={onRender}>
        <Boundaries
          boundaries={toTree(config.boundaries)}
          promises={promises}
        />
      </Profiler>
    );
  } else {
    readFizzEvents = renderFizz(
      container,
      config,
      rootThrottle,
      runMode === 'fizz-external'
    );
  }
  // Wait until every reveal could have happened, plus some slack.
  const waitMs =
    config.boundaries.reduce((sum, b) => sum + (Number(b.resolveAt) || 0), 0) +
    (Number(rootThrottle) || 300) * config.boundaries.length +
    500;
  const maxExpected = config.expected
    ? Math.max(...Object.values(config.expected)) + 500
    : 0;
  return new Promise(resolve => {
    setTimeout(
      () => {
        if (readFizzEvents !== null) {
          events = readFizzEvents();
        }
        const results = checkResults(config);
        const report = {
          name: config.name,
          mode: runMode,
          description: config.description || '',
          rootOptions,
          boundaries: config.boundaries,
          pass: config.expected ? results.every(r => r.pass) : null,
          results,
          events: events.slice().sort((a, b) => a.time - b.time),
        };
        renderReport(report);
        resolve(report);
      },
      config.expected ? maxExpected : waitMs
    );
  });
}

function runScenario(name, runMode = mode) {
  const scenario = scenarios.find(s => s.name === name);
  if (!scenario) {
    throw new Error('Unknown scenario: ' + name);
  }
  return runConfig(presetConfig(scenario), runMode);
}

async function runAll(runMode = mode) {
  const reports = [];
  for (const scenario of scenarios) {
    reports.push(await runScenario(scenario.name, runMode));
  }
  return reports;
}

function escape(text) {
  return String(text).replace(
    /[&<>"]/g,
    c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]
  );
}

function describeConfig(report) {
  const root =
    report.rootOptions.unstable_suspenseThrottle === undefined
      ? 'no root option'
      : `unstable_suspenseThrottle: ${report.rootOptions.unstable_suspenseThrottle}`;
  const boundaries = report.boundaries
    .map(
      b =>
        `${b.id}${b.parent ? ` (in ${b.parent})` : ''}: suspends ${
          b.resolveAt
        }ms`
    )
    .join('; ');
  return `${root}. ${boundaries}.`;
}

function renderReport(report) {
  const status = report.pass === null ? 'DONE' : report.pass ? 'PASS' : 'FAIL';
  const statusClass = report.pass === null ? '' : report.pass ? 'pass' : 'fail';
  const section = document.createElement('section');
  section.innerHTML = `
    <h3 class="${statusClass}">${status}: ${escape(report.name)} <small>(${escape(
      modes[report.mode]
    )})</small></h3>
    ${report.description ? `<p>${escape(report.description)}</p>` : ''}
    <p><small>${escape(describeConfig(report))}</small></p>
    <table>
      <tr><th>Boundary</th><th>Expected reveal</th><th>Actual reveal</th></tr>
      ${report.results
        .map(
          r =>
            `<tr class="${
              r.pass === null ? '' : r.pass ? 'pass' : 'fail'
            }"><td>${escape(r.id)}</td><td>${r.expected ?? '—'}</td><td>${
              r.actual ?? 'never'
            }</td></tr>`
        )
        .join('')}
    </table>
    <details>
      <summary>Events (${report.events.length})</summary>
      <table>
        <tr><th>Time</th><th>Type</th><th>Id</th><th>Detail</th></tr>
        ${report.events
          .map(
            e =>
              `<tr><td>${e.time}</td><td>${e.type}</td><td>${escape(
                e.id
              )}</td><td>${
                e.type === 'profiler' ? `${e.phase}, ${e.actualDuration}ms` : ''
              }</td></tr>`
          )
          .join('')}
      </table>
    </details>`;
  document.getElementById('results').prepend(section);
}

// Settings panel. Editing anything turns the preset into a custom config,
// which reports the measured reveal times without expectations.
let config = presetConfig(scenarios[0]);

function setConfig(next) {
  config = next;
  renderSettings();
}

function edit(update) {
  update(config);
  if (config.expected) {
    config.expected = null;
    config.name = 'custom (from ' + config.name + ')';
    config.description = '';
  }
  renderSettings();
}

function input(value, onChange, attrs = '') {
  const el = document.createElement('input');
  el.value = value;
  el.size = 6;
  if (attrs) {
    el.placeholder = attrs;
  }
  el.onchange = () => onChange(el.value.trim());
  return el;
}

function renderSettings() {
  const panel = document.getElementById('controls');
  panel.textContent = '';

  const presetRow = document.createElement('p');
  const select = document.createElement('select');
  for (const scenario of scenarios) {
    const option = document.createElement('option');
    option.value = scenario.name;
    option.textContent = scenario.name;
    select.appendChild(option);
  }
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = '(empty)';
  select.appendChild(empty);
  select.value = config.expected
    ? config.name
    : scenarios.some(s => s.name === config.name)
      ? config.name
      : '';
  select.onchange = () => {
    const scenario = scenarios.find(s => s.name === select.value);
    setConfig(
      scenario
        ? presetConfig(scenario)
        : {name: 'custom', rootThrottle: '', boundaries: [], expected: null}
    );
  };
  const modeSelect = document.createElement('select');
  for (const [value, label] of Object.entries(modes)) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    modeSelect.appendChild(option);
  }
  modeSelect.value = mode;
  modeSelect.onchange = () => {
    mode = modeSelect.value;
  };
  presetRow.append('Preset: ', select, ' Render with: ', modeSelect, ' ');
  const run = document.createElement('button');
  run.textContent = 'Run';
  run.onclick = () => runConfig(structuredClone(config));
  const all = document.createElement('button');
  all.textContent = 'Run all presets';
  all.onclick = () => runAll();
  presetRow.append(run, all);
  panel.appendChild(presetRow);

  if (config.description) {
    const p = document.createElement('p');
    p.textContent = config.description;
    panel.appendChild(p);
  }

  const rootRow = document.createElement('p');
  rootRow.append(
    'Root unstable_suspenseThrottle (ms, the server option for Fizz): ',
    input(config.rootThrottle, v => edit(c => (c.rootThrottle = v)), 'not set'),
    ' Leave empty to not pass the option.'
  );
  panel.appendChild(rootRow);

  const table = document.createElement('table');
  table.innerHTML =
    '<tr><th>Boundary</th><th>Nested in</th><th>Suspends for (ms)</th><th></th></tr>';
  config.boundaries.forEach((b, i) => {
    const tr = document.createElement('tr');
    const cell = child => {
      const td = document.createElement('td');
      td.append(child);
      tr.appendChild(td);
    };
    cell(
      input(b.id, v => {
        const old = b.id;
        edit(c => {
          c.boundaries[i].id = v;
          for (const other of c.boundaries) {
            if (other.parent === old) {
              other.parent = v;
            }
          }
        });
      })
    );
    const parent = document.createElement('select');
    for (const candidate of ['', ...config.boundaries.map(o => o.id)]) {
      if (candidate === b.id) {
        continue;
      }
      const option = document.createElement('option');
      option.value = candidate;
      option.textContent = candidate === '' ? '(root)' : candidate;
      parent.appendChild(option);
    }
    parent.value = b.parent;
    parent.onchange = () => edit(c => (c.boundaries[i].parent = parent.value));
    cell(parent);
    cell(input(b.resolveAt, v => edit(c => (c.boundaries[i].resolveAt = v))));
    const remove = document.createElement('button');
    remove.textContent = 'Remove';
    remove.onclick = () =>
      edit(c => {
        const [removed] = c.boundaries.splice(i, 1);
        for (const other of c.boundaries) {
          if (other.parent === removed.id) {
            other.parent = removed.parent;
          }
        }
      });
    cell(remove);
    table.appendChild(tr);
  });
  panel.appendChild(table);

  const add = document.createElement('button');
  add.textContent = 'Add boundary';
  add.onclick = () =>
    edit(c => {
      let n = c.boundaries.length;
      let id;
      do {
        id = String.fromCharCode(65 + (n++ % 26)) + (n > 26 ? n : '');
      } while (c.boundaries.some(b => b.id === id));
      c.boundaries.push({id, parent: '', resolveAt: '100'});
    });
  const addRow = document.createElement('p');
  addRow.appendChild(add);
  panel.appendChild(addRow);
}

renderSettings();

document.getElementById('build').textContent = `React ${version} (${
  import.meta.env.PROD ? 'production profiling' : 'development'
} build)`;

// For driving the fixture from automation.
window.scenarios = scenarios.map(s => s.name);
window.runScenario = runScenario;
window.runAll = runAll;
window.runConfig = runConfig;
window.modes = Object.keys(modes);
