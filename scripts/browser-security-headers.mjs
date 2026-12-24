export const browserSecurityHeaders = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' https://accounts.google.com https://apis.google.com https://www.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://accounts.google.com https://www.gstatic.com",
    "img-src 'self' https: data: blob:",
    "font-src 'self' data:",
    "media-src 'self' https: blob: data:",
    "connect-src 'self' https: wss:",
    "frame-src 'self' blob: https://accounts.google.com https://apis.google.com https://calendar.google.com https://docs.google.com https://drive.google.com https://*.googleusercontent.com https://www.youtube-nocookie.com https://rutube.ru https://embed.figma.com https://open.spotify.com https://onedrive.live.com https://player.vimeo.com https://codepen.io https://miro.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; '),
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'X-Robots-Tag': 'noindex, nofollow',
}

export const widgetFramePath = '/html-widget-frame.html'
export const appSecurityPath = '/((?!html-widget-frame\\.html$).*)'
// Unlike the application, the isolated widget document allows inline script.
export const widgetSecurityPolicy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src about:; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
export const widgetSecurityHeaders = {
  ...browserSecurityHeaders,
  'Content-Security-Policy': widgetSecurityPolicy + "; frame-ancestors 'self'; sandbox allow-scripts",
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'no-referrer',
  'X-DNS-Prefetch-Control': 'off',
}
