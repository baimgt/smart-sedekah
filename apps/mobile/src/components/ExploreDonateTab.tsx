import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  CAMPAIGN_CATEGORIES,
  IDR_QUICK_AMOUNTS,
  formatIdrDisplay,
  type CampaignPublicDto,
  type CampaignTransparencyDto,
  type DonationDetailDto,
  type DonationReceiptDto,
  type UserProfileDto,
} from '@smart-sedekah/shared';
import { mobileCampaignApi } from '../lib/campaign-api';
import {
  MOBILE_API_ORIGIN,
  mobileTheme,
  resolveMobileAssetUrl,
} from '../theme';
import type { AuthScreenMode } from './AuthScreen';
import { LiquidGlassButton, SpringPressable } from './LiquidGlassButton';

const BRAND_LOGO = require('../../assets/logo.png');

interface ExploreDonateTabProps {
  user: UserProfileDto | null;
  initialSelected?: CampaignPublicDto | null;
  initialDonation?: DonationDetailDto | null;
  onClearInitial?: () => void;
  onOpenAuth: (mode: AuthScreenMode) => void;
  onOpenHistory: () => void;
}

const SUPPORTED_WALLETS = [
  'ShopeePay',
  'GoPay',
  'OVO',
  'DANA',
  'BCA',
  'BRI',
  'SeaBank',
];

