import {Stringify} from 'shared-runtime';

function Component({obj, outer, inner}) {
  const {
    [outer]: {[inner]: value = 'default'},
  } = obj;
  let other;
  ({[inner + '2']: other} = obj[outer]);
  return <Stringify value={value} other={other} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{obj: {x: {y: 'y', y2: 'y2'}}, outer: 'x', inner: 'y'}],
  sequentialRenders: [
    {obj: {x: {y: 'y', y2: 'y2'}}, outer: 'x', inner: 'y'},
    {obj: {x: {y: 'y', y2: 'y2'}}, outer: 'x', inner: 'z'},
  ],
};
