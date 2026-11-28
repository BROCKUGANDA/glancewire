import { cpSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const standalone = resolve(root, '.next/standalone')

if (!existsSync(standalone)) {
  throw new Error('Standalone build missing — next build must run first')
}

cpSync(resolve(root, '.next/static'), resolve(standalone, '.next/static'), { recursive: true })
cpSync(resolve(root, 'public'), resolve(standalone, 'public'), { recursive: true })
console.log('Copied .next/static and public into .next/standalone')
