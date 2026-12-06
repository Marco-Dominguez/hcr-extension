import * as esbuild from 'esbuild';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/** @type {esbuild.BuildOptions} */
const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  sourcemap: !production,
  minify: production,
  logLevel: 'info',
};

const builds = [
  // La extensión (TypeScript compiler va empaquetado dentro, 'vscode' lo provee el host).
  { ...common, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js', external: ['vscode'] },
];

if (!production) {
  // Herramientas de prueba fuera de VS Code (no se incluyen en el .vsix).
  builds.push(
    { ...common, entryPoints: ['src/test/run.ts'], outfile: 'dist/test/run.js' },
    { ...common, entryPoints: ['src/test/preview.ts'], outfile: 'dist/test/preview.js' },
  );
}

if (watch) {
  for (const b of builds) {
    const ctx = await esbuild.context(b);
    await ctx.watch();
  }
} else {
  await Promise.all(builds.map((b) => esbuild.build(b)));
}
