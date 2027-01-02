import { useEffect, useState } from 'react'
import { Schema } from 'effect'
import { mutableStruct } from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Toggle,
} from '@dovo/studio-ui'
import {
  listCaptainPeers,
  setCaptainPeerGrant,
  type CaptainPeerInfo,
} from '../captains/captain-actions'
import { taskActionClient } from '../list/task-row-actions'
import { mergePeerGrants } from './peer-grants'
import { SettingToggle } from './settings-parts'
import { saveDirectorSettings, type DirectorAction } from './use-director-action'
import type { useDirectorCrew } from './use-director-crew'

const NONE = '__none__'

const missionsSchema = mutableStruct({
  programs: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.optional(Schema.String),
      charter: Schema.optional(Schema.Struct({ paused: Schema.optional(Schema.Boolean) })),
    }),
  ),
})
type Mission = (typeof missionsSchema.Type)['programs'][number]

/** When the Director wakes, what bounds it, and which computers it may reach on its own. */
export function DirectorAccess({
  task,
  disabled,
  crew: { active, sources },
  action,
}: {
  task: Task
  disabled: boolean
  crew: ReturnType<typeof useDirectorCrew>
  action: DirectorAction
}) {
  const uiText = useInterfaceText()
  const { busy, run, store } = action
  const [missions, setMissions] = useState<readonly Mission[]>()
  const [peers, setPeers] = useState<readonly CaptainPeerInfo[]>()
  const online = active?.online === true
  const several = sources.length > 1
  useEffect(() => {
    if (!online || !active) return
    let current = true
    const client = taskActionClient(store, active)
    // Older computers have neither list. The settings that need them then stay hidden.
    void client
      .request('/api/missions', undefined, missionsSchema, 'GET')
      .then(({ programs }) => current && setMissions(programs))
      .catch(() => undefined)
    void listCaptainPeers(client)
      .then((result) => current && setPeers(result.peers))
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [online, active?.runtimeId])

  const save = (patch: { wake?: 'manual' | 'on-finish'; missionProgramId?: string | null }) =>
    void saveDirectorSettings(action, 'access', task, patch)
  const grant = (peer: CaptainPeerInfo) =>
    void run(`peer:${peer.runtimeId}`, async (client) => {
      const profile = store.runtimeRegistry.profiles.find(
        (entry) => entry.connection.runtimeId === peer.runtimeId || entry.id === peer.runtimeId,
      )
      const result = await setCaptainPeerGrant(client, {
        runtimeId: peer.runtimeId,
        grant: peer.durable ? 'revoke' : 'enable',
        ...(!peer.durable && profile
          ? {
              peer: {
                runtimeId: peer.runtimeId,
                name: profile.name || peer.name,
                address: profile.connection.address,
                token: profile.connection.token,
                ...(profile.connection.alternateAddresses?.length
                  ? { alternateAddresses: [...profile.connection.alternateAddresses] }
                  : {}),
              },
            }
          : {}),
      })
      setPeers((known = []) => mergePeerGrants(known, result.peers))
    })
  const mission = task.captain?.missionProgramId

  return (
    <div className="space-y-3">
      <SettingToggle
        label={uiText('Wake on watched finish')}
        description={uiText('Automatically wake this Director when a watched thread finishes.')}
        checked={task.captain?.wake === 'on-finish'}
        disabled={disabled || Boolean(busy)}
        onChange={(checked) => save({ wake: checked ? 'on-finish' : 'manual' })}
      />
      {(missions?.length || mission) && (
        <div className="space-y-1">
          <p className="font-medium text-foreground">{uiText('Mission guardrail')}</p>
          <Select
            value={mission ?? NONE}
            disabled={disabled || Boolean(busy)}
            onValueChange={(value) => save({ missionProgramId: value === NONE ? null : value })}
          >
            <SelectTrigger aria-label={uiText('Mission guardrail')} className="h-8 w-full text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{uiText('No Mission guardrail')}</SelectItem>
              {missions?.map(({ id, title, charter }) => (
                <SelectItem key={id} value={id}>
                  {title || id}
                  {charter?.paused ? ` (${uiText('Paused')})` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {peers && (several || peers.length > 0) && (
        <div className="space-y-1.5">
          <p className="font-medium text-foreground">
            {uiText('Headless peer grants (LAN and VPN)')}
          </p>
          <p className="text-micro text-muted-foreground">
            {uiText(
              'Allow this computer to keep polling paired LAN or VPN peers when Studio is closed. Revoke any peer at any time.',
            )}
          </p>
          {!peers.length && (
            <p className="text-micro text-muted-foreground">
              {uiText('No paired peer computers available.')}
            </p>
          )}
          {peers.map((peer) => (
            <div
              key={peer.runtimeId}
              className="flex items-center justify-between gap-2 rounded border border-border-hairline px-2 py-1.5"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-foreground">{peer.name}</p>
                <p className="truncate text-micro text-muted-foreground">{peer.address}</p>
              </div>
              <Toggle
                label={uiText('Headless peer grant for {value0}', { value0: peer.name })}
                checked={peer.durable}
                disabled={disabled || Boolean(busy)}
                onChange={() => grant(peer)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
