import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import * as esbuild from 'esbuild-wasm';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');
const assetsDir = path.join(distDir, 'assets');

await fs.rm(distDir, { recursive: true, force: true });
await fs.mkdir(assetsDir, { recursive: true });

// 1. Compile Tailwind CSS
const cssInput = await fs.readFile(path.join(rootDir, 'src/index.css'), 'utf8');
const cssResult = await postcss([tailwindcss(), autoprefixer()]).process(cssInput, {
  from: path.join(rootDir, 'src/index.css'),
  to: path.join(assetsDir, 'index.css'),
});
await fs.writeFile(path.join(assetsDir, 'index.css'), cssResult.css, 'utf8');

async function existsFile(p) {
  try {
    const st = await fs.stat(p);
    return st.isFile();
  } catch {
    return false;
  }
}

async function resolveLocalFile(baseDir, spec) {
  const candidates = [
    path.resolve(baseDir, spec),
    path.resolve(baseDir, `${spec}.ts`),
    path.resolve(baseDir, `${spec}.tsx`),
    path.resolve(baseDir, `${spec}.js`),
    path.resolve(baseDir, `${spec}.jsx`),
    path.resolve(baseDir, spec, 'index.ts'),
    path.resolve(baseDir, spec, 'index.tsx'),
    path.resolve(baseDir, spec, 'index.js'),
  ];
  for (const c of candidates) {
    if (await existsFile(c)) return c;
  }
  return null;
}

const loaderByExt = {
  '.ts': 'ts',
  '.tsx': 'tsx',
  '.js': 'js',
  '.mjs': 'js',
  '.cjs': 'js',
  '.jsx': 'jsx',
  '.json': 'json',
};

// 2. Bundle via esbuild-wasm using Node fs resolution (works on Android /storage/emulated/0)
await esbuild.build({
  entryPoints: ['virtual-entry'],
  bundle: true,
  minify: true,
  format: 'esm',
  jsx: 'automatic',
  target: ['es2020'],
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  outfile: path.join(assetsDir, 'index.js'),
  plugins: [
    {
      name: 'node-fs-resolver',
      setup(build) {
        build.onResolve({ filter: /^virtual-entry$/ }, () => ({
          path: path.join(rootDir, 'src/main.tsx'),
          namespace: 'node-fs',
        }));

        build.onResolve({ filter: /\.css$/ }, (args) => ({
          path: args.path,
          namespace: 'css-stub',
        }));

        build.onLoad({ filter: /.*/, namespace: 'css-stub' }, () => ({
          contents: '',
          loader: 'js',
        }));

        build.onResolve({ filter: /.*/ }, async (args) => {
          const fromDir = args.resolveDir || rootDir;
          if (args.path.startsWith('.') || args.path.startsWith('/')) {
            const found = await resolveLocalFile(fromDir, args.path);
            if (!found) {
              return { errors: [{ text: `Cannot resolve "${args.path}" from "${fromDir}"` }] };
            }
            return { path: found, namespace: 'node-fs' };
          }

          // Bare package specifier via Node's resolver
          const pkgRequire = createRequire(
            args.importer ? args.importer : path.join(rootDir, 'package.json')
          );
          const resolved = pkgRequire.resolve(args.path);
          return { path: resolved, namespace: 'node-fs' };
        });

        build.onLoad({ filter: /.*/, namespace: 'node-fs' }, async (args) => {
          const contents = await fs.readFile(args.path, 'utf8');
          const ext = path.extname(args.path);
          return {
            contents,
            loader: loaderByExt[ext] ?? 'js',
            resolveDir: path.dirname(args.path),
          };
        });
      },
    },
  ],
});

// 3. Emit production index.html
const htmlSource = await fs.readFile(path.join(rootDir, 'index.html'), 'utf8');
const distHtml = htmlSource.replace(
  '<script type="module" src="/src/main.tsx"></script>',
  '<link rel="stylesheet" href="./assets/index.css" />\n    <script type="module" src="./assets/index.js"></script>'
);
await fs.writeFile(path.join(distDir, 'index.html'), distHtml, 'utf8');

console.log('Built production bundle in dist/ via esbuild-wasm + tailwindcss.');
