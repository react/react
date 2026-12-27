// Assignments in a try/catch are control-dependent on the try's reactive
// inputs: a reactive condition decides which branch runs and which value is
// stored. Values assigned in the catch handler and after the try must stay
// reactive so that memoized JSX downstream is invalidated when props change.

function Component(props) {
  let label;
  try {
    const value = props.ok ? 'ready' : 'empty';
    label = value;
  } catch (e) {
    label = 'error';
  }
  return <div data-label={label} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{ok: true}],
  sequentialRenders: [{ok: true}, {ok: false}, {ok: true}],
};
