import type { ForgeConnection } from '@dovo/studio-core'

export type BitbucketDeployment = NonNullable<ForgeConnection['deployment']>
type Credential = ForgeConnection['credential']

export const bitbucketCloudUrl = 'https://api.bitbucket.org/2.0'
const dataCenterCredentials: readonly Credential[] = ['token', 'environment', 'reference']

export const isBitbucketDataCenter = (
  connection: Pick<ForgeConnection, 'provider' | 'deployment'>,
) => connection.provider === 'bitbucket' && connection.deployment === 'datacenter'

/** Cloud has one fixed address. Data Center has its own address and only accepts access tokens. */
export function switchBitbucketDeployment(
  deployment: BitbucketDeployment,
  credential: Credential,
  saved?: Pick<ForgeConnection, 'provider' | 'deployment' | 'baseUrl' | 'username'>,
): { baseUrl: string; credential: Credential; username: string } {
  if (deployment === 'cloud')
    return {
      baseUrl: bitbucketCloudUrl,
      credential,
      username: saved?.provider === 'bitbucket' ? (saved.username ?? '') : '',
    }
  return {
    baseUrl: saved && isBitbucketDataCenter(saved) ? saved.baseUrl : '',
    credential: dataCenterCredentials.includes(credential) ? credential : 'token',
    username: '',
  }
}
