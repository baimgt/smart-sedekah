import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Ionicons } from '@expo/vector-icons';
import {
  formatIdrDisplay,
  type DonationDetailDto,
  type UserProfileDto,
} from '@smart-sedekah/shared';
import { mobileAuthApi } from '../lib/secure-session';
import { mobileTheme, resolveMobileAssetUrl } from '../theme';
import type { AuthScreenMode } from './AuthScreen';
import { LiquidGlassButton, SpringPressable } from './LiquidGlassButton';

type HistoryFilter = 'ALL' | 'SETTLEMENT' | 'PENDING' | 'OTHER';

interface AccountTabProps {
  user: UserProfileDto | null;
  donations: DonationDetailDto[];
  onOpenAuth: (mode: AuthScreenMode) => void;
  onRefreshDonations: () => void;
  onSelectDonation: (d: DonationDetailDto) => void;
  onNavigateExplore: () => void;
  onNavigateCampaigns: () => void;
  onUserUpdated: (updated: UserProfileDto, message: string) => void;
  onLogout: () => Promise<void>;
}

function getStatusBadgeColors(status: string): {
  bg: string;
  text: string;
  label: string;
} {
  if (status === 'SETTLEMENT') {
    return {
      bg: mobileTheme.successBg,
      text: mobileTheme.successText,
      label: 'Lunas',
    };
  }
  if (status === 'PENDING') {
    return {
      bg: mobileTheme.warningBg,
      text: mobileTheme.warningText,
      label: 'Menunggu',
    };
  }
  if (
    status === 'EXPIRE' ||
    status === 'CANCEL' ||
    status === 'DENY' ||
    status === 'FAILURE'
  ) {
    return {
      bg: mobileTheme.dangerBg,
      text: mobileTheme.dangerText,
      label: 'Berakhir',
    };
  }
  return { bg: mobileTheme.infoBg, text: mobileTheme.infoText, label: status };
}

function getDonorTier(settledCount: number): {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  tint: string;
} {
  if (settledCount >= 10) {
    return { label: 'Pejuang Sedekah', icon: 'trophy', tint: '#fec502' };
  }
  if (settledCount >= 3) {
    return { label: 'Sahabat Kebaikan', icon: 'ribbon', tint: '#6ee7b7' };
  }
  return { label: 'Donatur Terdaftar', icon: 'sparkles', tint: '#a7f3d0' };
}

