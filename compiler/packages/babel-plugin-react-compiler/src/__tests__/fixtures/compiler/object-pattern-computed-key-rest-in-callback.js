import {useState} from 'react';
import {Stringify} from 'shared-runtime';

function useObjectState() {
  const [state, setState] = useState({a: 1});
  const set = (key, value) => setState(old => ({...old, [key]: value}));
  const remove = key =>
    setState(old => {
      const {[key]: _removed, ...rest} = old;
      return rest;
    });
  return {state, set, remove};
}

function Component() {
  const {state, set, remove} = useObjectState();
  return <Stringify state={state} set={set} remove={remove} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
