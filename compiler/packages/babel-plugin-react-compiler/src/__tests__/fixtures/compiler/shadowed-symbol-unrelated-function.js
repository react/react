function identity(Symbol) {
  return Symbol;
}

function Component() {
  return <div>{identity('static')}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{}],
};
