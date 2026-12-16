// Labeled breaks out of a loop from a nested switch and from an if inside a case
function Component({items}) {
  const log = [];
  loop: for (const item of items) {
    switch (item.length) {
      case 1:
        if (item === 'x') {
          break loop;
        }
        log.push('1:' + item);
        break;
      case 4:
        switch (item) {
          case 'stop':
            break loop;
          default:
            log.push('4:' + item);
        }
        break;
      default:
        log.push(item);
    }
  }
  return log;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: []}],
  sequentialRenders: [
    {items: ['a', 'abcd', 'stop', 'b']},
    {items: ['a', 'x', 'b']},
    {items: ['ab', 'abcd', 'a']},
  ],
};
