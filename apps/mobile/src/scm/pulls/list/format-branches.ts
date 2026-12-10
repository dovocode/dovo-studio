/** Strip redundant owner prefixes when both refs belong to the same owner or repository. */
export function formatPullBranches(
  head: string,
  base: string,
  repositoryName: string,
): { head: string; base: string } {
  const splitRef = (ref: string) => {
    const index = ref.indexOf(':')
    return index > 0 ? { owner: ref.slice(0, index), branch: ref.slice(index + 1) } : null
  }
  const headParts = splitRef(head)
  const baseParts = splitRef(base)
  const slashIndex = repositoryName.indexOf('/')
  const repoOwner = slashIndex > 0 ? repositoryName.slice(0, slashIndex) : ''
  const sameOwner = !!headParts && !!baseParts && headParts.owner === baseParts.owner
  return {
    head:
      headParts && (sameOwner || (repoOwner && headParts.owner === repoOwner))
        ? headParts.branch
        : head,
    base:
      baseParts && (sameOwner || (repoOwner && baseParts.owner === repoOwner))
        ? baseParts.branch
        : base,
  }
}
