/**
 * A computed `['__proto__']` key creates an own property named "__proto__".
 * A non-computed `__proto__` key sets the prototype instead, so the compiled
 * output has to keep the key computed.
 */
function Component(props) {
  const object = {['__proto__']: props.value};
  return (
    <div>
      {JSON.stringify([
        Object.keys(object),
        Object.getPrototypeOf(object) === Object.prototype,
        object.inherited,
      ])}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{value: {inherited: 1}}],
};
