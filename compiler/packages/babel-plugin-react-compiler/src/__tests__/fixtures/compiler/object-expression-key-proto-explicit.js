function Component(props) {
  const __proto__ = props.proto;
  const object = {__proto__: __proto__};
  return {keys: Object.keys(object)};
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{proto: {inherited: true}}],
  sequentialRenders: [{proto: {inherited: true}}, {proto: {inherited: false}}],
};
