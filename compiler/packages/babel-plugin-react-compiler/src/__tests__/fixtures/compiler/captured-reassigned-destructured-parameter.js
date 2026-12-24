function Component({label, items}) {
  if (!label) {
    label = 'default';
  }
  return (
    <ul>
      {items.map(item => (
        <li key={item}>
          {label}: {item}
        </li>
      ))}
    </ul>
  );
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{label: '', items: [1, 2]}],
  sequentialRenders: [
    {label: '', items: [1, 2]},
    {label: 'custom', items: [1, 2]},
  ],
};
