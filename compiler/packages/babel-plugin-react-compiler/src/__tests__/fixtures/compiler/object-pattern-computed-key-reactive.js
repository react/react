import {Stringify} from 'shared-runtime';

function Component({obj, propKey}) {
  const {[propKey]: value, ...rest} = obj;
  return <Stringify value={value} rest={rest} />;
}

const obj = {a: 1, b: 2};

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{obj, propKey: 'a'}],
  sequentialRenders: [
    {obj, propKey: 'a'},
    {obj, propKey: 'a'},
    {obj, propKey: 'b'},
  ],
};
