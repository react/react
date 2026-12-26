// @compilationMode:"infer"
function tag(strings, obj, label) {
  obj.count = (obj.count ?? 0) + 1;
  return strings[0] + obj.count + strings[1] + label;
}

function Component({a, label}) {
  const obj = {a};
  const text = tag`count ${obj} ${label}`;
  return (
    <div>
      {text} {obj.count}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{a: 1, label: 'x'}],
  sequentialRenders: [
    {a: 1, label: 'x'},
    {a: 1, label: 'y'},
    {a: 1, label: 'z'},
  ],
};
