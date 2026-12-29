import {
  isFastServiceTier,
  modelCatalogChoices,
  modelServiceTiers,
  type ModelCatalog,
} from '@dovo/protocol'

/** Models that offer a Fast tier. Empty when the computer's managed policy blocks Fast mode. */
export function fastModels(catalog: ModelCatalog | null): { id: string; name: string }[] {
  return modelCatalogChoices(catalog?.models ?? [])
    .filter(({ id }) => modelServiceTiers(catalog, id).some((tier) => isFastServiceTier(tier.id)))
    .map(({ id, name }) => ({ id, name }))
}
