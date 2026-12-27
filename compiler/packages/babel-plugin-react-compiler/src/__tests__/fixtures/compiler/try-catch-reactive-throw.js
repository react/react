// Whether a statement in a try block throws can depend on reactive props.
// The catch handler and code after the try must stay reactive: here decoding
// succeeds on one render and throws on the next, so the value assigned in
// the catch handler and the JSX using it have to be re-evaluated.

function Component(props) {
  let result;
  try {
    decodeURI(props.text);
    result = 'ok';
  } catch (e) {
    result = 'invalid';
  }
  return <div data-result={result} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{text: 'hello%20world'}],
  sequentialRenders: [
    {text: 'hello%20world'},
    {text: '%'},
    {text: 'hello%20world'},
  ],
};
