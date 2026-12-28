// @compilationMode:"infer"
import {Stringify} from 'shared-runtime';

// Shadowed by the factory's parameter: outlining the callbacks below would
// silently read this binding instead of throwing a ReferenceError.
const config = 'module';

function createHook(config) {
  return function useInternalHook(items) {
    'use memo';
    const direct = items.map(item => [item, config]);
    const nested = items.map(item => [item].map(x => [x, config]));
    return {direct, nested};
  };
}

const useCreatedHook = createHook('factory');

function Component({items}) {
  return <Stringify result={useCreatedHook(items)} moduleConfig={config} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: [1, 2]}],
};
