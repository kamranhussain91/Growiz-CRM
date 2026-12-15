/** @type {import('next').NextConfig} */
const nextConfig = {
  images: { deviceSizes: [360, 390, 640, 768, 1024, 1280, 1600, 1920] },
  serverExternalPackages: ['@libsql/client'],
  async headers() {
    if (process.env.NODE_ENV !== 'production') return []
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Strict-Transport-Security', value: 'max-age=63072000' },
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        { key: 'Content-Security-Policy', value: "base-uri 'self'; object-src 'none'; frame-ancestors 'self'" },
        { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
        { key: 'Content-Security-Policy-Report-Only', value: "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; img-src 'self' data: https:; media-src 'self' https: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; connect-src 'self' https://*.public.blob.vercel-storage.com https://vercel.com; script-src 'self' 'unsafe-inline' 'unsafe-eval'; form-action 'self'" },
      ],
    }]
  },
}

export default nextConfig
