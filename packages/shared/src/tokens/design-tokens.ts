/**
 * Token desain lintas kanal (Next.js Pengguna, Next.js Admin, React Native)
 * Dirancang untuk memenuhi kontras teks biasa WCAG 2.2 AA (>= 4,5:1).
 */
export const designTokens = {
  colors: {
    // Primary emerald: #0B6E4F di atas #FFFFFF memiliki rasio kontras ~6.13:1 (AA Pass)
    primary: '#0B6E4F',
    primaryHover: '#08553D',
    primaryLight: '#E6F4EF',
    // Accent slate/teal untuk fokus keyboard yang jelas (WCAG 2.2 Focus Appearance)
    focusRing: '#1D4ED8',
    background: '#F8FAFC',
    surface: '#FFFFFF',
    surfaceSubtle: '#F1F5F9',
    border: '#CBD5E1',
    borderStrong: '#64748B',
    // Teks utama (#0F172A di atas #FFFFFF = 17.8:1), sekunder (#475569 di atas #FFFFFF = 7.58:1)
    textPrimary: '#0F172A',
    textSecondary: '#475569',
    textInverse: '#FFFFFF',
    // Status semantik dengan kontras >= 4.5:1
    successText: '#065F46',
    successBg: '#D1FAE5',
    warningText: '#92400E',
    warningBg: '#FEF3C7',
    dangerText: '#991B1B',
    dangerBg: '#FEE2E2',
    infoText: '#1E40AF',
    infoBg: '#DBEAFE',
    // Aksen khusus dasbor Admin (#0F766E di atas #FFFFFF = 5.47:1 AA Pass)
    adminSidebarBg: '#0F172A',
    adminSidebarText: '#F8FAFC',
    adminSidebarMuted: '#CBD5E1',
    adminAccent: '#0F766E',
  },
  spacing: {
    xs: 4,
    sm: 8,
    md: 16,
    lg: 24,
    xl: 32,
    xxl: 48,
  },
  radius: {
    sm: 6,
    md: 10,
    lg: 14,
    full: 9999,
  },
  typography: {
    fontFamilySans:
      "'Plus Jakarta Sans', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    fontFamilyMono:
      "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    sizeXs: 12,
    sizeSm: 14,
    sizeMd: 16,
    sizeLg: 20,
    sizeXl: 26,
    size2xl: 32,
  },
  userNavItems: [
    { key: 'home', label: 'Beranda', href: '/' },
    { key: 'explore', label: 'Jelajahi', href: '/jelajahi' },
    { key: 'my-campaigns', label: 'Kampanye Saya', href: '/kampanye-saya' },
    { key: 'account', label: 'Akun', href: '/akun' },
  ],
} as const;
