const index_0 = {
  format(item, index) {
    return `${index}: ${item}`;
  },
};

function Component({index, items}) {
  return (
    <div>
      {index}
      {items.map((item, index) => (
        <span key={item}>{index_0.format(item, index)}</span>
      ))}
    </div>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{index: 2, items: ['a', 'b']}],
};
