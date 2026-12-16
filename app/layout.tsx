import type { Metadata, Viewport } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import localFont from 'next/font/local';
import { ThemeProvider } from '@/components/theme-provider';
import { PwaRegister } from '@/components/pwa/pwa-register';
import './globals.css';

// Newsreader is self-hosted (from @fontsource/newsreader, OFL) because the
// next/font/google loader in Next 14 fails to parse current Google Fonts URLs.
const newsreader = localFont({
  src: [
    { path: './fonts/newsreader-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './fonts/newsreader-latin-400-italic.woff2', weight: '400', style: 'italic' },
    { path: './fonts/newsreader-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './fonts/newsreader-latin-500-italic.woff2', weight: '500', style: 'italic' },
    { path: './fonts/newsreader-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { path: './fonts/newsreader-latin-600-italic.woff2', weight: '600', style: 'italic' },
  ],
  variable: '--font-newsreader',
  display: 'swap',
  adjustFontFallback: false,
});

export const viewport: Viewport = {
  themeColor: '#7A5675',
};

export const metadata: Metadata = {
  title: 'Santer Workspace',
  description: 'Santer Workspace — Creative Studio Operations & Finance Portal',
  appleWebApp: {
    capable: true,
    title: 'Santer Workspace',
    statusBarStyle: 'default',
  },
  icons: {
    icon: '/favicon.svg',
    shortcut: '/favicon.svg',
    apple: '/icons/icon-192.png',
  },
};

const THEME_INIT_SCRIPT = `
(function() {
  try {
    var t = localStorage.getItem('sw_theme');
    if (t === 'dark') {
      document.documentElement.classList.add('dark');
      document.documentElement.style.colorScheme = 'dark';
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.style.colorScheme = 'light';
    }
  } catch (e) {}
})();
`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${GeistSans.variable} ${GeistMono.variable} ${newsreader.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="bg-[var(--surface-canvas)] font-sans text-[13px] tracking-[-0.01em] text-[var(--ink-primary)] antialiased selection:bg-[#3843D0]/15 selection:text-[#3843D0]">
        <PwaRegister />
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
