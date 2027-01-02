import type { InterfaceValues } from '../interface-language'

/** Passed in by the caller, so these helpers stay free of React and can still be translated. */
export type DirectorText = (text: string, values?: InterfaceValues) => string
