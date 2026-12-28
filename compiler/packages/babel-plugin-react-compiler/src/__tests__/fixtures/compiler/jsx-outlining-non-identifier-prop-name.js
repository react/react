// @enableJsxOutlining
function Component({arr}) {
  const x = useX();
  return (
    <>
      {arr.map(i => {
        return (
          <Bar key={i}>
            <Baz aria-label={`Item ${i}`} data-count={x} _ariaLabel={x}></Baz>
          </Bar>
        );
      })}
    </>
  );
}

function Bar({children}) {
  return <div>{children}</div>;
}

function Baz(props) {
  return (
    <span>
      {props['aria-label']} {props['data-count']} {props._ariaLabel}
    </span>
  );
}

function useX() {
  return 'x';
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{arr: ['foo', 'bar']}],
};
