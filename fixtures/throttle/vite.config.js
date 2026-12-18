import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {defineConfig} from 'vite';

// `yarn profile` builds for production with the profiling build of react-dom,
// so the Profiler component and performance tracks work like they do in a
// production app that opts into profiling.
const profile = process.env.PROFILE === '1';

const require = createRequire(import.meta.url);

// The Fizz scenarios are rendered by src/ssr.jsx on the dev server:
// /ssr?config=<json> streams a page with the inline runtime, and adding
// &external uses the external runtime, served from /fizz-external-runtime.js.
function fizz() {
  return {
    name: 'fizz',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost');
        try {
          if (url.pathname === '/ssr') {
            const {render} = await server.ssrLoadModule('/src/ssr.jsx');
            render(
              JSON.parse(url.searchParams.get('config')),
              {externalRuntime: url.searchParams.has('external')},
              res
            );
          } else if (url.pathname === '/fizz-external-runtime.js') {
            res.setHeader('Content-Type', 'text/javascript');
            res.end(
              readFileSync(
                require.resolve('react-dom/unstable_server-external-runtime')
              )
            );
          } else {
            next();
          }
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

export default defineConfig({
  esbuild: {
    jsx: 'automatic',
  },
  plugins: [fizz()],
  resolve: {
    alias: profile ? {'react-dom/client': 'react-dom/profiling'} : {},
  },
  build: {
    minify: false,
  },
});
