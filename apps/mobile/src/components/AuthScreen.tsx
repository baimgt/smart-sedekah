import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import type { UserProfileDto } from '@smart-sedekah/shared';
import { mobileAuthApi } from '../lib/secure-session';
import { mobileTheme } from '../theme';
import { LiquidGlassButton } from './LiquidGlassButton';

const BRAND_LOGO = require('../../assets/logo.png');

export type AuthScreenMode = 'login' | 'register' | 'verify' | 'forgot';

interface AuthScreenProps {
  initialMode: AuthScreenMode;
  onClose: () => void;
  onAuthenticated: (user: UserProfileDto, message: string) => void;
}

export function AuthScreen({
  initialMode,
  onClose,
  onAuthenticated,
}: AuthScreenProps) {
  const [mode, setMode] = useState<AuthScreenMode>(initialMode);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'danger' | 'info';
    text: string;
  } | null>(null);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(18)).current;
  const otpInputRef = useRef<TextInput>(null);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  useEffect(() => {
    fadeAnim.setValue(0);
    slideAnim.setValue(16);
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 240,
        useNativeDriver: true,
      }),
      Animated.spring(slideAnim, {
        toValue: 0,
        useNativeDriver: true,
        speed: 20,
        bounciness: 6,
      }),
    ]).start();
  }, [mode, fadeAnim, slideAnim]);

  const handleSubmit = async () => {
    setFeedback(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        const res = await mobileAuthApi.login({ email, password });
        onAuthenticated(
          res.user,
          'Berhasil masuk! Sesi tersimpan aman di perangkat Anda.',
        );
      } else if (mode === 'register') {
        const res = await mobileAuthApi.register({
          displayName,
          email,
          password,
        });
        setOtpCode('');
        setMode('verify');
        setFeedback({ type: 'info', text: res.message });
      } else if (mode === 'verify') {
        const res = await mobileAuthApi.verifyEmailOtp({
          email,
          otp: otpCode.trim(),
        });
        onAuthenticated(
          res.user,
          'Email terverifikasi via kode OTP dan akun Anda sudah aktif!',
        );
      } else {
        const res = await mobileAuthApi.forgotPassword(email);
        setFeedback({ type: 'success', text: res.message });
      }
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof Error ? err.message : 'Terjadi kesalahan.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleResendOtp = async () => {
    if (!email.trim()) {
      setFeedback({
        type: 'danger',
        text: 'Masukkan alamat email terlebih dahulu.',
      });
      return;
    }
    setResending(true);
    setFeedback(null);
    try {
      const res = await mobileAuthApi.resendVerification(email);
      setFeedback({ type: 'info', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof Error ? err.message : 'Gagal kirim ulang OTP',
      });
    } finally {
      setResending(false);
    }
  };

  const topPad =
    Platform.OS === 'android' ? (RNStatusBar.currentHeight || 0) + 10 : 8;

  const headerCopy: Record<
    AuthScreenMode,
    { badge: string; title: string; subtitle: string; icon: keyof typeof Ionicons.glyphMap }
  > = {
    login: {
      badge: 'Masuk Akun',
      title: 'Selamat Datang Kembali',
      subtitle:
        'Masuk untuk melanjutkan sedekah QRIS, melihat riwayat bukti PDF, atau mengelola kampanye Anda.',
      icon: 'log-in-outline',
    },
    register: {
      badge: 'Daftar Gratis',
      title: 'Buat Akun Smart Sedekah',
      subtitle:
        'Satu akun terpadu untuk donatur dan penggalang. Kode OTP 6 digit akan dikirim ke email Anda.',
      icon: 'person-add-outline',
    },
    verify: {
      badge: 'Verifikasi Email OTP',
      title: 'Masukkan Kode 6 Digit',
      subtitle:
        'Periksa kotak masuk atau folder spam email Anda lalu masukkan kode OTP dari Resend.',
      icon: 'mail-open-outline',
    },
    forgot: {
      badge: 'Pemulihan Sandi',
      title: 'Atur Ulang Kata Sandi',
      subtitle:
        'Kami akan mengirim tautan atur ulang sekali pakai (berlaku 15 menit) ke email Anda.',
      icon: 'key-outline',
    },
  };

  const copy = headerCopy[mode];

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingTop: topPad }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* TOP BACK BAR */}
          <View style={styles.topRow}>
            <LiquidGlassButton
              title="Kembali"
              variant="heroGlass"
              size="sm"
              leftIcon="arrow-back"
              onPress={onClose}
            />
            <View style={styles.brandChip}>
              <Image
                source={BRAND_LOGO}
                style={styles.brandChipLogo}
                resizeMode="cover"
              />
              <Text style={styles.brandChipText}>Smart Sedekah</Text>
            </View>
          </View>

          {/* HERO EDITORIAL EMERALD */}
          <Animated.View
            style={{
              opacity: fadeAnim,
              transform: [{ translateY: slideAnim }],
            }}
          >
            <View style={styles.heroHeader}>
              <View style={styles.heroIconTile}>
                <Ionicons name={copy.icon} size={24} color="#a7f3d0" />
              </View>
              <View style={styles.heroBadge}>
                <Text style={styles.heroBadgeText}>{copy.badge}</Text>
              </View>
              <Text style={styles.heroTitle}>{copy.title}</Text>
              <Text style={styles.heroSub}>{copy.subtitle}</Text>
            </View>

            {/* FORM CARD LIQUID GLASS */}
            <View style={styles.formCard}>
              {feedback && (
                <View
                  style={[
                    styles.alertBox,
                    feedback.type === 'success'
                      ? styles.alertSuccess
                      : feedback.type === 'danger'
                        ? styles.alertDanger
                        : styles.alertInfo,
                  ]}
                >
                  <Text
                    style={[
                      styles.alertText,
                      {
                        color:
                          feedback.type === 'success'
                            ? mobileTheme.successText
                            : feedback.type === 'danger'
                              ? mobileTheme.dangerText
                              : mobileTheme.infoText,
                      },
                    ]}
                  >
                    {feedback.text}
                  </Text>
                </View>
              )}

              {mode === 'register' && (
                <View style={styles.field}>
                  <Text style={styles.fieldLabel}>Nama Lengkap</Text>
                  <View style={styles.inputRow}>
                    <Ionicons
                      name="person-outline"
                      size={18}
                      color={mobileTheme.textMuted}
                    />
                    <TextInput
                      placeholder="Contoh: Baim Abdullah"
                      placeholderTextColor={mobileTheme.textMuted}
                      value={displayName}
                      onChangeText={setDisplayName}
                      style={styles.inputInner}
                    />
                  </View>
                </View>
              )}

              <View style={styles.field}>
                <Text style={styles.fieldLabel}>Alamat Email</Text>
                <View style={styles.inputRow}>
                  <Ionicons
                    name="mail-outline"
                    size={18}
                    color={mobileTheme.textMuted}
                  />
                  <TextInput
                    placeholder="nama@email.com"
                    placeholderTextColor={mobileTheme.textMuted}
                    autoCapitalize="none"
                    keyboardType="email-address"
                    value={email}
                    onChangeText={setEmail}
                    style={styles.inputInner}
                  />
                </View>
              </View>

              {(mode === 'login' || mode === 'register') && (
                <View style={styles.field}>
                  <View style={styles.labelRow}>
                    <Text style={[styles.fieldLabel, { marginBottom: 0 }]}>
                      Kata Sandi
                    </Text>
                    {mode === 'login' && (
                      <Pressable
                        onPress={() => {
                          setMode('forgot');
                          setFeedback(null);
                        }}
                      >
                        <Text style={styles.inlineLink}>Lupa sandi?</Text>
                      </Pressable>
                    )}
                  </View>
                  <View style={styles.inputRow}>
                    <Ionicons
                      name="lock-closed-outline"
                      size={18}
                      color={mobileTheme.textMuted}
                    />
                    <TextInput
                      placeholder={
                        mode === 'register'
                          ? 'Min. 8 karakter (huruf & angka)'
                          : 'Masukkan kata sandi'
                      }
                      placeholderTextColor={mobileTheme.textMuted}
                      secureTextEntry={!showPassword}
                      value={password}
                      onChangeText={setPassword}
                      style={styles.inputInner}
                    />
                    <Pressable
                      onPress={() => setShowPassword((prev) => !prev)}
                      hitSlop={10}
                    >
                      <Ionicons
                        name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                        size={19}
                        color={mobileTheme.textMuted}
                      />
                    </Pressable>
                  </View>
                </View>
              )}

              {mode === 'verify' && (
                <View style={styles.field}>
                  <Text style={styles.fieldLabel}>Kode OTP 6 Digit</Text>
                  <View style={styles.otpContainer}>
                    <View style={styles.otpBoxesRow} pointerEvents="none">
                      {[0, 1, 2, 3, 4, 5].map((idx) => {
                        const char = otpCode[idx] || '';
                        const isActive = otpCode.length === idx;
                        return (
                          <View
                            key={idx}
                            style={[
                              styles.otpBox,
                              char ? styles.otpBoxFilled : null,
                              isActive ? styles.otpBoxActive : null,
                            ]}
                          >
                            <Text style={styles.otpBoxText}>{char}</Text>
                          </View>
                        );
                      })}
                    </View>
                    <TextInput
                      ref={otpInputRef}
                      keyboardType="number-pad"
                      maxLength={6}
                      value={otpCode}
                      onChangeText={(t) => setOtpCode(t.replace(/[^0-9]/g, ''))}
                      style={styles.otpOverlayInput}
                      caretHidden
                      autoFocus
                    />
                  </View>
                </View>
              )}

              <LiquidGlassButton
                title={
                  mode === 'login'
                    ? 'Masuk Sekarang'
                    : mode === 'register'
                      ? 'Daftar & Kirim OTP'
                      : mode === 'verify'
                        ? 'Verifikasi OTP & Masuk'
                        : 'Kirim Tautan Pemulihan'
                }
                variant="primary"
                rightIcon="arrow-forward"
                loading={busy}
                onPress={handleSubmit}
                style={{ marginTop: 6 }}
              />

              {mode === 'verify' && (
                <LiquidGlassButton
                  title="Kirim Ulang Kode OTP"
                  variant="glass"
                  leftIcon="refresh-outline"
                  loading={resending}
                  onPress={handleResendOtp}
                  style={{ marginTop: 10 }}
                />
              )}

              {/* SWITCH SCREEN LINKS */}
              <View style={styles.switchFooter}>
                {mode === 'login' && (
                  <>
                    <Text style={styles.switchLabel}>Belum punya akun?</Text>
                    <Pressable
                      onPress={() => {
                        setMode('register');
                        setFeedback(null);
                      }}
                    >
                      <Text style={styles.switchLink}>Daftar Gratis →</Text>
                    </Pressable>
                  </>
                )}

                {mode === 'register' && (
                  <>
                    <Text style={styles.switchLabel}>Sudah punya akun?</Text>
                    <Pressable
                      onPress={() => {
                        setMode('login');
                        setFeedback(null);
                      }}
                    >
                      <Text style={styles.switchLink}>Masuk di sini →</Text>
                    </Pressable>
                  </>
                )}

                {(mode === 'verify' || mode === 'forgot') && (
                  <>
                    <Text style={styles.switchLabel}>Kembali ke</Text>
                    <Pressable
                      onPress={() => {
                        setMode('login');
                        setFeedback(null);
                      }}
                    >
                      <Text style={styles.switchLink}>Halaman Masuk →</Text>
                    </Pressable>
                  </>
                )}
              </View>

              {mode === 'login' && (
                <Pressable
                  style={styles.verifyShortcut}
                  onPress={() => {
                    setMode('verify');
                    setFeedback(null);
                  }}
                >
                  <Ionicons
                    name="mail-unread-outline"
                    size={14}
                    color={mobileTheme.primary}
                  />
                  <Text style={styles.verifyShortcutText}>
                    Sudah daftar tapi belum masukkan kode OTP? Verifikasi di sini
                  </Text>
                </Pressable>
              )}
            </View>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: mobileTheme.primaryDeep,
  },
  scroll: {
    paddingHorizontal: 18,
    paddingBottom: 36,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 20,
  },
  brandChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.24)',
  },
  brandChipLogo: {
    width: 22,
    height: 22,
    borderRadius: 6,
  },
  brandChipText: {
    color: '#ffffff',
    fontSize: 12.5,
    fontWeight: '800',
  },
  heroHeader: {
    marginBottom: 20,
    paddingHorizontal: 4,
  },
  heroIconTile: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  heroBadge: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(167, 243, 208, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.34)',
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: 999,
    marginBottom: 10,
  },
  heroBadgeText: {
    color: '#a7f3d0',
    fontSize: 11.5,
    fontWeight: '700',
  },
  heroTitle: {
    fontSize: 25,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: -0.5,
    marginBottom: 6,
  },
  heroSub: {
    fontSize: 13.5,
    color: 'rgba(236, 253, 245, 0.85)',
    lineHeight: 20,
  },
  formCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderRadius: 26,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 1)',
    padding: 22,
    ...mobileTheme.dockShadow,
  },
  field: {
    marginBottom: 14,
  },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  fieldLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: mobileTheme.textSecondary,
    marginBottom: 6,
  },
  inlineLink: {
    fontSize: 12,
    fontWeight: '700',
    color: mobileTheme.primary,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#f8fafc',
    borderWidth: 1.5,
    borderColor: mobileTheme.borderStrong,
    borderRadius: 14,
    paddingHorizontal: 13,
  },
  inputInner: {
    flex: 1,
    paddingVertical: 12,
    fontSize: 14.5,
    color: mobileTheme.text,
  },
  otpContainer: {
    position: 'relative',
    marginTop: 4,
  },
  otpBoxesRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  otpBox: {
    flex: 1,
    height: 54,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: mobileTheme.borderStrong,
    backgroundColor: '#f8fafc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  otpBoxFilled: {
    backgroundColor: mobileTheme.mintBg,
    borderColor: mobileTheme.primary,
  },
  otpBoxActive: {
    borderColor: mobileTheme.primary,
    borderWidth: 2,
    backgroundColor: '#ffffff',
  },
  otpBoxText: {
    fontSize: 22,
    fontWeight: '800',
    color: mobileTheme.primaryDeep,
  },
  otpOverlayInput: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.02,
  },
  alertBox: {
    borderRadius: 13,
    padding: 12,
    borderLeftWidth: 4,
    marginBottom: 14,
  },
  alertSuccess: {
    backgroundColor: mobileTheme.mintBg,
    borderLeftColor: mobileTheme.primary,
  },
  alertDanger: {
    backgroundColor: '#fef2f2',
    borderLeftColor: '#b91c1c',
  },
  alertInfo: {
    backgroundColor: '#eff6ff',
    borderLeftColor: '#1d4ed8',
  },
  alertText: {
    fontSize: 13,
    fontWeight: '600',
  },
  switchFooter: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    marginTop: 18,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: mobileTheme.border,
  },
  switchLabel: {
    fontSize: 13,
    color: mobileTheme.textMuted,
  },
  switchLink: {
    fontSize: 13.5,
    fontWeight: '800',
    color: mobileTheme.primary,
  },
  verifyShortcut: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: mobileTheme.mintBg,
  },
  verifyShortcutText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: mobileTheme.primaryDeep,
    textAlign: 'center',
  },
});
