// A component-named local aliasing a lowercase module-level component must
// still render that component, including when the element has children.
function wrapper(props) {
  return <span>{props.children}</span>;
}

function Component(props) {
  const Wrapper = wrapper;
  return <Wrapper>{props.value}</Wrapper>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{value: 'hello'}],
  sequentialRenders: [{value: 'hello'}, {value: 'world'}],
};
