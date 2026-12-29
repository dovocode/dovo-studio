export function shouldNotify(kind: string, skipFinished: boolean, paused: boolean) {
  return !paused && !(skipFinished && kind === 'done')
}
