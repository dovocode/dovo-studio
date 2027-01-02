import { createMailbox, useMailbox } from './mailbox'

const questions = createMailbox<string>()

/** Adds text to the Director's draft once its composer is ready. An existing draft stays. */
export const askDirector = questions.send

export function useAskedDirector(directorId: string) {
  useMailbox(questions, directorId, (text) => {
    window.dispatchEvent(
      new CustomEvent('dovo:append-draft', { detail: { taskId: directorId, text } }),
    )
    window.dispatchEvent(new CustomEvent('dovo:focus-composer', { detail: directorId }))
  })
}
