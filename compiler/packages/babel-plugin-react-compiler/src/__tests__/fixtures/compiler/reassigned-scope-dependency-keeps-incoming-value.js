function Component({start}) {
  let i = start;
  const labels = [];
  labels.push(`item ${i}`);
  i = i + 1;
  labels.push(`item ${i}`);
  return <div>{labels.join(', ')}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{start: 1}],
  sequentialRenders: [{start: 1}, {start: 2}, {start: 3}, {start: 1}],
};
