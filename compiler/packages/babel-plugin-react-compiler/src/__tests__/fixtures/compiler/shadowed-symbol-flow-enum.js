// @flow
enum Symbol {
  Rupee,
  Dollar,
}

function Price({amount}) {
  return (
    <div>
      <span>static</span>
      {amount}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Price,
  params: [{amount: 100}],
  sequentialRenders: [{amount: 100}, {amount: 100}, {amount: 200}],
};
