import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import { cookies } from 'next/headers'
import { Inter } from 'next/font/google'

const inter = Inter({ subsets: ['latin'], weight: ['400', '500', '600', '700', '800'], display: 'swap', variable: '--growiz-inter' })
import { isThemeChoice, themeBootstrap, themeKey } from '@/public/growiz-theme.mjs'
import '../public/growiz-loading.css'
import './globals.css'

export const metadata: Metadata = {
  title: 'Growiz Media CRM | Client & Team Workspace',
  description: 'Manage client delivery, team access, meetings, invoices, payments, and workspace notifications in one secure Growiz Media CRM.',
  applicationName: 'Growiz Media CRM',
  icons: {
    icon: [{ url: '/growiz-favicon.png', type: 'image/png', sizes: '512x512' }],
    shortcut: '/growiz-favicon.png',
    apple: '/growiz-favicon.png',
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F7F7FA' },
    { media: '(prefers-color-scheme: dark)', color: '#100F15' }
  ],
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const saved = (await cookies()).get(themeKey)?.value
  const choice = isThemeChoice(saved) ? saved : undefined
  const resolved = choice === 'light' || choice === 'dark' ? choice : undefined
  return (
    <html lang="en" className={`${inter.variable} bg-background${resolved ? ` ${resolved}` : ''}`} data-theme={resolved} data-theme-preference={choice} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeBootstrap }} /></head>
      <body className="font-sans antialiased">
        {children}
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
