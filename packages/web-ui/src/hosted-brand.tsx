export function HostedBrand({ product }: { product: 'Auth' | 'Connect' | 'Artifacts' | 'Share' }) {
  const home = product === 'Auth' || product === 'Artifacts'
  return (
    <a
      className="brand"
      href={home ? '/' : 'https://dovo.studio'}
      aria-label={product === 'Artifacts' ? 'Dovo Artifacts home' : undefined}
      rel={home ? undefined : 'noreferrer'}
    >
      Dovo Studio
      <span className="brand-divider" aria-hidden="true">
        /
      </span>
      <span className="brand-product">{product}</span>
    </a>
  )
}
