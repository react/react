
## Input

```javascript
import * as React from 'react';

export const A = ({label, flag}) => {
  const ref = React.useRef(null);
  if (flag) {
    return <div ref={ref}>{renderLabel()}</div>;
  } else {
    return <p>{renderLabel()}</p>;
  }
  function renderLabel() {
    return <span>{label}</span>;
  }
};

```


## Error

```
Found 1 error:

Todo: Support functions with unreachable code that may contain hoisted declarations

error.todo-function-declaration-after-last-return.ts:10:2
   8 |     return <p>{renderLabel()}</p>;
   9 |   }
> 10 |   function renderLabel() {
     |   ^^^^^^^^^^^^^^^^^^^^^^^^
> 11 |     return <span>{label}</span>;
     | ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
> 12 |   }
     | ^^^^ Support functions with unreachable code that may contain hoisted declarations
  13 | };
  14 |
```
          
      