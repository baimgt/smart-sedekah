import * as SecureStore from 'expo-secure-store';
import type {
  ApiErrorResponse,
  RegisterResponseDto,
  UserAuthResponseDto,
  UserProfileDto,
  VerifyEmailResponseDto,
} from '@smart-sedekah/shared';

import { MOBILE_API_BASE } from '../theme';

const ACCESS_KEY = 'smart_sedekah_access_token';
const REFRESH_KEY = 'smart_sedekah_refresh_token';

const API_BASE = MOBILE_API_BASE;

export async function saveMobileTokens(
  accessToken: string,
  refreshToken: string,
): Promise<void> {
  await SecureStore.setItemAsync(ACCESS_KEY, accessToken);
  await SecureStore.setItemAsync(REFRESH_KEY, refreshToken);
}

export async function getAccessToken(): Promise<string | null> {
  return SecureStore.getItemAsync(ACCESS_KEY);
}

export async function getRefreshToken(): Promise<string | null> {
  return SecureStore.getItemAsync(REFRESH_KEY);
}

export async function clearMobileTokens(): Promise<void> {
  await SecureStore.deleteItemAsync(ACCESS_KEY);
  await SecureStore.deleteItemAsync(REFRESH_KEY);
}

async function mobileRequest<T>(
  path: string,
  options: RequestInit = {},
  withAuth = false,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Client-Platform': 'mobile',
    ...((options.headers as Record<string, string>) || {}),
  };

  if (withAuth) {
    const token = await getAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as T | ApiErrorResponse;
  if (!res.ok) {
    throw new Error((data as ApiErrorResponse).message || 'Permintaan gagal');
  }
  return data as T;
}

export const mobileAuthApi = {
  register: (payload: {
    displayName: string;
    email: string;
    password: string;
  }) =>
    mobileRequest<RegisterResponseDto>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  verifyEmailOtp: async (payload: { email: string; otp: string }) => {
    const res = await mobileRequest<VerifyEmailResponseDto>(
      '/auth/verify-email',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
    if (res.accessToken && res.refreshToken) {
      await saveMobileTokens(res.accessToken, res.refreshToken);
    }
    return res;
  },
  resendVerification: (email: string) =>
    mobileRequest<{ message: string }>('/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  login: async (payload: { email: string; password: string }) => {
    const res = await mobileRequest<UserAuthResponseDto>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.accessToken && res.refreshToken) {
      await saveMobileTokens(res.accessToken, res.refreshToken);
    }
    return res;
  },
  forgotPassword: (email: string) =>
    mobileRequest<{ message: string }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  me: () => mobileRequest<UserProfileDto>('/auth/me', {}, true),
  updateProfile: (payload: {
    displayName?: string;
    avatarUrl?: string | null;
  }) =>
    mobileRequest<UserProfileDto>(
      '/auth/me',
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
      true,
    ),
  uploadAvatar: async (params: {
    uri: string;
    fileName: string;
    mimeType: string;
  }): Promise<UserProfileDto> => {
    const fileRes = await fetch(params.uri);
    const blob = await fileRes.blob();
    const token = await getAccessToken();

    const res = await fetch(`${API_BASE}/auth/me/avatar`, {
      method: 'POST',
      headers: {
        'Content-Type': params.mimeType,
        'X-Client-Platform': 'mobile',
        'X-File-Name': encodeURIComponent(params.fileName),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: blob,
    });
    const data = (await res.json().catch(() => ({}))) as
      | UserProfileDto
      | ApiErrorResponse;
    if (!res.ok) {
      throw new Error(
        (data as ApiErrorResponse).message || 'Gagal mengunggah foto profil',
      );
    }
    return data as UserProfileDto;
  },
  logout: async () => {
    const refreshToken = await getRefreshToken();
    await mobileRequest(
      '/auth/logout',
      {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      },
      true,
    ).catch(() => undefined);
    await clearMobileTokens();
  },
};
