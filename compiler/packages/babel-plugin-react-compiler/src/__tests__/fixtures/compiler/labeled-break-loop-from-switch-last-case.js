// Every case leaves the loop, so the switch has no reachable fallthrough.
// The labeled break in the last case must still exit the loop.
function Component({items}) {
  const log = [];
  loop: for (const item of items) {
    switch (item) {
      case 'skip':
        log.push('skipped');
        continue loop;
      default:
        log.push(item);
        break loop;
    }
  }
  return log;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: []}],
  sequentialRenders: [
    {items: ['skip', 'a', 'b']},
    {items: ['a', 'b']},
    {items: ['skip', 'skip']},
    {items: ['skip', 'a', 'b']},
  ],
};
