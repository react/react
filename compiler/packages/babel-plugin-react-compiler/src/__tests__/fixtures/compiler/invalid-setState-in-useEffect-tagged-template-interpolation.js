// @loggerTestOnly @validateNoSetStateInEffects @outputMode:"lint"
import {useEffect, useState} from 'react';

function Component({color}) {
  const [state, setState] = useState(0);
  const style = css`color: ${color}`;
  useEffect(() => {
    setState(s => s + 1);
  });
  return style ?? state;
}
