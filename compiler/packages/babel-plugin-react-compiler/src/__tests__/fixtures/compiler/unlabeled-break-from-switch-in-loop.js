// Unlabeled breaks inside a switch only exit the switch, and an unlabeled
// break of a loop nested in a case only exits that inner loop
function Component({items}) {
  const log = [];
  for (const item of items) {
    switch (item) {
      case 'stop':
        break;
      case 'chars':
        for (const ch of item) {
          if (ch === 'a') {
            break;
          }
          log.push(ch);
        }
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
    {items: ['a', 'stop', 'chars', 'b']},
    {items: ['stop']},
    {items: ['a', 'stop', 'chars', 'b']},
  ],
};
