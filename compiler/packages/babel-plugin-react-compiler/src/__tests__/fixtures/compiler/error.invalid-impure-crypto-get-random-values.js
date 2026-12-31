// @validateNoImpureFunctionsInRender

function Component() {
  const values = crypto.getRandomValues(new Uint32Array(1));
  return <Foo values={values} />;
}
