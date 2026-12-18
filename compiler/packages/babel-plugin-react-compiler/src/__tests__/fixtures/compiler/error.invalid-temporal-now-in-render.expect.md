
## Input

```javascript
// @validateNoImpureFunctionsInRender

import {useMemo} from 'react';

function Component() {
  const instant = Temporal.Now.instant();
  const zoned = Temporal.Now.zonedDateTimeISO();
  const plainDateTime = Temporal.Now.plainDateTimeISO();
  const plainDate = Temporal.Now.plainDateISO();
  const plainTime = Temporal.Now.plainTimeISO();
  const tz = Temporal.Now.timeZoneId();
  const memoized = useMemo(() => Temporal.Now.instant(), []);
  return (
    <Foo
      instant={instant}
      zoned={zoned}
      plainDateTime={plainDateTime}
      plainDate={plainDate}
      plainTime={plainTime}
      tz={tz}
      memoized={memoized}
    />
  );
}

```


## Error

```
Found 7 errors:

Error: Cannot call impure function during render

`Temporal.Now.instant` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent).

error.invalid-temporal-now-in-render.ts:6:18
  4 |
  5 | function Component() {
> 6 |   const instant = Temporal.Now.instant();
    |                   ^^^^^^^^^^^^^^^^^^^^^^ Cannot call impure function
  7 |   const zoned = Temporal.Now.zonedDateTimeISO();
  8 |   const plainDateTime = Temporal.Now.plainDateTimeISO();
  9 |   const plainDate = Temporal.Now.plainDateISO();

Error: Cannot call impure function during render

`Temporal.Now.zonedDateTimeISO` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent).

error.invalid-temporal-now-in-render.ts:7:16
   5 | function Component() {
   6 |   const instant = Temporal.Now.instant();
>  7 |   const zoned = Temporal.Now.zonedDateTimeISO();
     |                 ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ Cannot call impure function
   8 |   const plainDateTime = Temporal.Now.plainDateTimeISO();
   9 |   const plainDate = Temporal.Now.plainDateISO();
  10 |   const plainTime = Temporal.Now.plainTimeISO();

Error: Cannot call impure function during render

`Temporal.Now.plainDateTimeISO` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent).

error.invalid-temporal-now-in-render.ts:8:24
   6 |   const instant = Temporal.Now.instant();
   7 |   const zoned = Temporal.Now.zonedDateTimeISO();
>  8 |   const plainDateTime = Temporal.Now.plainDateTimeISO();
     |                         ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ Cannot call impure function
   9 |   const plainDate = Temporal.Now.plainDateISO();
  10 |   const plainTime = Temporal.Now.plainTimeISO();
  11 |   const tz = Temporal.Now.timeZoneId();

Error: Cannot call impure function during render

`Temporal.Now.plainDateISO` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent).

error.invalid-temporal-now-in-render.ts:9:20
   7 |   const zoned = Temporal.Now.zonedDateTimeISO();
   8 |   const plainDateTime = Temporal.Now.plainDateTimeISO();
>  9 |   const plainDate = Temporal.Now.plainDateISO();
     |                     ^^^^^^^^^^^^^^^^^^^^^^^^^^^ Cannot call impure function
  10 |   const plainTime = Temporal.Now.plainTimeISO();
  11 |   const tz = Temporal.Now.timeZoneId();
  12 |   const memoized = useMemo(() => Temporal.Now.instant(), []);

Error: Cannot call impure function during render

`Temporal.Now.plainTimeISO` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent).

error.invalid-temporal-now-in-render.ts:10:20
   8 |   const plainDateTime = Temporal.Now.plainDateTimeISO();
   9 |   const plainDate = Temporal.Now.plainDateISO();
> 10 |   const plainTime = Temporal.Now.plainTimeISO();
     |                     ^^^^^^^^^^^^^^^^^^^^^^^^^^^ Cannot call impure function
  11 |   const tz = Temporal.Now.timeZoneId();
  12 |   const memoized = useMemo(() => Temporal.Now.instant(), []);
  13 |   return (

Error: Cannot call impure function during render

`Temporal.Now.timeZoneId` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent).

error.invalid-temporal-now-in-render.ts:11:13
   9 |   const plainDate = Temporal.Now.plainDateISO();
  10 |   const plainTime = Temporal.Now.plainTimeISO();
> 11 |   const tz = Temporal.Now.timeZoneId();
     |              ^^^^^^^^^^^^^^^^^^^^^^^^^ Cannot call impure function
  12 |   const memoized = useMemo(() => Temporal.Now.instant(), []);
  13 |   return (
  14 |     <Foo

Error: Cannot call impure function during render

`Temporal.Now.instant` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent).

error.invalid-temporal-now-in-render.ts:12:33
  10 |   const plainTime = Temporal.Now.plainTimeISO();
  11 |   const tz = Temporal.Now.timeZoneId();
> 12 |   const memoized = useMemo(() => Temporal.Now.instant(), []);
     |                                  ^^^^^^^^^^^^^^^^^^^^^^ Cannot call impure function
  13 |   return (
  14 |     <Foo
  15 |       instant={instant}
```
          
      