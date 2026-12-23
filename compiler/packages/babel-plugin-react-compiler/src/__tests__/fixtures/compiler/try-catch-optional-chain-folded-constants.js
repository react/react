// Optional chains in a try block lower their test and consequent blocks into
// SequenceExpressions. Constant propagation can fold an argument (e.g. `-1`)
// or a computed key (`'reason'`) so that the instruction producing the constant
// becomes dead; pruning its lvalue must not emit a stray expression statement
// in the middle of the sequence, otherwise codegen cannot recognize the
// optional call/member expression.
function Component({result}) {
  let value;
  try {
    value = `${result.history?.at(-1)}:${result?.['reason']}`;
  } catch {
    value = 'error';
  }
  return <div>{value}</div>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{result: {history: ['a', 'b'], reason: 'r'}}],
  sequentialRenders: [
    {result: {history: ['a', 'b'], reason: 'r'}},
    {result: {history: [], reason: 'x'}},
    {result: {history: null, reason: 'y'}},
    {result: null},
    {result: {history: ['c'], reason: 'z'}},
  ],
};
