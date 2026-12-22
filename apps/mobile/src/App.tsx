import React, { useEffect, useState } from 'react';
import {
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import {
  designTokens,
  formatIdrDisplay,
  IDR_QUICK_AMOUNTS,
  type DonationDetailDto,
  type UserProfileDto,
} from '@smart-sedekah/shared';
import { ExploreDonateTab } from './components/ExploreDonateTab';
import { MyCampaignsTab } from './components/MyCampaignsTab';
import { mobileCampaignApi } from './lib/campaign-api';
import { mobileAuthApi } from './lib/secure-session';

type TabKey = 'home' | 'explore' | 'my-campaigns' | 'account';
type AuthMode = 'login' | 'register' | 'verify' | 'forgot';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [user, setUser] = useState<UserProfileDto | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode>('login');

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [myDonations, setMyDonations] = useState<DonationDetailDto[]>([]);

  useEffect(() => {
    mobileAuthApi
      .me()
      .then((profile) => setUser(profile))
      .catch(() => setUser(null));
  }, []);

  useEffect(() => {
    if (activeTab === 'account' && user) {
      mobileCampaignApi
        .listMyDonations()
        .then((res) => setMyDonations(res.items))
        .catch(() => setMyDonations([]));
    }
  }, [activeTab, user]);

  const handleAuthSubmit = async () => {
    setFeedback(null);
    try {
      if (authMode === 'login') {
        const res = await mobileAuthApi.login({ email, password });
        setUser(res.user);
        setFeedback('Berhasil masuk. Token tersimpan aman di SecureStore.');
      } else if (authMode === 'register') {
        const res = await mobileAuthApi.register({
          displayName,
          email,
          password,
        });
        setFeedback(res.message);
        setOtpCode('');
        setAuthMode('verify');
      } else if (authMode === 'verify') {
        const res = await mobileAuthApi.verifyEmailOtp({
          email,
          otp: otpCode.trim(),
        });
        setUser(res.user);
        setFeedback('Email terverifikasi via OTP dan sesi aktif di SecureStore.');
      } else {
        const res = await mobileAuthApi.forgotPassword(email);
        setFeedback(res.message);
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Terjadi kesalahan');
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Text style={styles.brand}>Smart Sedekah</Text>
        <Text style={styles.subtitle}>Donasi Terverifikasi &amp; Transparan</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {activeTab === 'home' && (
          <View style={styles.card}>
            <Text style={styles.heading}>Sedekah Terverifikasi</Text>
            <Text style={styles.body}>
              Pilih kampanye yang telah diperiksa, samarkan nama sebagai Hamba Allah,
              dan pantau penyaluran dana dari Android, iOS, maupun web.
            </Text>
            <Text style={styles.label}>Nominal cepat (U03)</Text>
            <View style={styles.row}>
              {IDR_QUICK_AMOUNTS.map((amt) => (
                <View key={amt.toString()} style={styles.chip}>
                  <Text style={styles.chipText}>{formatIdrDisplay(amt)}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {activeTab === 'explore' && (
          <ExploreDonateTab
            user={user}
            onRequireLogin={() => setActiveTab('account')}
            onOpenHistory={() => setActiveTab('account')}
          />
        )}

        {activeTab === 'my-campaigns' && (
          <MyCampaignsTab
            user={user}
            onRequireLogin={() => setActiveTab('account')}
          />
        )}

        {activeTab === 'account' && (
          <View style={styles.card}>
            <Text style={styles.heading}>Akun Pengguna (U01)</Text>
            {feedback && <Text style={styles.feedback}>{feedback}</Text>}

            {user ? (
              <View>
                <Text style={styles.body}>
                  Masuk sebagai: {user.displayName} ({user.email})
                </Text>
                <Text style={styles.body}>
                  Status email:{' '}
                  {user.emailVerified
                    ? 'Terverifikasi'
                    : 'Menunggu Verifikasi'}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  style={styles.buttonSecondary}
                  onPress={async () => {
                    await mobileAuthApi.logout();
                    setUser(null);
                    setMyDonations([]);
                    setFeedback('Anda telah keluar.');
                  }}
                >
                  <Text style={styles.buttonSecondaryText}>Keluar</Text>
                </Pressable>

                <Text style={[styles.heading, { marginTop: 18 }]}>
                  Riwayat Donasi Saya (U05)
                </Text>
                {myDonations.length === 0 ? (
                  <Text style={styles.body}>
                    Belum ada riwayat transaksi donasi pada akun ini.
                  </Text>
                ) : (
                  myDonations.map((d) => (
                    <View
                      key={d.id}
                      style={{
                        borderWidth: 1,
                        borderColor: designTokens.colors.border,
                        borderRadius: 10,
                        padding: 10,
                        marginBottom: 8,
                      }}
                    >
                      <Text style={styles.label}>{d.campaignTitle}</Text>
                      <Text style={styles.body}>
                        {d.orderId} • {formatIdrDisplay(d.grossIdr)} •{' '}
                        {d.status === 'PENDING'
                          ? 'Menunggu konfirmasi'
                          : d.status}
                        {d.receiptNumber ? ` • Bukti: ${d.receiptNumber}` : ''}
                      </Text>
                    </View>
                  ))
                )}
              </View>
            ) : (
              <View>
                <View style={styles.row}>
                  {(['login', 'register', 'verify', 'forgot'] as const).map((mode) => (
                    <Pressable
                      key={mode}
                      accessibilityRole="button"
                      onPress={() => setAuthMode(mode)}
                      style={[
                        styles.chip,
                        authMode === mode && styles.chipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          authMode === mode && styles.chipTextActive,
                        ]}
                      >
                        {mode === 'login'
                          ? 'Masuk'
                          : mode === 'register'
                            ? 'Daftar'
                            : mode === 'verify'
                              ? 'OTP Email'
                              : 'Lupa Sandi'}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                {authMode === 'register' && (
                  <TextInput
                    accessibilityLabel="Nama tampilan"
                    placeholder="Nama tampilan"
                    value={displayName}
                    onChangeText={setDisplayName}
                    style={styles.input}
                  />
                )}
                <TextInput
                  accessibilityLabel="Alamat email"
                  placeholder="Email"
                  autoCapitalize="none"
                  keyboardType="email-address"
                  value={email}
                  onChangeText={setEmail}
                  style={styles.input}
                />
                {(authMode === 'login' || authMode === 'register') && (
                  <TextInput
                    accessibilityLabel="Kata sandi"
                    placeholder="Kata sandi"
                    secureTextEntry
                    value={password}
                    onChangeText={setPassword}
                    style={styles.input}
                  />
                )}
                {authMode === 'verify' && (
                  <TextInput
                    accessibilityLabel="Kode OTP 6 digit"
                    placeholder="Kode OTP 6 digit dari Resend"
                    keyboardType="number-pad"
                    maxLength={6}
                    value={otpCode}
                    onChangeText={(t) => setOtpCode(t.replace(/[^0-9]/g, ''))}
                    style={styles.input}
                  />
                )}
                <Pressable
                  accessibilityRole="button"
                  style={styles.buttonPrimary}
                  onPress={handleAuthSubmit}
                >
                  <Text style={styles.buttonPrimaryText}>
                    {authMode === 'login'
                      ? 'Masuk'
                      : authMode === 'register'
                        ? 'Daftar & Kirim OTP'
                        : authMode === 'verify'
                          ? 'Verifikasi OTP'
                          : 'Kirim Tautan 15 Menit'}
                  </Text>
                </Pressable>
                {authMode === 'verify' && (
                  <Pressable
                    accessibilityRole="button"
                    style={styles.buttonSecondary}
                    onPress={async () => {
                      try {
                        const res = await mobileAuthApi.resendVerification(email);
                        setFeedback(res.message);
                      } catch (err) {
                        setFeedback(
                          err instanceof Error ? err.message : 'Gagal kirim ulang OTP',
                        );
                      }
                    }}
                  >
                    <Text style={styles.buttonSecondaryText}>
                      Kirim Ulang Kode OTP
                    </Text>
                  </Pressable>
                )}
              </View>
            )}
          </View>
        )}
      </ScrollView>

      <View style={styles.tabBar} accessibilityRole="tablist">
        {designTokens.userNavItems.map((tab) => {
          const isSelected = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: isSelected }}
              style={styles.tabItem}
              onPress={() => setActiveTab(tab.key)}
            >
              <Text
                style={[styles.tabLabel, isSelected && styles.tabLabelActive]}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: designTokens.colors.background,
  },
  header: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    backgroundColor: designTokens.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: designTokens.colors.border,
  },
  brand: {
    fontSize: 20,
    fontWeight: '700',
    color: designTokens.colors.primary,
  },
  subtitle: {
    fontSize: 13,
    color: designTokens.colors.textSecondary,
  },
  content: {
    padding: 16,
  },
  card: {
    backgroundColor: designTokens.colors.surface,
    borderRadius: designTokens.radius.lg,
    borderWidth: 1,
    borderColor: designTokens.colors.border,
    padding: 18,
  },
  heading: {
    fontSize: 18,
    fontWeight: '700',
    color: designTokens.colors.textPrimary,
    marginBottom: 8,
  },
  body: {
    fontSize: 15,
    color: designTokens.colors.textSecondary,
    marginBottom: 12,
    lineHeight: 22,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: designTokens.colors.textPrimary,
    marginBottom: 8,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: designTokens.colors.border,
    backgroundColor: designTokens.colors.surface,
  },
  chipActive: {
    backgroundColor: designTokens.colors.primary,
    borderColor: designTokens.colors.primary,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
    color: designTokens.colors.textPrimary,
  },
  chipTextActive: {
    color: designTokens.colors.textInverse,
  },
  input: {
    borderWidth: 1,
    borderColor: designTokens.colors.borderStrong,
    borderRadius: designTokens.radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    marginBottom: 12,
    backgroundColor: designTokens.colors.surface,
    color: designTokens.colors.textPrimary,
  },
  buttonPrimary: {
    backgroundColor: designTokens.colors.primary,
    paddingVertical: 12,
    borderRadius: designTokens.radius.md,
    alignItems: 'center',
  },
  buttonPrimaryText: {
    color: designTokens.colors.textInverse,
    fontWeight: '700',
    fontSize: 15,
  },
  buttonSecondary: {
    borderWidth: 1,
    borderColor: designTokens.colors.border,
    paddingVertical: 12,
    borderRadius: designTokens.radius.md,
    alignItems: 'center',
    marginTop: 8,
  },
  buttonSecondaryText: {
    color: designTokens.colors.textPrimary,
    fontWeight: '600',
  },
  feedback: {
    backgroundColor: designTokens.colors.infoBg,
    color: designTokens.colors.infoText,
    padding: 10,
    borderRadius: 8,
    marginBottom: 12,
    fontSize: 13,
  },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: designTokens.colors.border,
    backgroundColor: designTokens.colors.surface,
    paddingVertical: 10,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 4,
  },
  tabLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: designTokens.colors.textSecondary,
  },
  tabLabelActive: {
    color: designTokens.colors.primary,
    fontWeight: '700',
  },
});
