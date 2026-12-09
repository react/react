// @enableResetCacheOnSourceFileChanges
import {Stringify} from 'shared-runtime';

const Symbol = '<symbol>';

function Component({cond, text}) {
  const items = [];
  if (cond) {
    items.push(text);
    return <Stringify items={items} />;
  }
  return (
    <div>
      <span>static</span>
      {Symbol + text}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{cond: true, text: 'a'}],
  sequentialRenders: [
    {cond: true, text: 'a'},
    {cond: true, text: 'a'},
    {cond: false, text: 'a'},
    {cond: false, text: 'b'},
  ],
};
