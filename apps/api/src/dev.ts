import { configureDevelopmentEnvironment } from './dev-environment.js'

try {
  configureDevelopmentEnvironment(process.env)
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Invalid development environment.')
  process.exit(1)
}
process.env.DOVO_DEVELOPMENT = '1'
await import('./index.js')
