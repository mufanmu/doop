import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

/* The doop CLI (cli/doop.ts) as one dependency-free file, for the two places it ships from:
   Doop's own /cli/doop.mjs (scripts/build-doop-cli.mjs) and the npm package
   (scripts/pack-doop-cli.mjs). One build, so both are the same CLI. */
const root = new URL('../', import.meta.url)

/** The npm package's manifest (cli/package.json). Its version is the CLI's own, released on
 *  its own tag like the desktop app's and the editor extension's (.context/RELEASE.md). */
export async function cliManifest() {
  return JSON.parse(await readFile(new URL('cli/package.json', root), 'utf8'))
}

export async function bundleCli(outfile) {
  const [{ version }, license, shaderLicense, shaderNotice] = await Promise.all([
    cliManifest(),
    readFile(new URL('LICENSE', root), 'utf8'),
    readFile(new URL('public/shaders/LICENSE', root), 'utf8'),
    readFile(new URL('public/shaders/NOTICE', root), 'utf8'),
  ])
  await build({
    entryPoints: [fileURLToPath(new URL('cli/doop.ts', root))],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    // The bundled CSS parser's CommonJS code loads only Node builtins at runtime.
    banner: {
      js: '#!/usr/bin/env node\nimport { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);',
    },
    define: {
      DOOP_CLI_VERSION: JSON.stringify(version),
      DOOP_RUNTIME_LICENSE: JSON.stringify(license),
      DOOP_PAPER_SHADERS_LICENSE: JSON.stringify(shaderLicense),
      DOOP_PAPER_SHADERS_NOTICE: JSON.stringify(shaderNotice),
    },
    minify: false,
  })
}
