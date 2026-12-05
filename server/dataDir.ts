import path from 'node:path'
import { env } from './env.ts'

export const dataDir = path.resolve(env.DOOP_DATA_DIR || 'data')
