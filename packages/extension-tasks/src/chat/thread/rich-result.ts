import { artifactReferences, hasToolImages } from '@dovo/protocol'
import { soundClips } from './sound-clips'

/** Artifacts, images and sound clips stay visible while the work of a turn is folded. */
export const hasRichResult = ({ payload }: { payload: string }) =>
  artifactReferences(payload).length > 0 || hasToolImages(payload) || soundClips(payload).length > 0
