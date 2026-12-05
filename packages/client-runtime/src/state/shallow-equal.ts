/** Compare selected records field by field with Object.is, for action and identity slices. */
export function sameShallowFields<A extends object>(previous: A, next: A) {
  const keys = Object.keys(next) as (keyof A)[]
  return (
    Object.keys(previous).length === keys.length &&
    keys.every((key) => Object.is(previous[key], next[key]))
  )
}
