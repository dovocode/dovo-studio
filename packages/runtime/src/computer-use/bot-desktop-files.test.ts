import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { expect, it, vi } from 'vite-plus/test'
import { desktopClipboard, desktopFiles, desktopVolume } from './bot-desktop.js'

// Run the shipped guest helper with a fixture home and isolate the Docker CLI from the host.
it.runIf(process.platform === 'linux' && existsSync('/usr/bin/python3'))(
  'transfers files and text explicitly, exports home, and resets only Chrome',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dovo-desktop-'))
    const home = join(directory, 'home')
    const owner = { runtimeId: 'fixture', botId: 'bot' }
    try {
      await mkdir(join(home, '.config/google-chrome'), { recursive: true })
      await writeFile(join(home, '.config/google-chrome/cookies'), 'test')
      const helper = await readFile(
        new URL('../../bot-desktop/bin/dovo-files', import.meta.url),
        'utf8',
      )
      await writeFile(
        join(directory, 'files'),
        helper.replace("home = '/home/bot'", 'home = ' + JSON.stringify(home)),
        { mode: 0o700 },
      )
      await writeFile(
        join(directory, 'docker'),
        `#!/bin/bash
set -eu
case "$1" in
  image) [[ $2 = inspect ]] ;;
  exec)
    [[ $2 = -i && $3 = container ]]
    case "$4" in
      /usr/local/bin/dovo-files) shift 4; exec files "$@" ;;
      /usr/bin/xclip)
        [[ $5 = -selection && $6 = clipboard ]]
        if [[ $7 = -in ]]; then /bin/cat > "$PATH/clipboard"; else /bin/cat "$PATH/clipboard"; fi ;;
      *) exit 2 ;;
    esac ;;
  run)
    case "$*" in
      *--entrypoint=/usr/local/bin/dovo-files*reset-chrome) exec files reset-chrome ;;
      *--entrypoint=/usr/bin/tar*) cd "$PATH/home"; export PATH=/usr/bin:/bin; exec tar -czf - . ;;
      *) exit 2 ;;
    esac ;;
  *) exit 2 ;;
esac
`,
        { mode: 0o700 },
      )
      vi.stubEnv('PATH', directory)
      const name = 'Invoice Copy.pdf'
      const pdf = Buffer.from('%PDF-1.7')
      const upload = await desktopFiles('container', {
        action: 'upload',
        name,
        dataBase64: pdf.toString('base64'),
      })
      expect(upload.files).toMatchObject([{ name, size: pdf.length }])
      expect(await readFile(join(home, 'Downloads', name))).toEqual(pdf)
      await symlink('../.config/google-chrome/cookies', join(home, 'Downloads', 'link'))
      expect((await desktopFiles('container', { action: 'list' })).files).toEqual(upload.files)
      expect(existsSync(join(directory, 'clipboard'))).toBe(false)
      const text = 'https://example.test/a?b=c'
      await desktopClipboard('container', { action: 'send', text })
      expect(await desktopClipboard('container', { action: 'read' })).toEqual({ ok: true, text })
      const archive = await desktopVolume(owner, 'export')
      const bytes = Buffer.from(archive.dataBase64, 'base64')
      expect(bytes.length).toBe(archive.sizeBytes)
      expect(gunzipSync(bytes).includes(pdf)).toBe(true)
      await desktopVolume(owner, 'reset-chrome')
      expect(existsSync(join(home, '.config/google-chrome'))).toBe(false)
      expect(await readFile(join(home, 'Downloads', name))).toEqual(pdf)
      expect((await desktopFiles('container', { action: 'delete', name })).files).toEqual([])
    } finally {
      vi.unstubAllEnvs()
      await rm(directory, { recursive: true, force: true })
    }
  },
)
