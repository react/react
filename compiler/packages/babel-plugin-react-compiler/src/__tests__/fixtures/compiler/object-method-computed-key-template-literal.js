import {Stringify} from 'shared-runtime';

function Component({name, value}) {
  const object = {
    [`get-${name}`]() {
      return value;
    },
  };
  return (
    <Stringify keys={Object.keys(object)} result={object[`get-${name}`]()} />
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{name: 'first', value: 1}],
  sequentialRenders: [
    {name: 'first', value: 1},
    {name: 'second', value: 1},
    {name: 'second', value: 2},
  ],
};
