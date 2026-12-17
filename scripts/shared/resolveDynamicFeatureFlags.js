'use strict';

// Resolve the host module without evaluating it. Rollup must see its exports
// to inline static flags and eliminate disabled branches.
module.exports = function resolveDynamicFeatureFlags() {
  try {
    return require.resolve('ReactFeatureFlagsDynamic', {
      paths: [__dirname + '/../../packages/shared/forks'],
    });
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') {
      throw error;
    }
    return require.resolve(
      '../../packages/shared/forks/ReactFeatureFlagsDynamic.default'
    );
  }
};