function makeIdemKey(): string {
  return `ss-mob-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function ExploreDonateTab({
  user,
  initialSelected,
  initialDonation,
  onClearInitial,
  onOpenAuth,
  onOpenHistory,
}: ExploreDonateTabProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [campaigns, setCampaigns] = useState<CampaignPublicDto[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [selected, setSelected] = useState<CampaignPublicDto | null>(
    initialSelected ?? null,
  );
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [storyExpanded, setStoryExpanded] = useState(false);
  const [transparency, setTransparency] =
    useState<CampaignTransparencyDto | null>(null);
  const [abuseSummary, setAbuseSummary] = useState('');
  const [showAbuseForm, setShowAbuseForm] = useState(false);
  const [activeDonation, setActiveDonation] =
    useState<DonationDetailDto | null>(initialDonation ?? null);
  const [receipt, setReceipt] = useState<DonationReceiptDto | null>(null);
  const [loadingReceipt, setLoadingReceipt] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  // U03 form state (bebas mulai Rp1, default Rp1.000)
  const [amountStr, setAmountStr] = useState('1000');
  const [anonymous, setAnonymous] = useState(false);
  const [message, setMessage] = useState('');
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'danger' | 'info';
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastCheckedLabel, setLastCheckedLabel] = useState<string | null>(null);

  const idemKeyRef = useRef<string>(makeIdemKey());
  const checkingRef = useRef(false);

  useEffect(() => {
    if (initialSelected) {
      setSelected(initialSelected);
      setActivePhotoIndex(0);
      setActiveDonation(null);
      setFeedback(null);
      idemKeyRef.current = makeIdemKey();
    }
  }, [initialSelected]);

  useEffect(() => {
    if (initialDonation) {
      setActiveDonation(initialDonation);
      setReceipt(null);
      setReceiptError(null);
      setFeedback(null);
    }
  }, [initialDonation]);

  // Ambil bukti donasi resmi secara otomatis saat status SETTLEMENT
  const activeDonationId = activeDonation?.id;
  const activeDonationStatusForReceipt = activeDonation?.status;
  useEffect(() => {
    if (!activeDonationId || activeDonationStatusForReceipt !== 'SETTLEMENT') {
      setReceipt(null);
      setReceiptError(null);
      setLoadingReceipt(false);
      return;
    }
    let cancelled = false;
    setLoadingReceipt(true);
    setReceiptError(null);
    mobileCampaignApi
      .getDonationReceipt(activeDonationId)
      .then((data) => {
        if (!cancelled) setReceipt(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setReceiptError(
            err instanceof Error ? err.message : 'Gagal memuat bukti donasi.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingReceipt(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeDonationId, activeDonationStatusForReceipt]);

  const loadCampaigns = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await mobileCampaignApi.listPublic({ q: query, category });
      setCampaigns(res.items);
    } catch {
      setCampaigns([]);
    } finally {
      setLoadingList(false);
    }
  }, [query, category]);

  useEffect(() => {
    void loadCampaigns();
  }, [loadCampaigns]);

  useEffect(() => {
    if (selected) {
      setActivePhotoIndex(0);
      setStoryExpanded(false);
      mobileCampaignApi
        .getTransparency(selected.slug)
        .then((t) => setTransparency(t))
        .catch(() => setTransparency(null));
    } else {
      setTransparency(null);
      setShowAbuseForm(false);
    }
  }, [selected]);

  const handleCheckStatus = useCallback(
    async (silent = false) => {
      if (!activeDonation || checkingRef.current) return;
      checkingRef.current = true;
      if (!silent) {
        setBusy(true);
        setFeedback(null);
      }
      try {
        const fresh = await mobileCampaignApi.checkDonationStatus(
          activeDonation.id,
        );
        setActiveDonation(fresh);
        setLastCheckedLabel(new Date().toLocaleTimeString('id-ID'));
        if (fresh.status === 'SETTLEMENT') {
          setFeedback({
            type: 'success',
            text: `Alhamdulillah! Pembayaran terkonfirmasi LUNAS${fresh.receiptNumber ? ` (Bukti: ${fresh.receiptNumber})` : ''}.`,
          });
        } else if (!silent) {
          setFeedback({
            type: 'info',
            text: 'Mutasi belum masuk. Selesaikan pembayaran QRIS lalu coba lagi.',
          });
        }
      } catch (err) {
        if (!silent) {
          setFeedback({
            type: 'danger',
            text:
              err instanceof Error ? err.message : 'Gagal memeriksa status',
          });
        }
      } finally {
        checkingRef.current = false;
        if (!silent) setBusy(false);
      }
    },
    [activeDonation],
  );

  // Auto-poll 10 detik saat halaman QRIS aktif & masih PENDING
  const activeDonationStatus = activeDonation?.status;
  useEffect(() => {
    if (activeDonationStatus !== 'PENDING') return;
    const poll = setInterval(() => {
      void handleCheckStatus(true);
    }, 10_000);
    return () => clearInterval(poll);
  }, [activeDonationStatus, handleCheckStatus]);

  const handleCreateOrder = async () => {
    if (!selected) return;
    if (!user) {
      onOpenAuth('login');
      return;
    }
    if (!/^[1-9][0-9]*$/.test(amountStr.trim())) {
      setFeedback({
        type: 'danger',
        text: 'Masukkan nominal rupiah bulat mulai Rp1 (contoh: 1000).',
      });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const donation = await mobileCampaignApi.createDonation(
        {
          campaignId: selected.id,
          amountIdr: amountStr.trim(),
          anonymous,
          message: message.trim() || undefined,
        },
        idemKeyRef.current,
      );
      setActiveDonation(donation);
    } catch (err) {
      setFeedback({
        type: 'danger',
        text:
          err instanceof Error ? err.message : 'Gagal membuat sesi QRIS',
      });
    } finally {
      setBusy(false);
    }
  };

  // ==================== LAYAR PEMBAYARAN QRIS IN-APP ====================
  if (activeDonation) {
    const isSettled = activeDonation.status === 'SETTLEMENT';
    const hasUnique =
      activeDonation.uniqueCodeIdr && activeDonation.uniqueCodeIdr !== '0';
    const qrUri =
      activeDonation.qrisDataUrl ||
      (activeDonation.qrisImageUrl
        ? resolveMobileAssetUrl(activeDonation.qrisImageUrl)
        : null);

    return (
      <View style={styles.glassCard}>
        <View style={styles.badgeRow}>
          <View style={styles.badgeSuccess}>
            <Ionicons
              name="shield-checkmark"
              size={12}
              color={mobileTheme.successText}
            />
            <Text style={styles.badgeSuccessText}>
              QRIS Merchant · Verifikasi Otomatis
            </Text>
          </View>
        </View>

        <Text style={[styles.heading, { marginTop: 10 }]}>
          {isSettled
            ? 'Sedekah Terkonfirmasi Lunas'
            : 'Pindai QRIS untuk Menyelesaikan Sedekah'}
        </Text>
        <Text style={styles.meta}>
          {activeDonation.campaignTitle} · {activeDonation.orderId}
        </Text>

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
            <Text style={styles.alertText}>{feedback.text}</Text>
          </View>
        )}

        <View style={styles.qrisAmountBox}>
          <Text style={styles.qrisAmountLabel}>
            TOTAL BAYAR TEPAT (SUDAH TERCETAK DI QR)
          </Text>
          <Text style={styles.qrisAmountValue}>
            {formatIdrDisplay(activeDonation.grossIdr)}
          </Text>
          {hasUnique && (
            <Text style={styles.qrisAmountSub}>
              Pokok {formatIdrDisplay(activeDonation.amountIdr)} + Kode unik{' '}
              {formatIdrDisplay(activeDonation.uniqueCodeIdr!)} (ikut disedekahkan)
            </Text>
          )}
        </View>

        {!isSettled && (
          <View style={styles.qrFrame}>
            <Text style={styles.qrTitle}>
              QRIS · STANDAR PEMBAYARAN NASIONAL
            </Text>
            {qrUri ? (
              <Image
                source={{ uri: qrUri }}
                style={styles.qrImage}
                resizeMode="contain"
              />
            ) : (
              <Text style={styles.meta}>
                Gambar QRIS belum tersedia — pastikan QRIS_STATIC diisi di server.
              </Text>
            )}
            <View style={[styles.chipRow, { justifyContent: 'center', marginTop: 12 }]}>
              {SUPPORTED_WALLETS.map((w) => (
                <View key={w} style={styles.badgeInfo}>
                  <Text style={styles.badgeInfoText}>{w}</Text>
                </View>
              ))}
            </View>
            <Text style={[styles.meta, { marginTop: 10, textAlign: 'center' }]}>
              Memeriksa mutasi otomatis tiap 10 detik.
              {lastCheckedLabel ? ` Terakhir dicek: ${lastCheckedLabel}` : ''}
            </Text>
          </View>
        )}

        {isSettled && (
          <View style={styles.receiptCard}>
            <View style={styles.receiptHeader}>
              <Ionicons
                name="receipt-outline"
                size={18}
                color={mobileTheme.primaryDeep}
              />
              <Text style={styles.receiptHeaderText}>Bukti Donasi Resmi</Text>
            </View>
            {loadingReceipt ? (
              <View style={{ paddingVertical: 14, alignItems: 'center', gap: 6 }}>
                <ActivityIndicator color={mobileTheme.primary} />
                <Text style={styles.meta}>Memuat rincian bukti resmi...</Text>
              </View>
            ) : receiptError ? (
              <Text style={styles.meta}>{receiptError}</Text>
            ) : receipt ? (
              <View style={{ gap: 8 }}>
                {[
                  { label: 'Nomor Bukti', value: receipt.receiptNumber },
                  { label: 'Order ID', value: receipt.orderId },
                  {
                    label: 'Transaction ID',
                    value: receipt.transactionId || '-',
                  },
                  { label: 'Kampanye', value: receipt.campaignTitle },
                  {
                    label: 'Penyelenggara',
                    value: receipt.organizerDisplayName,
                  },
                  {
                    label: 'Donatur',
                    value: receipt.anonymous
                      ? 'Hamba Allah (Anonim)'
                      : receipt.donorDisplayName,
                  },
                  {
                    label: 'Nominal Pokok',
                    value: formatIdrDisplay(receipt.amountIdr),
                  },
                  {
                    label: 'Total Dibayar',
                    value: formatIdrDisplay(receipt.grossIdr),
                  },
                  {
                    label: 'Waktu Lunas',
                    value: new Date(receipt.settledAt).toLocaleString('id-ID'),
                  },
                  { label: 'Status', value: 'Lunas · Terverifikasi' },
                ].map((row) => (
                  <View key={row.label} style={styles.receiptRow}>
                    <Text style={styles.receiptLabel}>{row.label}</Text>
                    <Text style={styles.receiptValue} numberOfLines={2}>
                      {row.value}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        )}

        {isSettled && receipt && (
          <LiquidGlassButton
            title="Bagikan Bukti Donasi"
            variant="primary"
            leftIcon="share-social-outline"
            onPress={() => {
              const summary = [
                'SMART SEDEKAH — BUKTI DONASI RESMI',
                `Nomor Bukti: ${receipt.receiptNumber}`,
                `Order ID: ${receipt.orderId}`,
                `Kampanye: ${receipt.campaignTitle}`,
                `Donatur: ${receipt.anonymous ? 'Hamba Allah' : receipt.donorDisplayName}`,
                `Total: ${formatIdrDisplay(receipt.grossIdr)}`,
                `Waktu Lunas: ${new Date(receipt.settledAt).toLocaleString('id-ID')}`,
                `Status: Lunas · Terverifikasi`,
              ].join('\n');
              void Share.share({ message: summary });
            }}
            style={{ marginBottom: 10 }}
          />
        )}

        {isSettled && (
          <LiquidGlassButton
            title="Buka di Web (Unduh PDF)"
            variant="glass"
            leftIcon="document-text-outline"
            onPress={() =>
              void Linking.openURL(
                `${MOBILE_API_ORIGIN}/donasi/${encodeURIComponent(activeDonation.id)}`,
              )
            }
            style={{ marginBottom: 10 }}
          />
        )}

        {!isSettled && (
          <LiquidGlassButton
            title="Saya Sudah Bayar · Cek Status Sekarang"
            variant="primary"
            leftIcon="checkmark-done"
            loading={busy}
            onPress={() => void handleCheckStatus(false)}
            style={{ marginBottom: 10 }}
          />
        )}

        {!isSettled && activeDonation.checkoutUrl && (
          <LiquidGlassButton
            title="Buka Halaman Web QRIS (Unduh PNG)"
            variant="glass"
            leftIcon="open-outline"
            onPress={() => void Linking.openURL(activeDonation.checkoutUrl!)}
            style={{ marginBottom: 10 }}
          />
        )}

        <LiquidGlassButton
          title={
            isSettled
              ? 'Kembali ke Riwayat Sedekah'
              : 'Lihat Riwayat & Bukti Donasi'
          }
          variant="secondary"
          leftIcon="receipt-outline"
          onPress={onOpenHistory}
          style={{ marginBottom: 10 }}
        />

        <LiquidGlassButton
          title="Kembali"
          variant="glass"
          leftIcon="arrow-back"
          onPress={() => {
            setActiveDonation(null);
            onClearInitial?.();
            idemKeyRef.current = makeIdemKey();
          }}
        />
      </View>
    );
  }

  // ==================== DETAIL KAMPANYE + GALERI FOTO + FORM SEDEKAH ====================
  if (selected) {
    const photoUrls = (selected.publicPhotos || []).map((p) =>
      resolveMobileAssetUrl(p.url),
    );
    const safeIdx =
      photoUrls.length > 0 ? Math.min(activePhotoIndex, photoUrls.length - 1) : 0;
    const heroPhoto = photoUrls[safeIdx] || null;
    const daysLeft = Math.max(
      0,
      Math.ceil(
        (new Date(selected.endsAt).getTime() - Date.now()) /
          (24 * 60 * 60 * 1000),
      ),
    );

    return (
      <View style={{ gap: 16 }}>
        <Pressable
          style={styles.backPill}
          onPress={() => {
            setSelected(null);
            onClearInitial?.();
          }}
        >
          <Ionicons
            name="arrow-back"
            size={16}
            color={mobileTheme.primaryDeep}
          />
          <Text style={styles.backPillText}>Kembali ke Katalog</Text>
        </Pressable>

        <View style={styles.glassCard}>
          {/* HERO FOTO & THUMBNAIL STRIP */}
          <View style={styles.detailHeroFrame}>
            {heroPhoto ? (
              <Image
                source={{ uri: heroPhoto }}
                style={styles.detailHeroImg}
                resizeMode="cover"
              />
            ) : (
              <View style={styles.campaignCoverFallback}>
                <Image
                  source={BRAND_LOGO}
                  style={styles.coverFallbackLogo}
                  resizeMode="cover"
                />
                <Text style={styles.campaignCoverFallbackText}>
                  {selected.category} · Kampanye Terverifikasi
                </Text>
              </View>
            )}
            {photoUrls.length > 1 && (
              <View style={styles.detailHeroCounter}>
                <Text style={styles.photoCountText}>
                  Foto {safeIdx + 1} / {photoUrls.length}
                </Text>
              </View>
            )}
          </View>

          {photoUrls.length > 1 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, marginBottom: 14 }}
            >
              {photoUrls.map((u, i) => (
                <Pressable
                  key={`${u}-${i}`}
                  style={[
                    styles.thumbWrap,
                    i === safeIdx && styles.thumbWrapActive,
                  ]}
                  onPress={() => setActivePhotoIndex(i)}
                >
                  <Image
                    source={{ uri: u }}
                    style={styles.thumbImg}
                    resizeMode="cover"
                  />
                </Pressable>
              ))}
            </ScrollView>
          )}

          <View style={[styles.badgeRow, { marginBottom: 10 }]}>
            <View style={styles.badgeInfo}>
              <Text style={styles.badgeInfoText}>{selected.category}</Text>
            </View>
            <View style={styles.badgeSuccess}>
              <Ionicons
                name="shield-checkmark"
                size={11}
                color={mobileTheme.successText}
              />
              <Text style={styles.badgeSuccessText}>
                Terverifikasi v{selected.version}
              </Text>
            </View>
          </View>

          <Text style={styles.detailTitle}>{selected.title}</Text>
          <Text style={styles.meta}>
            Penyelenggara: {selected.organizerDisplayName} · Penerima:{' '}
            {selected.maskedBeneficiaryLabel} · {selected.generalLocation}
          </Text>

          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                {
                  width: `${Math.min(100, Math.max(2, selected.progressBarPercent))}%`,
                },
              ]}
            />
          </View>

          <View style={styles.metricGrid}>
            <View style={styles.metricTile}>
              <Text style={styles.metricLabel}>
                TERKUMPUL ({selected.progressPercent}%)
              </Text>
              <Text
                style={[styles.metricValue, { color: mobileTheme.primary }]}
              >
                {formatIdrDisplay(selected.raisedIdr)}
              </Text>
            </View>
            <View style={styles.metricTile}>
              <Text style={styles.metricLabel}>TARGET</Text>
              <Text style={styles.metricValue}>
                {formatIdrDisplay(selected.targetIdr)}
              </Text>
            </View>
            <View style={styles.metricTile}>
              <Text style={styles.metricLabel}>TERSALURKAN</Text>
              <Text style={styles.metricValue}>
                {formatIdrDisplay(selected.paidOutIdr)}
              </Text>
            </View>
            <View style={styles.metricTile}>
              <Text style={styles.metricLabel}>SISA WAKTU</Text>
              <Text style={styles.metricValue}>
                {daysLeft > 0 ? `${daysLeft} hari` : 'Berakhir'}
              </Text>
            </View>
          </View>

          <View style={styles.divider} />

          <View style={styles.storyHeaderRow}>
            <Text style={[styles.subHeading, { marginBottom: 0 }]}>
              Tujuan &amp; Cerita Kampanye
            </Text>
            <Pressable
              accessibilityRole="button"
              style={styles.storyTogglePill}
              onPress={() => setStoryExpanded((prev) => !prev)}
            >
              <Text style={styles.storyToggleText}>
                {storyExpanded ? 'Sembunyikan' : 'Baca Selengkapnya'}
              </Text>
              <Ionicons
                name={storyExpanded ? 'chevron-up' : 'chevron-down'}
                size={14}
                color={mobileTheme.primary}
              />
            </Pressable>
          </View>

          {storyExpanded ? (
            <View style={styles.storyExpandedBox}>
              <Text style={styles.purposeText}>{selected.purpose}</Text>
              <Text style={[styles.body, { marginBottom: 0 }]}>
                {selected.story}
              </Text>
            </View>
          ) : (
            <Pressable
              style={styles.storyCollapsedBox}
              onPress={() => setStoryExpanded(true)}
            >
              <Text
                style={[styles.purposeText, { marginBottom: 4 }]}
                numberOfLines={2}
              >
                {selected.purpose}
              </Text>
              <Text
                style={[styles.mutedText, { lineHeight: 19 }]}
                numberOfLines={2}
              >
                {selected.story}
              </Text>
              <View style={styles.readMoreInlineRow}>
                <Text style={styles.storyToggleText}>Baca Selengkapnya</Text>
                <Ionicons
                  name="chevron-down"
                  size={14}
                  color={mobileTheme.primary}
                />
              </View>
            </Pressable>
          )}

          <Text style={[styles.subHeading, { marginTop: 16 }]}>
            Rincian Anggaran Terverifikasi
          </Text>
          <View style={styles.budgetBox}>
            {selected.budgetItems.map((item, idx) => (
              <View
                key={idx}
                style={[
                  styles.budgetRow,
                  idx < selected.budgetItems.length - 1 && styles.budgetRowBorder,
                ]}
              >
                <Text style={styles.budgetLabel}>{item.label}</Text>
                <Text style={styles.budgetAmount}>
                  {formatIdrDisplay(item.amountIdr)}
                </Text>
              </View>
            ))}
          </View>
        </View>

        {/* FORMULIR SEDEKAH SEKARANG */}
        <View style={styles.glassCard}>
          <View style={[styles.badgeSuccess, { marginBottom: 8 }]}>
            <Ionicons name="qr-code" size={12} color={mobileTheme.successText} />
            <Text style={styles.badgeSuccessText}>
              QRIS Merchant · Rp0 Biaya Donatur
            </Text>
          </View>
          <Text style={styles.heading}>Sedekah Sekarang</Text>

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
              <Text style={styles.alertText}>{feedback.text}</Text>
            </View>
          )}

          <Text style={styles.fieldLabel}>Pilih nominal cepat</Text>
          <View style={styles.chipRow}>
            {IDR_QUICK_AMOUNTS.map((amt) => {
              const str = amt.toString(10);
              const active = amountStr === str;
              return (
                <Pressable
                  key={str}
                  style={[styles.pillChip, active && styles.pillChipActive]}
                  onPress={() => {
                    setAmountStr(str);
                    idemKeyRef.current = makeIdemKey();
                  }}
                >
                  <Text
                    style={[
                      styles.pillChipText,
                      active && styles.pillChipTextActive,
                    ]}
                  >
                    {formatIdrDisplay(amt)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.fieldLabel}>
            Atau ketik nominal bebas (mulai Rp1 — boleh Rp1.000)
          </Text>
          <TextInput
            style={styles.input}
            keyboardType="numeric"
            placeholder="Contoh: 1000"
            placeholderTextColor={mobileTheme.textMuted}
            value={amountStr}
            onChangeText={(t) => {
              setAmountStr(t.replace(/[^0-9]/g, ''));
              idemKeyRef.current = makeIdemKey();
            }}
          />

          <Pressable
            style={[
              styles.anonToggle,
              anonymous && styles.anonToggleActive,
            ]}
            onPress={() => {
              setAnonymous((prev) => !prev);
              idemKeyRef.current = makeIdemKey();
            }}
          >
            <Ionicons
              name={anonymous ? 'checkbox' : 'square-outline'}
              size={20}
              color={anonymous ? mobileTheme.primary : mobileTheme.textMuted}
            />
            <Text style={styles.anonToggleText}>
              Sembunyikan nama saya sebagai &ldquo;Hamba Allah&rdquo;
            </Text>
          </Pressable>

          <Text style={styles.fieldLabel}>
            Doa atau pesan opsional ({message.length}/250)
          </Text>
          <TextInput
            style={[styles.input, { minHeight: 72, textAlignVertical: 'top' }]}
            multiline
            maxLength={250}
            value={message}
            onChangeText={(t) => {
              setMessage(t);
              idemKeyRef.current = makeIdemKey();
            }}
            placeholder="Tulis doa terbaik Anda..."
            placeholderTextColor={mobileTheme.textMuted}
          />

          <View style={styles.summaryBox}>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Nominal sedekah</Text>
              <Text style={styles.summaryVal}>
                {formatIdrDisplay(
                  /^[1-9][0-9]*$/.test(amountStr) ? amountStr : '0',
                )}
              </Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Biaya dibayar donatur</Text>
              <Text style={styles.summaryVal}>Rp0</Text>
            </View>
          </View>

          <LiquidGlassButton
            title={
              user
                ? `Bayar via QRIS (${formatIdrDisplay(/^[1-9][0-9]*$/.test(amountStr) ? amountStr : '0')})`
                : 'Masuk untuk Melanjutkan Sedekah'
            }
            variant="primary"
            leftIcon={user ? 'qr-code-outline' : 'log-in-outline'}
            rightIcon="arrow-forward"
            loading={busy}
            onPress={handleCreateOrder}
          />
        </View>

        {/* TRANSPARANSI PENYALURAN (U08) & LAPORAN */}
        <View style={styles.glassCard}>
          <Text style={styles.subHeading}>Transparansi Penyaluran Dana</Text>
          {transparency ? (
            <>
              <Text style={styles.meta}>
                Dana Tersalurkan: {formatIdrDisplay(transparency.paidOutIdr)} ·
                Laporan Disetujui:{' '}
                {formatIdrDisplay(transparency.approvedUsageIdr)}
              </Text>
              {transparency.usageReports.length === 0 ? (
                <Text style={styles.mutedText}>
                  Belum ada laporan penggunaan dana yang diterbitkan.
                </Text>
              ) : (
                transparency.usageReports.slice(0, 4).map((r) => (
                  <View key={r.id} style={styles.usageItem}>
                    <Text style={styles.usageAmount}>
                      {formatIdrDisplay(r.amountIdr)}
                    </Text>
                    <Text style={styles.body}>{r.publicSummary}</Text>
                  </View>
                ))
              )}
            </>
          ) : (
            <Text style={styles.mutedText}>Memuat ringkasan transparansi...</Text>
          )}

          <Pressable
            style={[styles.buttonSecondary, { marginTop: 12 }]}
            onPress={() => setShowAbuseForm((prev) => !prev)}
          >
            <Ionicons
              name="flag-outline"
              size={15}
              color={mobileTheme.textSecondary}
            />
            <Text style={styles.buttonSecondaryText}>
              {showAbuseForm
                ? 'Tutup Form Laporan'
                : 'Laporkan Dugaan Penyalahgunaan'}
            </Text>
          </Pressable>

          {showAbuseForm && (
            <View style={{ marginTop: 12 }}>
              <TextInput
                style={[styles.input, { minHeight: 74, textAlignVertical: 'top' }]}
                multiline
                value={abuseSummary}
                onChangeText={setAbuseSummary}
                placeholder="Uraikan temuan (min. 20 karakter)..."
                placeholderTextColor={mobileTheme.textMuted}
              />
              <Pressable
                style={styles.buttonSecondary}
                disabled={busy || abuseSummary.trim().length < 20}
                onPress={async () => {
                  setBusy(true);
                  try {
                    const res = await mobileCampaignApi.submitAbuseReport(
                      selected.slug,
                      {
                        reasonCategory: 'PENYALAHGUNAAN_DANA',
                        summary: abuseSummary.trim(),
                      },
                    );
                    setAbuseSummary('');
                    setShowAbuseForm(false);
                    setFeedback({
                      type: 'success',
                      text: `Laporan diterima! ID Kasus: ${res.caseId}`,
                    });
                  } catch (err) {
                    setFeedback({
                      type: 'danger',
                      text:
                        err instanceof Error
                          ? err.message
                          : 'Gagal mengirim laporan',
                    });
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <Text style={styles.buttonSecondaryText}>Kirim Laporan</Text>
              </Pressable>
            </View>
          )}
        </View>
      </View>
    );
  }

  // ==================== KATALOG JELAJAHI KAMPANYE ====================
  return (
    <View style={{ gap: 14 }}>
      <View style={styles.glassCard}>
        <View style={[styles.badgeSuccess, { marginBottom: 8 }]}>
          <Ionicons
            name="shield-checkmark"
            size={12}
            color={mobileTheme.successText}
          />
          <Text style={styles.badgeSuccessText}>
            Katalog Publik Terverifikasi
          </Text>
        </View>
        <Text style={styles.heading}>Jelajahi Kampanye Aktif</Text>

        <View style={styles.searchWrap}>
          <Ionicons
            name="search"
            size={17}
            color={mobileTheme.textMuted}
            style={{ marginRight: 8 }}
          />
          <TextInput
            style={styles.searchInput}
            value={query}
            onChangeText={setQuery}
            placeholder="Cari air bersih, beasiswa, darurat..."
            placeholderTextColor={mobileTheme.textMuted}
          />
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingTop: 2 }}
        >
          <Pressable
            style={[styles.pillChip, !category && styles.pillChipActive]}
            onPress={() => setCategory('')}
          >
            <Text
              style={[
                styles.pillChipText,
                !category && styles.pillChipTextActive,
              ]}
            >
              Semua
            </Text>
          </Pressable>
          {CAMPAIGN_CATEGORIES.map((cat) => (
            <Pressable
              key={cat}
              style={[
                styles.pillChip,
                category === cat && styles.pillChipActive,
              ]}
              onPress={() => setCategory(cat)}
            >
              <Text
                style={[
                  styles.pillChipText,
                  category === cat && styles.pillChipTextActive,
                ]}
              >
                {cat}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      {loadingList ? (
        <View style={[styles.glassCard, { alignItems: 'center', padding: 28 }]}>
          <ActivityIndicator color={mobileTheme.primary} />
          <Text style={[styles.mutedText, { marginTop: 8 }]}>
            Memuat kampanye aktif...
          </Text>
        </View>
      ) : campaigns.length === 0 ? (
        <View style={[styles.glassCard, { alignItems: 'center', padding: 26 }]}>
          <Text style={[styles.mutedText, { textAlign: 'center' }]}>
            Belum ada kampanye aktif yang cocok dengan filter Anda.
          </Text>
          {(query.length > 0 || category.length > 0) && (
            <Pressable
              style={[styles.buttonSecondary, { marginTop: 12, paddingHorizontal: 18 }]}
              onPress={() => {
                setQuery('');
                setCategory('');
              }}
            >
              <Text style={styles.buttonSecondaryText}>Reset Filter</Text>
            </Pressable>
          )}
        </View>
      ) : (
        campaigns.map((c) => {
          const coverUrl = c.publicPhotos[0]
            ? resolveMobileAssetUrl(c.publicPhotos[0].url)
            : null;
          return (
            <SpringPressable
              key={c.id}
              style={styles.campaignCard}
              onPress={() => {
                setSelected(c);
                setActivePhotoIndex(0);
                idemKeyRef.current = makeIdemKey();
              }}
            >
              <View style={styles.campaignCover}>
                {coverUrl ? (
                  <Image
                    source={{ uri: coverUrl }}
                    style={styles.campaignCoverImg}
                    resizeMode="cover"
                  />
                ) : (
                  <View style={styles.campaignCoverFallback}>
                    <Image
                      source={BRAND_LOGO}
                      style={styles.coverFallbackLogo}
                      resizeMode="cover"
                    />
                    <Text style={styles.campaignCoverFallbackText}>
                      Kampanye Terverifikasi
                    </Text>
                  </View>
                )}
                <View style={styles.campaignCoverScrim} />
                <View style={styles.campaignCoverOverlay}>
                  <View style={styles.badgeRow}>
                    <View style={styles.badgeInfo}>
                      <Text style={styles.badgeInfoText}>{c.category}</Text>
                    </View>
                    <View style={styles.badgeSuccess}>
                      <Ionicons
                        name="shield-checkmark"
                        size={11}
                        color={mobileTheme.successText}
                      />
                      <Text style={styles.badgeSuccessText}>Terverifikasi</Text>
                    </View>
                  </View>
                  {c.publicPhotos.length > 1 && (
                    <View style={styles.photoCountBadge}>
                      <Ionicons name="images" size={11} color="#ffffff" />
                      <Text style={styles.photoCountText}>
                        {c.publicPhotos.length} Foto
                      </Text>
                    </View>
                  )}
                </View>
              </View>

              <View style={styles.campaignBody}>
                <Text style={styles.campaignTitle} numberOfLines={2}>
                  {c.title}
                </Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {c.organizerDisplayName} · {c.maskedBeneficiaryLabel} ·{' '}
                  {c.generalLocation}
                </Text>

                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.min(100, Math.max(2, c.progressBarPercent))}%`,
                      },
                    ]}
                  />
                </View>

                <View style={styles.statsRow}>
                  <Text style={styles.raisedText}>
                    {formatIdrDisplay(c.raisedIdr)}{' '}
                    <Text style={{ color: mobileTheme.primary }}>
                      ({c.progressPercent}%)
                    </Text>
                  </Text>
                  <Text style={styles.targetText}>
                    Target {formatIdrDisplay(c.targetIdr)}
                  </Text>
                </View>

                <View style={styles.cardCtaBar}>
                  <Text style={styles.cardCtaText}>
                    Lihat Detail &amp; Sedekah
                  </Text>
                  <Ionicons name="arrow-forward" size={15} color="#ffffff" />
                </View>
              </View>
            </SpringPressable>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  glassCard: {
    backgroundColor: mobileTheme.surface,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: mobileTheme.glassBorder,
    padding: 18,
    ...mobileTheme.cardShadow,
  },
  backPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: mobileTheme.glassBg,
    borderWidth: 1.5,
    borderColor: mobileTheme.glassBorder,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    ...mobileTheme.cardShadow,
  },
  backPillText: {
    fontSize: 13,
    fontWeight: '700',
    color: mobileTheme.primaryDeep,
  },
  heading: {
    fontSize: 19,
    fontWeight: '800',
    color: mobileTheme.text,
    marginBottom: 8,
    letterSpacing: -0.3,
  },
  subHeading: {
    fontSize: 15.5,
    fontWeight: '800',
    color: mobileTheme.text,
    marginBottom: 6,
  },
  detailTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: mobileTheme.text,
    lineHeight: 26,
    marginBottom: 6,
  },
  purposeText: {
    fontSize: 14,
    fontWeight: '700',
    color: mobileTheme.text,
    marginBottom: 6,
    lineHeight: 20,
  },
  body: {
    fontSize: 13.5,
    color: mobileTheme.textSecondary,
    lineHeight: 21,
    marginBottom: 8,
  },
  meta: {
    fontSize: 12,
    color: mobileTheme.textMuted,
    marginBottom: 8,
    lineHeight: 17,
  },
  mutedText: {
    fontSize: 13,
    color: mobileTheme.textMuted,
  },
  fieldLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: mobileTheme.textSecondary,
    marginBottom: 6,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderWidth: 1.5,
    borderColor: mobileTheme.borderStrong,
    borderRadius: 14,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 14,
    color: mobileTheme.text,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  pillChip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: mobileTheme.border,
    backgroundColor: '#ffffff',
  },
  pillChipActive: {
    backgroundColor: mobileTheme.primary,
    borderColor: mobileTheme.primary,
  },
  pillChipText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: mobileTheme.text,
  },
  pillChipTextActive: {
    color: '#ffffff',
  },
  input: {
    borderWidth: 1.5,
    borderColor: mobileTheme.borderStrong,
    borderRadius: 13,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 14.5,
    marginBottom: 12,
    backgroundColor: '#ffffff',
    color: mobileTheme.text,
  },
  anonToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 11,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: mobileTheme.border,
    backgroundColor: '#f8fafc',
    marginBottom: 12,
  },
  anonToggleActive: {
    backgroundColor: mobileTheme.mintBg,
    borderColor: mobileTheme.mintBorder,
  },
  anonToggleText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: mobileTheme.text,
  },
  summaryBox: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: mobileTheme.border,
    borderRadius: 14,
    padding: 13,
    gap: 6,
    marginBottom: 14,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  summaryLabel: {
    fontSize: 13,
    color: mobileTheme.textMuted,
  },
  summaryVal: {
    fontSize: 13.5,
    fontWeight: '800',
    color: mobileTheme.text,
  },
  campaignCard: {
    backgroundColor: mobileTheme.surfaceSolid,
    borderRadius: 22,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: mobileTheme.glassBorder,
    ...mobileTheme.cardShadow,
  },
  campaignCover: {
    height: 176,
    backgroundColor: mobileTheme.primaryDeep,
    position: 'relative',
    justifyContent: 'flex-end',
  },
  campaignCoverImg: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
  },
  campaignCoverFallback: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#016559',
  },
  coverFallbackLogo: {
    width: 72,
    height: 72,
    borderRadius: 18,
  },
  campaignCoverFallbackText: {
    color: 'rgba(236, 253, 245, 0.88)',
    fontSize: 12,
    fontWeight: '700',
  },
  campaignCoverScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(4, 32, 24, 0.24)',
  },
  campaignCoverOverlay: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    gap: 8,
  },
  campaignBody: {
    padding: 16,
    gap: 6,
  },
  campaignTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: mobileTheme.text,
    lineHeight: 22,
  },
  detailHeroFrame: {
    height: 214,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: mobileTheme.primaryDeep,
    marginBottom: 12,
    position: 'relative',
  },
  detailHeroImg: {
    width: '100%',
    height: '100%',
  },
  detailHeroCounter: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    backgroundColor: 'rgba(15, 23, 42, 0.74)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  thumbWrap: {
    width: 78,
    height: 54,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  thumbWrapActive: {
    borderColor: mobileTheme.primary,
  },
  thumbImg: {
    width: '100%',
    height: '100%',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  badgeSuccess: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    backgroundColor: mobileTheme.successBg,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeSuccessText: {
    color: mobileTheme.successText,
    fontSize: 11,
    fontWeight: '700',
  },
  badgeInfo: {
    backgroundColor: mobileTheme.infoBg,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeInfoText: {
    color: mobileTheme.infoText,
    fontSize: 11,
    fontWeight: '700',
  },
  photoCountBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(15, 23, 42, 0.74)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  photoCountText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700',
  },
  progressTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: '#e2e8f0',
    overflow: 'hidden',
    marginVertical: 6,
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: mobileTheme.primary,
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 2,
  },
  raisedText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: mobileTheme.text,
  },
  targetText: {
    fontSize: 12,
    color: mobileTheme.textMuted,
  },
  cardCtaBar: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: mobileTheme.primary,
    paddingVertical: 11,
    borderRadius: 13,
  },
  cardCtaText: {
    color: '#ffffff',
    fontSize: 13.5,
    fontWeight: '700',
  },
  metricGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  metricTile: {
    width: '48%',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: mobileTheme.border,
    borderRadius: 13,
    padding: 11,
  },
  metricLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: mobileTheme.textMuted,
    marginBottom: 3,
  },
  metricValue: {
    fontSize: 14,
    fontWeight: '800',
    color: mobileTheme.text,
  },
  divider: {
    height: 1,
    backgroundColor: mobileTheme.border,
    marginVertical: 16,
  },
  storyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  storyTogglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: mobileTheme.mintBg,
    borderWidth: 1,
    borderColor: mobileTheme.mintBorder,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  storyToggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: mobileTheme.primary,
  },
  storyCollapsedBox: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: mobileTheme.border,
    borderRadius: 14,
    padding: 13,
  },
  storyExpandedBox: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: mobileTheme.mintBorder,
    borderRadius: 14,
    padding: 14,
  },
  readMoreInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 8,
  },
  budgetBox: {
    borderWidth: 1,
    borderColor: mobileTheme.border,
    borderRadius: 13,
    overflow: 'hidden',
    backgroundColor: '#ffffff',
  },
  budgetRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  budgetRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: mobileTheme.border,
  },
  budgetLabel: {
    flex: 1,
    fontSize: 13,
    color: mobileTheme.textSecondary,
  },
  budgetAmount: {
    fontSize: 13,
    fontWeight: '800',
    color: mobileTheme.text,
  },
  usageItem: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 11,
    marginTop: 8,
    borderWidth: 1,
    borderColor: mobileTheme.border,
  },
  usageAmount: {
    fontSize: 14,
    fontWeight: '800',
    color: mobileTheme.primary,
    marginBottom: 3,
  },
  qrisAmountBox: {
    backgroundColor: mobileTheme.mintBg,
    borderWidth: 1.5,
    borderColor: mobileTheme.mintBorder,
    borderRadius: 16,
    padding: 15,
    marginVertical: 12,
  },
  qrisAmountLabel: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#065f46',
    letterSpacing: 0.4,
  },
  qrisAmountValue: {
    fontSize: 26,
    fontWeight: '800',
    color: '#064e3b',
    marginTop: 4,
  },
  qrisAmountSub: {
    fontSize: 12,
    color: '#065f46',
    marginTop: 6,
  },
  qrFrame: {
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: mobileTheme.border,
    padding: 18,
    marginBottom: 14,
  },
  qrTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: mobileTheme.primary,
    letterSpacing: 0.7,
    marginBottom: 12,
  },
  qrImage: {
    width: 236,
    height: 236,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#ffffff',
  },
  alertBox: {
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    borderLeftWidth: 4,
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
    color: mobileTheme.text,
  },
  buttonPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: mobileTheme.primary,
    paddingVertical: 13,
    borderRadius: 14,
  },
  buttonPrimaryText: {
    color: '#ffffff',
    fontWeight: '800',
    fontSize: 14,
  },
  buttonSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#ffffff',
    borderWidth: 1.5,
    borderColor: mobileTheme.borderStrong,
    paddingVertical: 11,
    borderRadius: 14,
  },
  buttonSecondaryText: {
    color: mobileTheme.text,
    fontWeight: '700',
    fontSize: 13,
  },
  receiptCard: {
    backgroundColor: '#f8fafc',
    borderWidth: 1.5,
    borderColor: mobileTheme.mintBorder,
    borderRadius: 16,
    padding: 15,
    marginBottom: 14,
  },
  receiptHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 10,
    marginBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: mobileTheme.border,
  },
  receiptHeaderText: {
    fontSize: 14.5,
    fontWeight: '800',
    color: mobileTheme.primaryDeep,
  },
  receiptRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  receiptLabel: {
    fontSize: 12.5,
    color: mobileTheme.textMuted,
    fontWeight: '600',
  },
  receiptValue: {
    flex: 1,
    textAlign: 'right',
    fontSize: 12.5,
    color: mobileTheme.text,
    fontWeight: '700',
  },
});