export function AccountTab({
  user,
  donations,
  onOpenAuth,
  onRefreshDonations,
  onSelectDonation,
  onNavigateExplore,
  onNavigateCampaigns,
  onUserUpdated,
  onLogout,
}: AccountTabProps) {
  const [filter, setFilter] = useState<HistoryFilter>('ALL');
  const [editOpen, setEditOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editInfo, setEditInfo] = useState<string | null>(null);

  const settledDonations = useMemo(
    () => donations.filter((d) => d.status === 'SETTLEMENT'),
    [donations],
  );
  const pendingCount = useMemo(
    () => donations.filter((d) => d.status === 'PENDING').length,
    [donations],
  );
  const totalSettledBigInt = useMemo(
    () =>
      settledDonations.reduce((acc, d) => acc + BigInt(d.grossIdr || '0'), 0n),
    [settledDonations],
  );
  const filteredDonations = useMemo(() => {
    if (filter === 'ALL') return donations;
    if (filter === 'SETTLEMENT') {
      return donations.filter((d) => d.status === 'SETTLEMENT');
    }
    if (filter === 'PENDING') {
      return donations.filter((d) => d.status === 'PENDING');
    }
    return donations.filter(
      (d) => d.status !== 'SETTLEMENT' && d.status !== 'PENDING',
    );
  }, [donations, filter]);

  const openEditModal = () => {
    if (!user) return;
    setDraftName(user.displayName);
    setEditError(null);
    setEditInfo(null);
    setEditOpen(true);
  };

  const handleSaveProfile = async () => {
    const clean = draftName.trim();
    if (clean.length < 2) {
      setEditError('Nama tampilan minimal 2 karakter.');
      return;
    }
    setSaving(true);
    setEditError(null);
    setEditInfo(null);
    try {
      const updated = await mobileAuthApi.updateProfile({ displayName: clean });
      setEditOpen(false);
      onUserUpdated(updated, 'Profil berhasil diperbarui!');
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : 'Gagal menyimpan profil.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handlePickAvatar = async () => {
    setEditError(null);
    setEditInfo(null);
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: ['image/jpeg', 'image/png'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (res.canceled || !res.assets || res.assets.length === 0) return;
      const asset = res.assets[0];
      const sizeBytes = asset.size ?? 0;
      if (sizeBytes > 5 * 1024 * 1024) {
        setEditError('Ukuran foto maksimal 5 MB.');
        return;
      }
      const rawMime = (asset.mimeType || '').toLowerCase();
      const mimeType =
        rawMime === 'image/png' || asset.name.toLowerCase().endsWith('.png')
          ? 'image/png'
          : 'image/jpeg';
      const fallbackName = mimeType === 'image/png' ? 'avatar.png' : 'avatar.jpg';

      setUploadingAvatar(true);
      const updated = await mobileAuthApi.uploadAvatar({
        uri: asset.uri,
        fileName: asset.name || fallbackName,
        mimeType,
      });
      onUserUpdated(updated, 'Foto profil berhasil diperbarui!');
      setEditInfo('Foto profil baru sudah tersimpan.');
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : 'Gagal mengunggah foto profil.',
      );
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = () => {
    Alert.alert(
      'Hapus Foto Profil?',
      'Foto akan diganti kembali dengan inisial nama Anda.',
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setUploadingAvatar(true);
              setEditError(null);
              try {
                const updated = await mobileAuthApi.updateProfile({
                  avatarUrl: null,
                });
                onUserUpdated(updated, 'Foto profil dikembalikan ke inisial.');
                setEditInfo('Foto profil telah dihapus.');
              } catch (err) {
                setEditError(
                  err instanceof Error
                    ? err.message
                    : 'Gagal menghapus foto profil.',
                );
              } finally {
                setUploadingAvatar(false);
              }
            })();
          },
        },
      ],
    );
  };

  const handleSendPasswordReset = async () => {
    if (!user) return;
    setSendingReset(true);
    setEditError(null);
    setEditInfo(null);
    try {
      const res = await mobileAuthApi.forgotPassword(user.email);
      setEditInfo(
        res.message ||
          'Tautan atur ulang kata sandi telah dikirim ke email Anda.',
      );
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : 'Gagal mengirim tautan sandi.',
      );
    } finally {
      setSendingReset(false);
    }
  };

  // ==================== TAMPILAN TAMU ====================
  if (!user) {
    return (
      <View style={styles.glassCard}>
        <View style={styles.guestHero}>
          <View style={styles.heroGlowOrb} />
          <View style={styles.guestAvatarIcon}>
            <Ionicons
              name="person-circle-outline"
              size={44}
              color="#a7f3d0"
            />
          </View>
          <Text style={styles.guestTitle}>Masuk atau Daftar Akun</Text>
          <Text style={styles.guestSub}>
            Kelola profil, riwayat sedekah, bukti resmi, dan pengajuan kampanye
            dari satu akun terverifikasi.
          </Text>
          <View style={{ width: '100%', gap: 10, marginTop: 18 }}>
            <LiquidGlassButton
              title="Masuk ke Akun"
              variant="heroLight"
              leftIcon="log-in-outline"
              rightIcon="arrow-forward"
              onPress={() => onOpenAuth('login')}
            />
            <LiquidGlassButton
              title="Daftar Akun Baru (Gratis)"
              variant="heroGlass"
              leftIcon="person-add-outline"
              onPress={() => onOpenAuth('register')}
            />
          </View>
        </View>

        <View style={{ gap: 10, marginTop: 16 }}>
          {[
            {
              icon: 'receipt-outline' as const,
              title: 'Bukti Donasi Otomatis',
              sub: 'Riwayat sedekah & nomor bukti resmi tersimpan rapi.',
            },
            {
              icon: 'heart-outline' as const,
              title: 'Ajukan Kampanye Warga',
              sub: 'Draf tersinkronisasi antara HP dan Web.',
            },
            {
              icon: 'lock-closed-outline' as const,
              title: 'Keamanan & Privasi Penuh',
              sub: 'Verifikasi OTP email & opsi Hamba Allah.',
            },
          ].map((b) => (
            <View key={b.title} style={styles.benefitRow}>
              <View style={styles.benefitIcon}>
                <Ionicons
                  name={b.icon}
                  size={18}
                  color={mobileTheme.primary}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.benefitTitle}>{b.title}</Text>
                <Text style={styles.benefitSub}>{b.sub}</Text>
              </View>
            </View>
          ))}
        </View>
      </View>
    );
  }

  // ==================== TAMPILAN SUDAH LOGIN ====================
  const avatarUri = user.avatarUrl ? resolveMobileAssetUrl(user.avatarUrl) : null;
  const initials = user.displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase() || 'SS';
  const tier = getDonorTier(settledDonations.length);

  return (
    <View style={{ gap: 16 }}>
      {/* HERO PROFIL EMERALD + LIQUID GLASS */}
      <View style={styles.profileHero}>
        <View style={styles.heroGlowOrb} />
        <View style={styles.heroGlowOrbBottom} />

        <View style={styles.profileTopRow}>
          <SpringPressable
            scaleTo={0.94}
            onPress={openEditModal}
            style={styles.avatarWrap}
          >
            {avatarUri ? (
              <Image
                source={{ uri: avatarUri }}
                style={styles.avatarImage}
                resizeMode="cover"
              />
            ) : (
              <View style={styles.avatarFallback}>
                <Text style={styles.avatarInitials}>{initials}</Text>
              </View>
            )}
            <View style={styles.avatarEditBadge}>
              <Ionicons name="camera" size={12} color={mobileTheme.primaryDeep} />
            </View>
          </SpringPressable>

          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={styles.tierPill}>
              <Ionicons name={tier.icon} size={11} color={tier.tint} />
              <Text style={[styles.tierPillText, { color: tier.tint }]}>
                {tier.label}
              </Text>
            </View>
            <Text style={styles.profileName} numberOfLines={2}>
              {user.displayName}
            </Text>
            <Text style={styles.profileEmail} numberOfLines={1}>
              {user.email}
            </Text>
          </View>
        </View>

        <View style={styles.heroBadgesRow}>
          <View style={styles.heroGlassChip}>
            <Ionicons
              name={
                user.emailVerified ? 'checkmark-circle' : 'time-outline'
              }
              size={13}
              color="#a7f3d0"
            />
            <Text style={styles.heroGlassChipText}>
              {user.emailVerified ? 'Email Terverifikasi' : 'Belum Verifikasi'}
            </Text>
          </View>
          <View style={styles.heroGlassChip}>
            <Ionicons
              name={
                user.authProvider === 'GOOGLE'
                  ? 'logo-google'
                  : 'mail-outline'
              }
              size={12}
              color="#d1fae5"
            />
            <Text style={styles.heroGlassChipText}>
              {user.authProvider === 'GOOGLE' ? 'Akun Google' : 'Akun Email'}
            </Text>
          </View>
        </View>

        <LiquidGlassButton
          title="Edit Profil & Foto"
          variant="heroLight"
          leftIcon="create-outline"
          rightIcon="chevron-forward"
          onPress={openEditModal}
          style={{ marginTop: 14 }}
        />
      </View>

      {/* 3-TILE BENTO STATS */}
      <View style={styles.statsStrip}>
        <View style={styles.statTile}>
          <View style={[styles.statIconWrap, { backgroundColor: '#d1fae5' }]}>
            <Ionicons name="checkmark-done" size={16} color="#065f46" />
          </View>
          <Text style={styles.statValue}>{settledDonations.length}</Text>
          <Text style={styles.statLabel}>Lunas</Text>
        </View>
        <View style={[styles.statTile, { flex: 1.5 }]}>
          <View style={[styles.statIconWrap, { backgroundColor: '#ecfdf5' }]}>
            <Ionicons name="heart" size={16} color={mobileTheme.primary} />
          </View>
          <Text
            style={[styles.statValue, { color: mobileTheme.primary }]}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {formatIdrDisplay(totalSettledBigInt)}
          </Text>
          <Text style={styles.statLabel}>Total Sedekah</Text>
        </View>
        <View style={styles.statTile}>
          <View style={[styles.statIconWrap, { backgroundColor: '#fef3c7' }]}>
            <Ionicons name="time" size={16} color="#92400e" />
          </View>
          <Text style={styles.statValue}>{pendingCount}</Text>
          <Text style={styles.statLabel}>Menunggu</Text>
        </View>
      </View>

      {/* MENU CEPAT 2x2 */}
      <View style={styles.quickGrid}>
        <SpringPressable
          containerStyle={styles.quickTileOuter}
          style={styles.quickTile}
          onPress={openEditModal}
        >
          <View style={[styles.quickIcon, { backgroundColor: '#ecfdf5' }]}>
            <Ionicons
              name="person-outline"
              size={20}
              color={mobileTheme.primary}
            />
          </View>
          <Text style={styles.quickTitle}>Edit Profil</Text>
          <Text style={styles.quickSub}>Nama, foto &amp; sandi</Text>
        </SpringPressable>

        <SpringPressable
          containerStyle={styles.quickTileOuter}
          style={styles.quickTile}
          onPress={() => setFilter('SETTLEMENT')}
        >
          <View style={[styles.quickIcon, { backgroundColor: '#dbeafe' }]}>
            <Ionicons name="receipt-outline" size={20} color="#1e40af" />
          </View>
          <Text style={styles.quickTitle}>Bukti Resmi</Text>
          <Text style={styles.quickSub}>Filter donasi lunas</Text>
        </SpringPressable>

        <SpringPressable
          containerStyle={styles.quickTileOuter}
          style={styles.quickTile}
          onPress={onNavigateExplore}
        >
          <View style={[styles.quickIcon, { backgroundColor: '#fef3c7' }]}>
            <Ionicons name="compass-outline" size={20} color="#92400e" />
          </View>
          <Text style={styles.quickTitle}>Berdonasi</Text>
          <Text style={styles.quickSub}>Jelajahi kampanye</Text>
        </SpringPressable>

        <SpringPressable
          containerStyle={styles.quickTileOuter}
          style={styles.quickTile}
          onPress={onNavigateCampaigns}
        >
          <View style={[styles.quickIcon, { backgroundColor: '#f3e8ff' }]}>
            <Ionicons name="megaphone-outline" size={20} color="#6b21a8" />
          </View>
          <Text style={styles.quickTitle}>Kampanye Saya</Text>
          <Text style={styles.quickSub}>Ajukan &amp; pantau</Text>
        </SpringPressable>
      </View>

      {/* RIWAYAT SEDEKAH DENGAN FILTER */}
      <View style={styles.glassCard}>
        <View style={styles.sectionHeader}>
          <Text style={styles.cardHeading}>Riwayat Sedekah Saya</Text>
          <LiquidGlassButton
            title="Segarkan"
            variant="glass"
            size="sm"
            leftIcon="refresh"
            onPress={onRefreshDonations}
          />
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          {(
            [
              { key: 'ALL', label: `Semua (${donations.length})` },
              {
                key: 'SETTLEMENT',
                label: `Lunas (${settledDonations.length})`,
              },
              { key: 'PENDING', label: `Menunggu (${pendingCount})` },
              { key: 'OTHER', label: 'Berakhir' },
            ] as const
          ).map((item) => {
            const active = filter === item.key;
            return (
              <Pressable
                key={item.key}
                style={[styles.filterPill, active && styles.filterPillActive]}
                onPress={() => setFilter(item.key)}
              >
                <Text
                  style={[
                    styles.filterPillText,
                    active && styles.filterPillTextActive,
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {filteredDonations.length === 0 ? (
          <View style={{ marginTop: 10, gap: 12 }}>
            <Text style={styles.mutedText}>
              {donations.length === 0
                ? 'Belum ada riwayat sedekah pada akun ini. Yuk mulai kebaikan pertama Anda!'
                : 'Tidak ada transaksi pada filter ini.'}
            </Text>
            {donations.length === 0 && (
              <LiquidGlassButton
                title="Jelajahi Kampanye"
                variant="primary"
                rightIcon="arrow-forward"
                onPress={onNavigateExplore}
              />
            )}
          </View>
        ) : (
          <View style={{ marginTop: 10 }}>
            {filteredDonations.map((d) => {
              const st = getStatusBadgeColors(d.status);
              return (
                <SpringPressable
                  key={d.id}
                  style={styles.donationRowCard}
                  onPress={() => onSelectDonation(d)}
                >
                  <View style={styles.donationRowTop}>
                    <Text style={styles.donationCampaign} numberOfLines={1}>
                      {d.campaignTitle}
                    </Text>
                    <View
                      style={[styles.statusPill, { backgroundColor: st.bg }]}
                    >
                      <Text
                        style={[styles.statusPillText, { color: st.text }]}
                      >
                        {st.label}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.donationAmount}>
                    {formatIdrDisplay(d.grossIdr)}
                  </Text>
                  <Text style={styles.donationMeta}>
                    {d.orderId}
                    {d.receiptNumber ? ` · Bukti: ${d.receiptNumber}` : ''}
                  </Text>
                  {d.status === 'PENDING' && (
                    <View style={styles.resumeChip}>
                      <Ionicons
                        name="qr-code"
                        size={13}
                        color={mobileTheme.primary}
                      />
                      <Text style={styles.resumeChipText}>
                        Ketuk untuk buka QRIS &amp; cek mutasi →
                      </Text>
                    </View>
                  )}
                  {d.status === 'SETTLEMENT' && (
                    <View style={styles.resumeChip}>
                      <Ionicons
                        name="receipt-outline"
                        size={13}
                        color={mobileTheme.primary}
                      />
                      <Text style={styles.resumeChipText}>
                        Ketuk untuk lihat bukti resmi →
                      </Text>
                    </View>
                  )}
                </SpringPressable>
              );
            })}
          </View>
        )}
      </View>

      {/* KEAMANAN & KELUAR */}
      <View style={styles.glassCard}>
        <Text style={[styles.cardHeading, { marginBottom: 10 }]}>
          Keamanan &amp; Privasi
        </Text>
        <View style={styles.securityRow}>
          <Ionicons
            name="shield-checkmark"
            size={18}
            color={mobileTheme.primary}
          />
          <Text style={styles.securityText}>
            Token login disimpan terenkripsi aman di penyimpanan perangkat
            (Secure Store). Identitas Hamba Allah selalu terlindungi.
          </Text>
        </View>
        <LiquidGlassButton
          title="Keluar dari Akun"
          variant="danger"
          leftIcon="log-out-outline"
          onPress={() => {
            Alert.alert(
              'Keluar dari Akun?',
              'Anda perlu masuk kembali untuk melihat riwayat sedekah dan kampanye Anda.',
              [
                { text: 'Batal', style: 'cancel' },
                {
                  text: 'Keluar',
                  style: 'destructive',
                  onPress: () => void onLogout(),
                },
              ],
            );
          }}
          style={{ marginTop: 14 }}
        />
      </View>

      {/* ==================== MODAL SHEET EDIT PROFIL ==================== */}
      <Modal
        visible={editOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setEditOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={styles.modalScrim}
            onPress={() => setEditOpen(false)}
          />
          <View style={styles.modalSheet}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Edit Profil</Text>
              <Pressable
                style={styles.sheetCloseBtn}
                onPress={() => setEditOpen(false)}
                hitSlop={10}
              >
                <Ionicons name="close" size={20} color={mobileTheme.text} />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {/* LIVE PREVIEW AVATAR */}
              <View style={styles.editAvatarSection}>
                <View style={styles.editAvatarWrap}>
                  {avatarUri ? (
                    <Image
                      source={{ uri: avatarUri }}
                      style={styles.editAvatarImg}
                      resizeMode="cover"
                    />
                  ) : (
                    <View style={styles.editAvatarFallback}>
                      <Text style={styles.editAvatarInitials}>
                        {(draftName.trim() || user.displayName)
                          .split(/\s+/)
                          .filter(Boolean)
                          .slice(0, 2)
                          .map((p) => p[0])
                          .join('')
                          .toUpperCase() || 'SS'}
                      </Text>
                    </View>
                  )}
                  {uploadingAvatar && (
                    <View style={styles.avatarLoadingOverlay}>
                      <ActivityIndicator color="#ffffff" />
                    </View>
                  )}
                </View>

                <View style={styles.avatarBtnRow}>
                  <LiquidGlassButton
                    title={uploadingAvatar ? 'Mengunggah...' : 'Ganti Foto'}
                    variant="glass"
                    size="sm"
                    leftIcon="image-outline"
                    disabled={uploadingAvatar}
                    onPress={() => void handlePickAvatar()}
                  />
                  {avatarUri && (
                    <LiquidGlassButton
                      title="Hapus Foto"
                      variant="secondary"
                      size="sm"
                      leftIcon="trash-outline"
                      disabled={uploadingAvatar}
                      onPress={handleRemoveAvatar}
                    />
                  )}
                </View>
                <Text style={styles.editHint}>
                  Format JPEG/PNG maks. 5 MB. Metadata lokasi dihapus otomatis.
                </Text>
              </View>

              {editError && (
                <View style={[styles.alertBox, styles.alertDanger]}>
                  <Text style={styles.alertDangerText}>{editError}</Text>
                </View>
              )}
              {editInfo && (
                <View style={[styles.alertBox, styles.alertSuccess]}>
                  <Text style={styles.alertSuccessText}>{editInfo}</Text>
                </View>
              )}

              <View style={styles.field}>
                <View style={styles.fieldLabelRow}>
                  <Text style={styles.fieldLabel}>Nama Tampilan</Text>
                  <Text style={styles.charCount}>
                    {draftName.trim().length}/80
                  </Text>
                </View>
                <View style={styles.inputRow}>
                  <Ionicons
                    name="person-outline"
                    size={18}
                    color={mobileTheme.textMuted}
                  />
                  <TextInput
                    value={draftName}
                    onChangeText={setDraftName}
                    maxLength={80}
                    placeholder="Nama lengkap Anda"
                    placeholderTextColor={mobileTheme.textMuted}
                    style={styles.inputInner}
                  />
                </View>
              </View>

              <View style={styles.field}>
                <Text style={styles.fieldLabel}>Alamat Email (Permanen)</Text>
                <View style={[styles.inputRow, styles.inputDisabled]}>
                  <Ionicons
                    name="mail-outline"
                    size={18}
                    color={mobileTheme.textMuted}
                  />
                  <Text style={styles.inputDisabledText}>{user.email}</Text>
                  <Ionicons
                    name="lock-closed"
                    size={14}
                    color={mobileTheme.textMuted}
                  />
                </View>
              </View>

              <View style={styles.passwordCard}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.passwordCardTitle}>
                    Ubah Kata Sandi
                  </Text>
                  <Text style={styles.passwordCardSub}>
                    Kirim tautan reset aman (berlaku 15 menit) ke email Anda.
                  </Text>
                </View>
                <LiquidGlassButton
                  title="Kirim"
                  variant="glass"
                  size="sm"
                  loading={sendingReset}
                  onPress={() => void handleSendPasswordReset()}
                />
              </View>

              <View style={{ gap: 10, marginTop: 18, marginBottom: 8 }}>
                <LiquidGlassButton
                  title="Simpan Perubahan"
                  variant="primary"
                  leftIcon="checkmark-circle-outline"
                  loading={saving}
                  onPress={() => void handleSaveProfile()}
                />
                <LiquidGlassButton
                  title="Batal"
                  variant="secondary"
                  onPress={() => setEditOpen(false)}
                />
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  glassCard: {
    backgroundColor: mobileTheme.surface,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: mobileTheme.glassBorder,
    padding: 18,
    ...mobileTheme.cardShadow,
  },
  guestHero: {
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: mobileTheme.primaryDeep,
    borderRadius: 20,
    padding: 22,
    alignItems: 'center',
  },
  heroGlowOrb: {
    position: 'absolute',
    width: 190,
    height: 190,
    borderRadius: 999,
    backgroundColor: 'rgba(20, 184, 166, 0.24)',
    right: -55,
    top: -60,
  },
  heroGlowOrbBottom: {
    position: 'absolute',
    width: 150,
    height: 150,
    borderRadius: 999,
    backgroundColor: 'rgba(254, 197, 2, 0.14)',
    left: -45,
    bottom: -55,
  },
  guestAvatarIcon: {
    width: 72,
    height: 72,
    borderRadius: 24,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  guestTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#ffffff',
    marginBottom: 6,
    textAlign: 'center',
  },
  guestSub: {
    fontSize: 13,
    color: 'rgba(236, 253, 245, 0.86)',
    textAlign: 'center',
    lineHeight: 19,
  },
  benefitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: mobileTheme.border,
    borderRadius: 15,
    padding: 12,
  },
  benefitIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: mobileTheme.mintBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  benefitTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: mobileTheme.text,
  },
  benefitSub: {
    fontSize: 12,
    color: mobileTheme.textMuted,
    marginTop: 1,
  },
  profileHero: {
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: mobileTheme.primaryDeep,
    borderRadius: 26,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.3)',
    ...mobileTheme.dockShadow,
  },
  profileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  avatarWrap: {
    position: 'relative',
    width: 72,
    height: 72,
  },
  avatarImage: {
    width: 72,
    height: 72,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.65)',
  },
  avatarFallback: {
    width: 72,
    height: 72,
    borderRadius: 24,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.42)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitials: {
    color: '#ffffff',
    fontSize: 24,
    fontWeight: '800',
  },
  avatarEditBadge: {
    position: 'absolute',
    right: -3,
    bottom: -3,
    width: 26,
    height: 26,
    borderRadius: 999,
    backgroundColor: '#fec502',
    borderWidth: 2,
    borderColor: mobileTheme.primaryDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tierPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    marginBottom: 6,
  },
  tierPillText: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  profileName: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  profileEmail: {
    color: 'rgba(236, 253, 245, 0.8)',
    fontSize: 12.5,
    marginTop: 2,
  },
  heroBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 14,
  },
  heroGlassChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.13)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
  },
  heroGlassChipText: {
    color: '#ecfdf5',
    fontSize: 11.5,
    fontWeight: '700',
  },
  statsStrip: {
    flexDirection: 'row',
    gap: 10,
  },
  statTile: {
    flex: 1,
    backgroundColor: mobileTheme.surface,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: mobileTheme.glassBorder,
    padding: 13,
    alignItems: 'center',
    ...mobileTheme.cardShadow,
  },
  statIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  statValue: {
    fontSize: 16,
    fontWeight: '800',
    color: mobileTheme.text,
  },
  statLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: mobileTheme.textMuted,
    marginTop: 1,
  },
  quickGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  quickTileOuter: {
    width: '48.4%',
  },
  quickTile: {
    backgroundColor: mobileTheme.surface,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: mobileTheme.glassBorder,
    padding: 14,
    gap: 4,
    ...mobileTheme.cardShadow,
  },
  quickIcon: {
    width: 38,
    height: 38,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  quickTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: mobileTheme.text,
  },
  quickSub: {
    fontSize: 11.5,
    color: mobileTheme.textMuted,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardHeading: {
    fontSize: 17,
    fontWeight: '800',
    color: mobileTheme.text,
  },
  mutedText: {
    fontSize: 13.5,
    color: mobileTheme.textMuted,
    lineHeight: 20,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 7,
    marginTop: 12,
    paddingBottom: 2,
  },
  filterPill: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: mobileTheme.border,
  },
  filterPillActive: {
    backgroundColor: mobileTheme.primary,
    borderColor: mobileTheme.primary,
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: mobileTheme.textSecondary,
  },
  filterPillTextActive: {
    color: '#ffffff',
  },
  donationRowCard: {
    borderWidth: 1,
    borderColor: mobileTheme.border,
    borderRadius: 16,
    padding: 13,
    marginBottom: 10,
    backgroundColor: '#f8fafc',
  },
  donationRowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  donationCampaign: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: mobileTheme.text,
  },
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  donationAmount: {
    fontSize: 16,
    fontWeight: '800',
    color: mobileTheme.primary,
  },
  donationMeta: {
    fontSize: 11.5,
    color: mobileTheme.textMuted,
    marginTop: 2,
  },
  resumeChip: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: mobileTheme.mintBg,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  resumeChipText: {
    color: mobileTheme.primaryDeep,
    fontSize: 12,
    fontWeight: '700',
  },
  securityRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#f8fafc',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: mobileTheme.border,
  },
  securityText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: mobileTheme.textSecondary,
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(15, 23, 42, 0.52)',
  },
  modalScrim: {
    flex: 1,
  },
  modalSheet: {
    maxHeight: '88%',
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 24,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 42,
    height: 4,
    borderRadius: 99,
    backgroundColor: '#cbd5e1',
    marginBottom: 12,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  sheetTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: mobileTheme.text,
  },
  sheetCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 999,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  editAvatarSection: {
    alignItems: 'center',
    marginBottom: 16,
  },
  editAvatarWrap: {
    position: 'relative',
    width: 92,
    height: 92,
    marginBottom: 12,
  },
  editAvatarImg: {
    width: 92,
    height: 92,
    borderRadius: 30,
    borderWidth: 3,
    borderColor: mobileTheme.mintBorder,
  },
  editAvatarFallback: {
    width: 92,
    height: 92,
    borderRadius: 30,
    backgroundColor: mobileTheme.primaryDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editAvatarInitials: {
    color: '#ffffff',
    fontSize: 30,
    fontWeight: '800',
  },
  avatarLoadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 30,
    backgroundColor: 'rgba(1, 101, 89, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarBtnRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 6,
  },
  editHint: {
    fontSize: 11.5,
    color: mobileTheme.textMuted,
    textAlign: 'center',
  },
  alertBox: {
    borderRadius: 12,
    padding: 11,
    borderLeftWidth: 4,
    marginBottom: 12,
  },
  alertDanger: {
    backgroundColor: '#fef2f2',
    borderLeftColor: '#b91c1c',
  },
  alertSuccess: {
    backgroundColor: mobileTheme.mintBg,
    borderLeftColor: mobileTheme.primary,
  },
  alertDangerText: {
    color: mobileTheme.dangerText,
    fontSize: 12.5,
    fontWeight: '600',
  },
  alertSuccessText: {
    color: mobileTheme.successText,
    fontSize: 12.5,
    fontWeight: '600',
  },
  field: {
    marginBottom: 14,
  },
  fieldLabelRow: {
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
  charCount: {
    fontSize: 11.5,
    color: mobileTheme.textMuted,
    fontWeight: '600',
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
  inputDisabled: {
    backgroundColor: '#f1f5f9',
    paddingVertical: 12,
  },
  inputDisabledText: {
    flex: 1,
    fontSize: 14,
    color: mobileTheme.textMuted,
  },
  passwordCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: mobileTheme.border,
    borderRadius: 16,
    padding: 13,
  },
  passwordCardTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: mobileTheme.text,
  },
  passwordCardSub: {
    fontSize: 11.5,
    color: mobileTheme.textMuted,
    marginTop: 2,
  },
});
