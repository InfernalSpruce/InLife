export function GoogleProductIcon({ app, size = 17 }: { app: 'drive' | 'calendar'; size?: number }) {
  return <img className="google-product-icon" src={'/google-' + app + '.webp'} width={size} height={size} alt="" draggable={false} />
}
