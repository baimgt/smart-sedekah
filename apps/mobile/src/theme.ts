import { Platform } from 'react-native';

export const MOBILE_API_BASE = (
  process.env.EXPO_PUBLIC_API_URL?.trim() || 'https://si.ibrahimabdullah.biz.id/v1'
).replace(/\/$/, '');

export const MOBILE_API_ORIGIN = MOBILE_API_BASE.replace(/\/v1\/?$/, '');

export function resolveMobileAssetUrl(relativePath: string): string {
  if (!relativePath) return '';
  if (
    relativePath.startsWith('http://') ||
    relativePath.startsWith('https://') ||
    relativePath.startsWith('data:')
  ) {
    return relativePath;
  }
  return `${MOBILE_API_ORIGIN}${relativePath.startsWith('/') ? '' : '/'}${relativePath}`;
}

export const mobileTheme = {
  bg: '#eef5f4',
  surface: 'rgba(255, 255, 255, 0.94)',
  surfaceSolid: '#ffffff',
  surfaceSubtle: '#f1f5f9',
  primary: '#0b6e4f',
  primaryHover: '#08553d',
  primaryDeep: '#053e2f',
  teal: '#0f766e',
  mintBg: '#ecfdf5',
  mintBorder: '#a7f3d0',
  text: '#0f172a',
  textSecondary: '#334155',
  textMuted: '#64748b',
  border: '#e2e8f0',
  borderStrong: '#cbd5e1',
  glassBg: 'rgba(255, 255, 255, 0.9)',
  glassBorder: 'rgba(255, 255, 255, 0.98)',
  successBg: '#d1fae5',
  successText: '#065f46',
  warningBg: '#fef3c7',
  warningText: '#92400e',
  dangerBg: '#fee2e2',
  dangerText: '#991b1b',
  infoBg: '#dbeafe',
  infoText: '#1e40af',
  cardShadow: Platform.select({
    ios: {
      shadowColor: '#064e3b',
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: 0.1,
      shadowRadius: 20,
    },
    android: {
      elevation: 4,
    },
    default: {},
  }),
  dockShadow: Platform.select({
    ios: {
      shadowColor: '#064e3b',
      shadowOffset: { width: 0, height: 12 },
      shadowOpacity: 0.18,
      shadowRadius: 24,
    },
    android: {
      elevation: 10,
    },
    default: {},
  }),
} as const;
