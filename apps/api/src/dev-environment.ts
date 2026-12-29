import { homedir } from 'node:os'
import { join, resolve, dirname, basename, sep } from 'node:path'
import { existsSync, realpathSync } from 'node:fs'

export function configureDevelopmentEnvironment(
  environment: NodeJS.ProcessEnv,
  home = homedir(),
): void {
  const inherited = !!environment.DOVO_RUNTIME_ENV_FILE
  // A terminal launched inside packaged Dovo can inherit its supervisor configuration.
  if (environment.DOVO_RUNTIME_ENV_FILE) delete environment.DOVO_OWNER_TOKEN
  delete environment.DOVO_RUNTIME_ENV_FILE
  delete environment.DOVO_DESKTOP_DUAL_LISTENER
  delete environment.DOVO_RELEASE_DISTRIBUTION
  delete environment.DOVO_RELEASE_VERSION
  const productionRoot = join(home, '.dovo')
  const allow = environment.DOVO_ALLOW_LIVE_DEV_DB === '1'
  const canonical = (path: string): string =>
    existsSync(path)
      ? realpathSync(path)
      : dirname(path) === path
        ? path
        : join(canonical(dirname(path)), basename(path))
  const production = canonical(resolve(productionRoot))
  const live = (path: string) => canonical(resolve(path)).startsWith(production + sep)
  if (!allow && inherited) {
    if (environment.DOVO_DATA_ROOT && live(join(environment.DOVO_DATA_ROOT, 'runtime.sqlite')))
      delete environment.DOVO_DATA_ROOT
    if (environment.DOVO_DATABASE_PATH && live(environment.DOVO_DATABASE_PATH))
      delete environment.DOVO_DATABASE_PATH
  }
  if (environment.DOVO_SETTINGS_PATH === join(home, '.dovo', 'settings.json'))
    delete environment.DOVO_SETTINGS_PATH
  if (!environment.PORT || environment.PORT === '8787') environment.PORT = '8789'
  environment.DOVO_DATA_ROOT ??= join(home, '.dovo-dev')
  environment.DOVO_DATABASE_PATH ??= join(environment.DOVO_DATA_ROOT, 'runtime.sqlite')
  if (!allow && live(environment.DOVO_DATABASE_PATH))
    throw new Error(
      'Development cannot open the live Dovo database. Choose a separate DOVO_DATA_ROOT or explicitly set DOVO_ALLOW_LIVE_DEV_DB=1.',
    )
  environment.DOVO_SETTINGS_PATH ??= join(environment.DOVO_DATA_ROOT, 'settings.json')
}
