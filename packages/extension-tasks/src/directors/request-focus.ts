import type { DirectorCrewRefInput } from '@dovo/protocol'
import { createMailbox, useMailbox } from './mailbox'

const threads = createMailbox<DirectorCrewRefInput>()

/** Shows the request of one thread in the deck above the Director's composer. */
export const focusDirectorRequest = threads.send

export function useRequestFocus(
  directorId: string,
  onFocus: (thread: DirectorCrewRefInput) => void,
) {
  useMailbox(threads, directorId, onFocus)
}
