import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useId, useState } from 'react'
import { useConfirmation, useSharingPeople, type SharingPeople } from '@dovo/studio-core'
import type { AccountClient, PeopleAction } from '@dovo/protocol'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'

export function SharingPeoplePanel({ client }: { client: AccountClient }) {
  const people = useSharingPeople(client)
  return (
    <SharingPeopleManager people={people} userId={client.snapshot().directory?.user.id ?? ''} />
  )
}

export function SharingPeopleManager({
  people,
  userId,
}: {
  people: SharingPeople
  userId: string
}) {
  const uiText = useInterfaceText()

  const friendListId = useId()
  const [friend, setFriend] = useState(''),
    [name, setName] = useState(''),
    [invite, setInvite] = useState<Record<string, string>>({})
  const confirm = useConfirmation(userId)
  const confirmChange = async (title: string, description: string, action: PeopleAction) => {
    if (await confirm({ title, description, confirmLabel: uiText('Confirm'), destructive: true })) {
      await people.run(action)
    }
  }
  const run = (action: PeopleAction) => {
    void people.run(action)
  }
  return (
    <div className="space-y-4 text-sm" aria-label={uiText('Friends and organisations')}>
      <p className="text-xs text-muted-foreground">
        {uiText(
          'Add friends once, then choose them when sharing. Organisations let you share with everyone in a group. These permissions never grant access to your computers.',
        )}
      </p>
      <p className="break-all text-xs text-muted-foreground">
        Your sharing ID: <span className="select-all">{userId}</span>
      </p>
      {people.error && (
        <p role="alert" className="text-destructive">
          {people.error}
        </p>
      )}
      <section className="space-y-3" aria-label={uiText('Friends')}>
        <h3 className="font-medium">{uiText('Friends')}</h3>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void people.run({ action: 'requestFriend', userId: friend.trim() }).then((ok) => {
              if (ok) setFriend('')
            })
          }}
        >
          <Input
            aria-label={uiText('Friend sharing ID')}
            placeholder={uiText('Friend’s sharing ID')}
            value={friend}
            maxLength={500}
            onChange={(event) => setFriend(event.target.value)}
            className="min-w-0 flex-1"
          />
          <Button disabled={people.busy || !friend.trim()}>{uiText('Add friend')}</Button>
        </form>
        {people.directory?.friends.length === 0 && (
          <p className="text-xs text-muted-foreground">
            {uiText('No friends yet. They’ll receive your request in Studio.')}
          </p>
        )}
        {people.directory?.friends.map((person) => (
          <div key={person.id} className="space-y-2 rounded-lg border p-3">
            <p className="break-words font-medium">{person.name}</p>
            <p className="break-all text-xs text-muted-foreground">
              {person.id} ·{' '}
              {person.status === 'accepted'
                ? uiText('Friend')
                : person.status === 'incoming'
                  ? uiText('Wants to add you')
                  : uiText('Request sent')}
            </p>
            <div className="flex flex-wrap gap-2">
              {person.status === 'incoming' && (
                <Button
                  size="sm"
                  disabled={people.busy}
                  onClick={() => run({ action: 'acceptFriend', userId: person.id })}
                >
                  {uiText('Accept friend')}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={people.busy}
                onClick={() =>
                  void confirmChange(
                    person.status === 'accepted'
                      ? uiText('Remove friend')
                      : uiText('Remove this friend request?'),
                    person.status === 'accepted'
                      ? `Remove ${person.name} as a friend? Existing shared invitations keep working until you remove their access.`
                      : person.name,
                    { action: 'removeFriend', userId: person.id },
                  )
                }
              >
                {person.status === 'accepted'
                  ? uiText('Remove friend')
                  : person.status === 'incoming'
                    ? uiText('Decline')
                    : uiText('Cancel request')}
              </Button>
            </div>
          </div>
        ))}
      </section>
      <section className="space-y-3 border-t pt-4" aria-label={uiText('Organisations')}>
        <h3 className="font-medium">{uiText('Organisations')}</h3>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void people.run({ action: 'createOrganization', name: name.trim() }).then((ok) => {
              if (ok) setName('')
            })
          }}
        >
          <Input
            aria-label={uiText('Organisation name')}
            placeholder={uiText('Organisation name')}
            value={name}
            maxLength={100}
            onChange={(event) => setName(event.target.value)}
            className="min-w-0 flex-1"
          />
          <Button disabled={people.busy || !name.trim()}>Create</Button>
        </form>
        {people.directory?.organizations.length === 0 && (
          <p className="text-xs text-muted-foreground">
            {uiText('Create an organisation and invite people to join.')}
          </p>
        )}
        {people.directory?.organizations.map((org) => (
          <div
            key={org.id}
            className="space-y-3 rounded-lg border p-3"
            aria-label={`Organisation ${org.name}`}
          >
            <p className="font-medium">
              {org.name}{' '}
              <span className="text-xs text-muted-foreground">
                ·{' '}
                {org.status === 'invited'
                  ? uiText('Invitation')
                  : org.ownerId === userId
                    ? uiText('Owner')
                    : uiText('Member')}
              </span>
            </p>
            {org.status === 'invited' ? (
              <div className="flex gap-2">
                <Button
                  disabled={people.busy}
                  onClick={() => run({ action: 'acceptOrganization', organizationId: org.id })}
                >
                  {uiText('Join organisation')}
                </Button>
                <Button
                  variant="ghost"
                  disabled={people.busy}
                  onClick={() => run({ action: 'removeMember', organizationId: org.id, userId })}
                >
                  {uiText('Decline')}
                </Button>
              </div>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  {uiText(
                    'Members can open organisation sharing links. New members gain access; leaving or removal stops access. Downloaded copies cannot be recalled.',
                  )}
                </p>
                {org.members.map((member) => (
                  <div key={member.id} className="flex items-center justify-between gap-2">
                    <p className="min-w-0 break-words">
                      {member.name}{' '}
                      <span className="text-xs text-muted-foreground">
                        ·{' '}
                        {member.id === org.ownerId
                          ? uiText('Owner')
                          : member.status === 'invited'
                            ? uiText('Invited')
                            : uiText('Member')}
                      </span>
                    </p>
                    {org.ownerId === userId && member.id !== userId && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={people.busy}
                        onClick={() =>
                          void confirmChange(
                            uiText('Remove member'),
                            `Remove ${member.name} from ${org.name}? Their organisation sharing links will stop working.`,
                            { action: 'removeMember', organizationId: org.id, userId: member.id },
                          )
                        }
                      >
                        Remove member
                      </Button>
                    )}
                  </div>
                ))}
                {org.ownerId === userId && (
                  <form
                    className="flex gap-2"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void people
                        .run({
                          action: 'inviteMember',
                          organizationId: org.id,
                          userId: invite[org.id]?.trim() ?? '',
                        })
                        .then((ok) => {
                          if (ok) setInvite((previous) => ({ ...previous, [org.id]: '' }))
                        })
                    }}
                  >
                    <Input
                      aria-label={`Invite to ${org.name}`}
                      placeholder={uiText('Sharing ID')}
                      value={invite[org.id] ?? ''}
                      maxLength={500}
                      onChange={(event) =>
                        setInvite((previous) => ({ ...previous, [org.id]: event.target.value }))
                      }
                      list={friendListId}
                      className="min-w-0 flex-1"
                    />
                    <Button disabled={people.busy || !invite[org.id]?.trim()}>Invite</Button>
                  </form>
                )}
                <Button
                  variant="ghost"
                  disabled={people.busy}
                  onClick={() =>
                    void confirmChange(
                      org.ownerId === userId
                        ? uiText('Delete organisation')
                        : uiText('Leave organisation'),
                      org.ownerId === userId
                        ? `Delete ${org.name}? All organisation sharing links will stop working. Threads, artifacts and personal invitations remain.`
                        : `Leave ${org.name}? You will lose access through its sharing links.`,
                      org.ownerId === userId
                        ? { action: 'deleteOrganization', organizationId: org.id }
                        : { action: 'removeMember', organizationId: org.id, userId },
                    )
                  }
                >
                  {org.ownerId === userId
                    ? uiText('Delete organisation')
                    : uiText('Leave organisation')}
                </Button>
              </>
            )}
          </div>
        ))}
      </section>
      <datalist id={friendListId}>
        {people.directory?.friends
          .filter((friend) => friend.status === 'accepted')
          .map((friend) => (
            <option key={friend.id} value={friend.id}>
              {friend.name}
            </option>
          ))}
      </datalist>
      <Button
        size="sm"
        variant="ghost"
        className="h-auto max-w-full whitespace-normal text-ink-primary"
        disabled={people.busy}
        onClick={() => void people.run()}
      >
        {people.busy ? uiText('Updating…') : uiText('Refresh friends and organisations')}
      </Button>
    </div>
  )
}
