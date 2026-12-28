// A labeled break inside a switch must exit the loop, not just the switch
function Component({items}) {
  const log = [];
  loop: for (const item of items) {
    switch (item) {
      case 'stop':
        break loop;
      case 'skip':
        continue;
      case 'twice':
        log.push(item);
        break;
      default:
        log.push(item);
    }
    log.push('|');
  }
  return log;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: []}],
  sequentialRenders: [
    {items: ['a', 'skip', 'twice', 'stop', 'b']},
    {items: ['a', 'b']},
    {items: ['stop', 'a']},
    {items: ['a', 'skip', 'twice', 'stop', 'b']},
  ],
};
