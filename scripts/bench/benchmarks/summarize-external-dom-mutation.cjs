'use strict';

const fs = require('fs');
const path = require('path');
const {execFileSync} = require('child_process');

const directory = path.resolve(
  process.argv[2] ||
    path.join(__dirname, '../../../benchmarks/external-dom-mutation')
);
const outputPath = path.resolve(
  process.argv[3] || path.join(directory, 'SUMMARY.json')
);

function readJSON(name) {
  return JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
}

function compareDistribution(baseline, candidate) {
  return {
    baseline,
    candidate,
    p50DeltaPercent:
      baseline.p50 === 0 ? null : (candidate.p50 / baseline.p50 - 1) * 100,
    p95DeltaPercent:
      baseline.p95 === 0 ? null : (candidate.p95 / baseline.p95 - 1) * 100,
    p99DeltaPercent:
      baseline.p99 === 0 ? null : (candidate.p99 / baseline.p99 - 1) * 100,
    meanDeltaPercent:
      baseline.mean === 0 ? null : (candidate.mean / baseline.mean - 1) * 100,
    stddevDeltaPercent:
      baseline.stddev === 0
        ? null
        : (candidate.stddev / baseline.stddev - 1) * 100,
  };
}

const sizes = [100, 1000, 10000, 100000];
const workloads = [
  'initialRender',
  'rerender',
  'largeUpdate',
  'translatedTextUpdate',
];
const metrics = [
  'wallMs',
  'cpuMs',
  'renderMs',
  'commitPhaseMs',
  'commitEstimateMs',
];
const render = {};
let bundle;

for (const size of sizes) {
  const baseline = readJSON(`baseline-101-${size}.json`);
  const candidate = readJSON(`fixed-101-${size}.json`);
  bundle = {
    baseline: baseline.bundle.reactDOMClientProduction,
    candidate: candidate.bundle.reactDOMClientProduction,
  };
  render[size] = {};
  render[size].translatedTextUpdateSuccesses = {
    baseline: baseline.cases[size].translatedTextUpdateSuccesses,
    candidate: candidate.cases[size].translatedTextUpdateSuccesses,
  };
  for (const workload of workloads) {
    render[size][workload] = {};
    const workloadMetrics =
      workload === 'translatedTextUpdate'
        ? metrics.concat([
            'translationMutationMs',
            'endToEndWallMs',
            'endToEndCpuMs',
          ])
        : metrics;
    for (const metric of workloadMetrics) {
      render[size][workload][metric] = compareDistribution(
        baseline.cases[size].summary[workload][metric],
        candidate.cases[size].summary[workload][metric]
      );
    }
    const baselineCPU = baseline.cases[size].cpu[workload];
    const candidateCPU = candidate.cases[size].cpu[workload];
    render[size][workload].batchCPU = {
      baseline: baselineCPU,
      candidate: candidateCPU,
      cpuMsPerOperationDeltaPercent:
        baselineCPU.cpuMsPerOperation === 0
          ? null
          : (candidateCPU.cpuMsPerOperation / baselineCPU.cpuMsPerOperation -
              1) *
            100,
      cpuPercentDeltaPercent:
        baselineCPU.cpuPercent === 0
          ? null
          : (candidateCPU.cpuPercent / baselineCPU.cpuPercent - 1) * 100,
    };
  }
}

const production = {};
for (const size of sizes) {
  const baseline = readJSON(`baseline-production-21-${size}.json`);
  const candidate = readJSON(`fixed-production-21-${size}.json`);
  production[size] = {
    translatedTextUpdateSuccesses: {
      baseline: baseline.cases[size].translatedTextUpdateSuccesses,
      candidate: candidate.cases[size].translatedTextUpdateSuccesses,
    },
  };
  for (const workload of workloads) {
    const baselineCPU = baseline.cases[size].cpu[workload];
    const candidateCPU = candidate.cases[size].cpu[workload];
    production[size][workload] = {
      wallMs: compareDistribution(
        baseline.cases[size].summary[workload].wallMs,
        candidate.cases[size].summary[workload].wallMs
      ),
      cpuMs: compareDistribution(
        baseline.cases[size].summary[workload].cpuMs,
        candidate.cases[size].summary[workload].cpuMs
      ),
      batchCPU: {
        baseline: baselineCPU,
        candidate: candidateCPU,
        cpuMsPerOperationDeltaPercent:
          baselineCPU.cpuMsPerOperation === 0
            ? null
            : (candidateCPU.cpuMsPerOperation /
                baselineCPU.cpuMsPerOperation -
                1) *
              100,
        cpuPercentDeltaPercent:
          baselineCPU.cpuPercent === 0
            ? null
            : (candidateCPU.cpuPercent / baselineCPU.cpuPercent - 1) * 100,
      },
    };
  }
}

