// A component-named local that aliases a lowercase global must not be
// emitted as `<base />`, which JSX would treat as the intrinsic <base> element.
const base = 'div';

function Component() {
  const Comp = base;
  return <Comp />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
