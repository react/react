// Labeled breaks from a switch out of while, do-while and for loops
function Component({items}) {
  const log = [];

  let i = 0;
  whileLoop: while (i < items.length) {
    const item = items[i++];
    switch (item) {
      case 'stop':
        break whileLoop;
      default:
        log.push('w:' + item);
    }
  }

  let j = 0;
  doLoop: do {
    const item = items[j++];
    switch (item) {
      case 'stop':
        break doLoop;
      default:
        log.push('d:' + item);
    }
  } while (j < items.length);

  forLoop: for (let k = 0; k < items.length; k++) {
    switch (items[k]) {
      case 'stop':
        break forLoop;
      default:
        log.push('f:' + items[k]);
    }
  }

  return log;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{items: ['x']}],
  sequentialRenders: [
    {items: ['a', 'stop', 'b']},
    {items: ['a', 'b']},
    {items: ['stop', 'a']},
  ],
};
