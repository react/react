function Component({items, onDone}) {
  const onClick = () => {
    const it = (function* () {
      yield;
      yield* items;
      onDone();
    })();
    return it;
  };
  return <button onClick={onClick}>go</button>;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: [1, 2], onDone: () => {}}],
};