function summarizeMemoryResult(baselineData, candidateData, select) {
  const result = {};
  for (const size of sizes) {
    result[size] = {};
    for (const shape of ['sparseTextTree', 'textHeavyTree']) {
      const baseline = select(baselineData.cases[size][shape]);
      const candidate = select(candidateData.cases[size][shape]);
      result[size][shape] = compareDistribution(baseline, candidate);
    }
  }
  return result;
}

const baselineMemory = readJSON('baseline-memory-21-isolated.json');
const candidateMemory = readJSON('fixed-memory-21-isolated.json');
const heap = summarizeMemoryResult(
  baselineMemory,
  candidateMemory,
  sample => sample.retainedBytes
);
const forcedGC = summarizeMemoryResult(
  baselineMemory,
  candidateMemory,
  sample => sample.forcedGCms
);

const baselineRoots = readJSON(
  'baseline-root-memory-21-isolated.json'
).activeRoots;
const candidateRoots = readJSON(
  'fixed-root-memory-21-isolated.json'
).activeRoots;
const roots = {};
for (const metric of ['bytesPerRoot', 'mountMs', 'unmountMs', 'forcedGCms']) {
  roots[metric] = compareDistribution(
    baselineRoots[metric],
    candidateRoots[metric]
  );
}

const recovery = readJSON('recovery-final.json');
const recoveryCases = {};
for (const size of sizes) {
  recoveryCases[size] = {
    translatedStandInObservation:
      recovery.cases[size].translateStandInObservation,
    characterDataRecovery: recovery.cases[size].characterDataRecovery,
    externalOrderRecovery: recovery.cases[size].externalOrderRecovery,
  };
}
const summary = {
  metadata: {
    benchmarkCommit: execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim(),
    baselineCommit: readJSON('baseline-101-100.json').metadata.sourceRevision,
    candidateCommit: readJSON('fixed-101-100.json').metadata.sourceRevision,
    latestMainCommit: '1b7f0e2940856d3bf7aaf4be97b5f236691feec3',
    renderRoundsPerVersionAndSize: 101,
    uninstrumentedProductionRoundsPerVersionAndSize: 21,
    memoryAndRecoveryRoundsPerVersionAndSize: 21,
    renderMeasurement:
      'Separate Node processes; baseline and candidate were run consecutively for each node count.',
    heapMeasurement: baselineMemory.metadata.note,
    environment: {
      node: baselineMemory.metadata.node,
      platform: baselineMemory.metadata.platform,
      cpuModel: baselineMemory.metadata.cpuModel,
      jsdom: baselineMemory.metadata.jsdom,
    },
  },
  render,
  uninstrumentedProduction: production,
  bundle: {
    baseline: bundle.baseline,
    candidate: bundle.candidate,
    byteDelta: bundle.candidate.bytes - bundle.baseline.bytes,
    gzipByteDelta: bundle.candidate.gzipBytes - bundle.baseline.gzipBytes,
    byteDeltaPercent:
      (bundle.candidate.bytes / bundle.baseline.bytes - 1) * 100,
    gzipDeltaPercent:
      (bundle.candidate.gzipBytes / bundle.baseline.gzipBytes - 1) * 100,
  },
  heap,
  forcedGC,
  activeRoots: {
    rootCount: baselineRoots.rootCount,
    rounds: baselineRoots.rounds,
    metrics: roots,
  },
  automaticRecovery: {
    candidateCommit: recovery.metadata.sourceRevision,
    translateMeasurement:
      'Observer callback latency for retaining the nested translated wrapper; it is not DOM repair time because the visible translated DOM is intentionally preserved.',
    cases: recoveryCases,
    note: recovery.metadata.note,
  },
};

fs.mkdirSync(path.dirname(outputPath), {recursive: true});
fs.writeFileSync(outputPath, JSON.stringify(summary, null, 2) + '\n');
process.stdout.write(`${outputPath}\n`);
