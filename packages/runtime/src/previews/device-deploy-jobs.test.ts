import { expect, it, vi } from 'vite-plus/test'
import type { DeviceDeployResult, DeviceDeployTarget } from '@dovo/protocol'
import { DeviceDeployJobs } from './device-deploy-jobs.js'

const scope = { taskId: 'thread', requestId: 'upgrade-1058' }
const input = {
  ...scope,
  action: 'start' as const,
  id: 'remote:mac:physical-ios:phone',
  revision: 'a'.repeat(40),
  buildNumber: 1058,
}
const status = { ...scope, action: 'status' as const, waitMs: 1000 }
const launched = { installed: true, launched: true, message: 'Installed and launched' }

it('recovers a lost start response without repeating deployment and scopes results to the run', async () => {
  const jobs = new DeviceDeployJobs()
  const deploy = vi
    .fn<(target: DeviceDeployTarget, signal: AbortSignal) => Promise<DeviceDeployResult>>()
    .mockResolvedValue(launched)
  expect(jobs.start(input, 'run-a', undefined, 'mac', deploy).status).toBe('running')
  expect(jobs.start(input, 'run-a', undefined, 'mac', deploy).status).toBe('running')
  await expect(jobs.follow(status, 'run-b')).rejects.toThrow('no longer available')
  expect(() =>
    jobs.start({ ...input, buildNumber: 1059 }, 'run-a', undefined, 'mac', deploy),
  ).toThrow('different deployment')
  await expect(jobs.follow(status, 'run-a')).resolves.toMatchObject({
    status: 'succeeded',
    ...launched,
  })
  expect(deploy).toHaveBeenCalledTimes(1)
})

it('cancels when the owning run ends and preserves a confirmed install if launch was interrupted', async () => {
  const jobs = new DeviceDeployJobs()
  const grant = new AbortController()
  const build = vi
    .fn<(target: DeviceDeployTarget, signal: AbortSignal) => Promise<DeviceDeployResult>>()
    .mockImplementation(async (_target, signal) => {
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      )
      return { installed: true, launched: false, message: 'Launch is unconfirmed' }
    })
  jobs.start(input, 'run-a', grant.signal, 'mac', build)
  await vi.waitFor(() => expect(build).toHaveBeenCalledTimes(1))
  grant.abort()
  await expect(jobs.follow(status, 'run-a')).resolves.toMatchObject({
    status: 'cancelled',
    installed: true,
    launched: false,
  })
})

it('resumes a waiting deployment once with the same request and preserves confirmed install status', async () => {
  const jobs = new DeviceDeployJobs()
  const deploy = vi
    .fn<(target: DeviceDeployTarget, signal: AbortSignal) => Promise<DeviceDeployResult>>()
    .mockResolvedValueOnce({
      installed: true,
      launched: false,
      blocker: 'locked',
      message: 'Unlock the phone',
    })
    .mockResolvedValueOnce(launched)
  jobs.start(input, 'run-a', undefined, 'mac', deploy)
  await expect(jobs.follow(status, 'run-a')).resolves.toMatchObject({
    status: 'waiting_for_unlock',
    installed: true,
  })
  await Promise.all([
    jobs.follow({ ...scope, action: 'resume' }, 'run-a'),
    jobs.follow({ ...scope, action: 'resume' }, 'run-a'),
  ])
  await expect(jobs.follow(status, 'run-a')).resolves.toMatchObject({ status: 'succeeded' })
  expect(deploy).toHaveBeenCalledTimes(2)
  expect(deploy.mock.calls[0]?.[0]).toEqual(deploy.mock.calls[1]?.[0])
})

it('persists completed deployment receipts across runtime restarts', async () => {
  let saved: import('./device-deploy-jobs.js').PersistedDeviceDeployReceipt[] = []
  const store = {
    load: () => saved,
    save: (receipts: import('./device-deploy-jobs.js').PersistedDeviceDeployReceipt[]) => {
      saved = receipts
    },
  }
  const first = new DeviceDeployJobs(store)
  const deploy = vi
    .fn<(target: DeviceDeployTarget, signal: AbortSignal) => Promise<DeviceDeployResult>>()
    .mockResolvedValue(launched)
  first.start(input, 'run-a', undefined, 'mac', deploy)
  await expect(first.follow(status, 'run-a')).resolves.toMatchObject({
    status: 'succeeded',
    installed: true,
    launched: true,
  })
  expect(saved).toHaveLength(1)

  const restarted = new DeviceDeployJobs(store)
  await expect(restarted.follow(status, 'run-a')).resolves.toMatchObject({
    status: 'succeeded',
    revision: input.revision,
    installed: true,
    launched: true,
  })
  const replay =
    vi.fn<(target: DeviceDeployTarget, signal: AbortSignal) => Promise<DeviceDeployResult>>()
  expect(restarted.start(input, 'run-a', undefined, 'mac', replay)).toMatchObject({
    status: 'succeeded',
    installed: true,
  })
  expect(replay).not.toHaveBeenCalled()
})

it('requires the receipt owner and exact target and launches only once after expiry', async () => {
  let saved: import('./device-deploy-jobs.js').PersistedDeviceDeployReceipt[] = []
  const store = {
    load: () => saved,
    save: (next: typeof saved) => {
      saved = next
    },
  }
  const first = new DeviceDeployJobs(store)
  first.start(input, 'owner', undefined, 'mac', async () => ({
    installed: true,
    launched: false,
    message: 'locked',
    blocker: 'locked',
  }))
  await first.follow(status, 'owner')
  const expired = new DeviceDeployJobs(store)
  const launch = vi.fn<() => Promise<typeof launched>>(async () => launched)
  const recover = { ...input, action: 'launch-installed' as const }
  expect(() => expired.start(recover, 'other', undefined, 'mac', launch)).toThrow('Confirm')
  expect(() =>
    expired.start({ ...recover, buildNumber: 7 }, 'owner', undefined, 'mac', launch),
  ).toThrow('different')
  const open = () => expired.start(recover, 'owner', undefined, 'mac', launch)
  open()
  open()
  await expect(expired.follow(status, 'owner')).resolves.toMatchObject(launched)
  expect(open()).toMatchObject(launched)
  expect(launch).toHaveBeenCalledOnce()
})
