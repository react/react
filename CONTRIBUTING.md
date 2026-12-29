# Contributing to React

Want to contribute to React? There are a few things you need to know.  

We wrote a **[contribution guide](https://reactjs.org/docs/how-to-contribute.html)** to help you get started.

## Node.js versions

Use the Node version in `.nvmrc` for local development. The main CI matrix
follows that version.

For Node 22 and 24, pull requests run Fizz, Flight and selected DOM tests on
both stable and experimental React in development and production. Pushes to
main and release branches run the full experimental suite. Manual runs test
the full suite on both channels.

To check another version locally, switch Node versions, run
`yarn install --frozen-lockfile`, then run `yarn test` and
`yarn test --prod`.
