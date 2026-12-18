# Suspense throttle fixture

Exercises the configurable Suspense throttle: the `unstable_suspenseThrottle`
option and the `<Suspense unstable_throttle={ms}>` prop. Each scenario renders
some boundaries, resolves their data on timers, and compares when each
boundary reveals with when its throttle should let it.

Scenarios render in one of three modes:

- **Client**: a new `createRoot`. `<Profiler>` callbacks are recorded with the
  reveals.
- **Fizz (inline runtime)**: the dev server renders the page with
  `renderToPipeableStream` (`src/ssr.jsx`), passing
  `unstable_suspenseThrottle` as the server option, and the inline `<script>`
  instructions reveal the boundaries. The page renders in an iframe and isn't
  hydrated.
- **Fizz (external runtime)**: the same, with `unstable_externalRuntimeSrc`.

## Setup

Build the experimental channel from the repo root, either with `yarn build`
(output in `build/oss-experimental`) or just the packages this fixture needs
(output in `build/node_modules`):

```sh
RELEASE_CHANNEL=experimental node scripts/rollup/build.js \
  react/index,react/jsx,react-dom/index,react-dom/client,react-dom/profiling,react-dom-server.node,react-dom-server-legacy.node,react-dom/unstable_server-external-runtime,scheduler/index \
  --type=NODE_DEV,NODE_PROD,NODE_PROFILING,BROWSER_SCRIPT
```

Build them in one command, since each build replaces `build/node_modules`.

Then in this directory:

```sh
yarn
yarn dev      # development build, http://localhost:5174
yarn profile  # production profiling build, http://localhost:5175
```

The Fizz modes need the dev server (`yarn dev`), since it renders the pages.
Restart it after rebuilding, so the server picks up the new build.

## Using it

Pick a preset and a mode under **Render with**, then click **Run**, or **Run
all presets**. Presets report PASS
or FAIL with the expected and actual reveal times, and list every fallback,
reveal, data resolve and Profiler commit.

The settings panel shows the selected preset's config, and you can edit it:

- **Root unstable_suspenseThrottle**: the root option. Leave it empty to not
  pass the option.
- For each boundary: its **unstable_throttle prop** (empty for no prop), how
  long it **suspends for** before its data resolves, and which boundary it's
  **nested in**. **Add boundary** and **Remove** change the list.

Once you edit a preset, it becomes a custom config. Runs then report the
measured reveal times without expectations. Invalid values such as `-1` or
`abc` are passed through, so you can check the DEV warnings.

In the Fizz modes, the page records when each fallback and each boundary's
content becomes visible with a `MutationObserver`, relative to the page's
navigation start. Resolve times are measured on the server from when the
request arrived. There are no Profiler events.

To see the performance tracks, record a trace in the Chrome DevTools
Performance panel while a scenario runs. Throttled commits show up as
**Throttled** in the Scheduler ⚛ track. Each boundary's data shows up as a
`GET /data/<id>` request in the **Fixture data** track group, from when the
scenario starts to when the data resolves.

From the console, `await runScenario('own-throttles')`, `await runAll()` or
`await runConfig({name, rootThrottle, boundaries: [{id, parent, throttle,
resolveAt}]})` return the same reports as data. Each takes an optional mode as
its last argument: `'client'`, `'fizz'` or `'fizz-external'`.
