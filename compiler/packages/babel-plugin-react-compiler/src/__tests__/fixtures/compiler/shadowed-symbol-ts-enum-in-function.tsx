function Price({amount}) {
  enum Symbol {
    Rupee = '₹',
    Dollar = '$',
  }
  return (
    <div>
      <span>{Symbol.Rupee}</span>
      {amount}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Price,
  params: [{amount: 100}],
  sequentialRenders: [{amount: 100}, {amount: 100}, {amount: 200}],
};
