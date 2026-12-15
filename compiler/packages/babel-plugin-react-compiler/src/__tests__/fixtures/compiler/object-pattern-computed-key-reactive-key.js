import {Stringify} from 'shared-runtime';

const COLORS = {primary: 'blue', secondary: 'green'};

function Component({variant}) {
  const {[variant]: color} = COLORS;
  return <Stringify color={color} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Component,
  params: [{variant: 'primary'}],
  sequentialRenders: [
    {variant: 'primary'},
    {variant: 'primary'},
    {variant: 'secondary'},
  ],
};
