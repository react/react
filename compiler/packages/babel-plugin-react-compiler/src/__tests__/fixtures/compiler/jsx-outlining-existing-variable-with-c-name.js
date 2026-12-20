// @enableJsxOutlining
const _c = 'user value';

function Component({arr}) {
  return (
    <>
      {_c}
      {arr.map((i, id) => {
        return (
          <Bar key={id}>
            <Baz i={i}></Baz>
          </Bar>
        );
      })}
    </>
  );
}

function Bar({children}) {
  return <div>{children}</div>;
}

function Baz({i}) {
  return i;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{arr: ['foo', 'bar']}],
};
