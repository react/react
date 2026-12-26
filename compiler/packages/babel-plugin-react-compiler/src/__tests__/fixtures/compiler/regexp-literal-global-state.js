// A RegExp literal with the `g` (global) or `y` (sticky) flag is stateful:
// `test()` and `exec()` update its `lastIndex`. Such literals have to be
// created fresh whenever the original code would evaluate them. If the
// compiler memoizes the literal across renders, `lastIndex` leaks from one
// render into the next and `test()` can return a stale result.

function Component(props) {
  const matched = /foo/g.test(props.text);
  return <div data-matched={matched} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{text: 'foo bar'}],
  sequentialRenders: [{text: 'foo bar'}, {text: 'foo baz'}],
};
