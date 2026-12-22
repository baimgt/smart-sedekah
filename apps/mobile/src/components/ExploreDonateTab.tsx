import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Linking,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  CAMPAIGN_CATEGORIES,
  IDR_QUICK_AMOUNTS,
  designTokens,
  formatIdrDisplay,
  type CampaignPublicDto,
  type CampaignTransparencyDto,
  type DonationDetailDto,
  type UserProfileDto,
} from '@smart-sedekah/shared';
import { mobileCampaignApi } from '../lib/campaign-api';

interface ExploreDonateTabProps {
  user: UserProfileDto | null;
  onRequireLogin: () => void;
  onOpenHistory: () => void;
}

function makeIdemKey(): string {
  return `ss-mob-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function ExploreDonateTab({
  user,
  onRequireLogin,
  onOpenHistory,
}: ExploreDonateTabProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [campaigns, setCampaigns] = useState<CampaignPublicDto[]>([]);
  const [selected, setSelected] = useState<CampaignPublicDto | null>(null);
  const [transparency, setTransparency] =
    useState<CampaignTransparencyDto | null>(null);
  const [abuseSummary, setAbuseSummary] = useState('');
  const [showAbuseForm, setShowAbuseForm] = useState(false);
  const [activeDonation, setActiveDonation] =
    useState<DonationDetailDto | null>(null);

  // U03 form state
  const [amountStr, setAmountStr] = useState('25000');
  const [anonymous, setAnonymous] = useState(true);
  const [message, setMessage] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const idemKeyRef = useRef<string>(makeIdemKey());

  const loadCampaigns = useCallback(async () => {
    try {
      const res = await mobileCampaignApi.listPublic({ q: query, category });
      setCampaigns(res.items);
    } catch {
      setCampaigns([]);
    }
  }, [query, category]);

  useEffect(() => {
    void loadCampaigns();
  }, [loadCampaigns]);

  useEffect(() => {
    if (selected) {
      mobileCampaignApi
        .getTransparency(selected.slug)
        .then((t) => setTransparency(t))
        .catch(() => setTransparency(null));
    } else {
      setTransparency(null);
      setShowAbuseForm(false);
    }
  }, [selected]);

  const handleCreateOrder = async () => {
    if (!selected) return;
    if (!user) {
      onRequireLogin();
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const donation = await mobileCampaignApi.createDonation(
        {
          campaignId: selected.id,
          amountIdr: amountStr,
          anonymous,
          message: message.trim() || undefined,
        },
        idemKeyRef.current,
      );
      setActiveDonation(donation);
      if (donation.checkoutUrl) {
        await Linking.openURL(donation.checkoutUrl).catch(() => undefined);
      }
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Gagal membuat pesanan donasi',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCheckStatus = async () => {
    if (!activeDonation) return;
    setBusy(true);
    setFeedback(null);
    try {
      const fresh = await mobileCampaignApi.checkDonationStatus(
        activeDonation.id,
      );
      setActiveDonation(fresh);
      setFeedback(`Status server terbaru: ${fresh.status}`);
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Gagal memeriksa status',
      );
    } finally {
      setBusy(false);
    }
  };

  if (activeDonation) {
    return (
      <View style={styles.card}>
        <Text style={styles.heading}>Status Pembayaran (U04)</Text>
        <Text style={styles.meta}>Order ID: {activeDonation.orderId}</Text>
        <Text style={styles.label}>{activeDonation.campaignTitle}</Text>
        <Text style={styles.body}>
          Total: {formatIdrDisplay(activeDonation.grossIdr)} • Status:{' '}
          {activeDonation.status === 'PENDING'
            ? 'Menunggu konfirmasi'
            : activeDonation.status}
        </Text>
        {feedback && <Text style={styles.feedback}>{feedback}</Text>}

        {activeDonation.status === 'PENDING' && activeDonation.checkoutUrl && (
          <Pressable
            style={[styles.buttonPrimary, { marginBottom: 8 }]}
            onPress={() => void Linking.openURL(activeDonation.checkoutUrl!)}
          >
            <Text style={styles.buttonPrimaryText}>Buka QRIS Pembayaran</Text>
          </Pressable>
        )}

        <Pressable
          style={[styles.buttonSecondary, { marginBottom: 8 }]}
          disabled={busy}
          onPress={handleCheckStatus}
        >
          <Text style={styles.buttonSecondaryText}>
            {busy ? 'Memeriksa...' : 'Cek Status Server'}
          </Text>
        </Pressable>

        <Pressable
          style={[styles.buttonSecondary, { marginBottom: 8 }]}
          onPress={onOpenHistory}
        >
          <Text style={styles.buttonSecondaryText}>Lihat Riwayat &amp; Bukti Donasi</Text>
        </Pressable>

        <Pressable
          style={styles.buttonSecondary}
          onPress={() => {
            setActiveDonation(null);
            idemKeyRef.current = makeIdemKey();
          }}
        >
          <Text style={styles.buttonSecondaryText}>← Kembali ke Detail</Text>
        </Pressable>
      </View>
    );
  }

  if (selected) {
    return (
      <View style={styles.card}>
        <Pressable
          style={[styles.buttonSecondary, { marginBottom: 12 }]}
          onPress={() => setSelected(null)}
        >
          <Text style={styles.buttonSecondaryText}>← Kembali ke Katalog</Text>
        </Pressable>

        <Text style={styles.heading}>{selected.title}</Text>
        <Text style={styles.meta}>
          {selected.category} • {selected.organizerDisplayName} •{' '}
          {selected.maskedBeneficiaryLabel}
        </Text>
        <Text style={styles.body}>
          Terkumpul: {formatIdrDisplay(selected.raisedIdr)} ({selected.progressPercent}%) / Target{' '}
          {formatIdrDisplay(selected.targetIdr)}
        </Text>
        <Text style={styles.body}>{selected.purpose}</Text>

        {feedback && <Text style={styles.feedback}>{feedback}</Text>}

        <Text style={styles.label}>Pilih Nominal Cepat (U03)</Text>
        <View style={styles.row}>
          {IDR_QUICK_AMOUNTS.map((amt) => {
            const str = amt.toString(10);
            return (
              <Pressable
                key={str}
                style={[styles.chip, amountStr === str && styles.chipActive]}
                onPress={() => {
                  setAmountStr(str);
                  idemKeyRef.current = makeIdemKey();
                }}
              >
                <Text
                  style={[
                    styles.chipText,
                    amountStr === str && styles.chipTextActive,
                  ]}
                >
                  {formatIdrDisplay(amt)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.label}>Atau Nominal Manual (bebas mulai Rp1)</Text>
        <TextInput
          style={styles.input}
          keyboardType="numeric"
          value={amountStr}
          onChangeText={(t) => {
            setAmountStr(t.replace(/[^0-9]/g, ''));
            idemKeyRef.current = makeIdemKey();
          }}
        />

        <Pressable
          style={[styles.chip, anonymous && styles.chipActive, { marginBottom: 10 }]}
          onPress={() => {
            setAnonymous((prev) => !prev);
            idemKeyRef.current = makeIdemKey();
          }}
        >
          <Text style={[styles.chipText, anonymous && styles.chipTextActive]}>
            {anonymous ? '✓ ' : ''}Sembunyikan nama sebagai Hamba Allah
          </Text>
        </Pressable>

        <Text style={styles.label}>Doa / Pesan Opsional (maks. 250 karakter)</Text>
        <TextInput
          style={styles.input}
          maxLength={250}
          value={message}
          onChangeText={(t) => {
            setMessage(t);
            idemKeyRef.current = makeIdemKey();
          }}
          placeholder="Hanya terlihat oleh Anda & penggalang"
        />

        <Text style={styles.meta}>
          Biaya donatur: Rp0 • Total debit: {formatIdrDisplay(/^[1-9][0-9]*$/.test(amountStr) ? amountStr : '0')}
        </Text>

        <Pressable
          style={styles.buttonPrimary}
          disabled={busy}
          onPress={handleCreateOrder}
        >
          <Text style={styles.buttonPrimaryText}>
            {busy
              ? 'Menyiapkan QRIS...'
              : user
                ? 'Sedekah Sekarang via QRIS →'
                : 'Masuk untuk Melanjutkan →'}
          </Text>
        </Pressable>

        {transparency && (
          <View style={{ marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: designTokens.colors.border }}>
            <Text style={styles.label}>Transparansi Penyaluran (U08)</Text>
            <Text style={styles.meta}>
              Tersalurkan: {formatIdrDisplay(transparency.paidOutIdr)} • Penggunaan Disetujui:{' '}
              {formatIdrDisplay(transparency.approvedUsageIdr)}
            </Text>
            {transparency.usageReports.slice(0, 3).map((r) => (
              <Text key={r.id} style={styles.body}>
                • {formatIdrDisplay(r.amountIdr)} — {r.publicSummary}
              </Text>
            ))}
          </View>
        )}

        <Pressable
          style={[styles.buttonSecondary, { marginTop: 10 }]}
          onPress={() => setShowAbuseForm((prev) => !prev)}
        >
          <Text style={styles.buttonSecondaryText}>
            {showAbuseForm ? 'Tutup Form Laporan' : 'Laporkan Dugaan Penyalahgunaan'}
          </Text>
        </Pressable>

        {showAbuseForm && (
          <View style={{ marginTop: 10 }}>
            <TextInput
              style={[styles.input, { minHeight: 70, textAlignVertical: 'top' }]}
              multiline
              value={abuseSummary}
              onChangeText={setAbuseSummary}
              placeholder="Uraikan temuan (min. 20 karakter)..."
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
                  setFeedback(`Laporan diterima! ID Kasus: ${res.caseId}`);
                } catch (err) {
                  setFeedback(
                    err instanceof Error ? err.message : 'Gagal mengirim laporan',
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Text style={styles.buttonSecondaryText}>Kirim Laporan (A02a)</Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Jelajahi Kampanye Aktif (U02)</Text>
      <TextInput
        style={styles.input}
        value={query}
        onChangeText={setQuery}
        placeholder="Cari judul kampanye..."
      />

      <View style={styles.row}>
        <Pressable
          style={[styles.chip, !category && styles.chipActive]}
          onPress={() => setCategory('')}
        >
          <Text style={[styles.chipText, !category && styles.chipTextActive]}>
            Semua
          </Text>
        </Pressable>
        {CAMPAIGN_CATEGORIES.map((cat) => (
          <Pressable
            key={cat}
            style={[styles.chip, category === cat && styles.chipActive]}
            onPress={() => setCategory(cat)}
          >
            <Text
              style={[styles.chipText, category === cat && styles.chipTextActive]}
            >
              {cat}
            </Text>
          </Pressable>
        ))}
      </View>

      {campaigns.length === 0 ? (
        <View>
          <Text style={styles.body}>
            Tidak ada kampanye aktif yang cocok dengan pencarian Anda.
          </Text>
          {(query.length > 0 || category.length > 0) && (
            <Pressable
              style={styles.buttonSecondary}
              onPress={() => {
                setQuery('');
                setCategory('');
              }}
            >
              <Text style={styles.buttonSecondaryText}>Hapus Filter</Text>
            </Pressable>
          )}
        </View>
      ) : (
        campaigns.map((c) => (
          <Pressable
            key={c.id}
            style={styles.itemCard}
            onPress={() => {
              setSelected(c);
              idemKeyRef.current = makeIdemKey();
            }}
          >
            <Text style={styles.label}>{c.title}</Text>
            <Text style={styles.meta}>
              {c.category} • {c.maskedBeneficiaryLabel} • Terkumpul{' '}
              {formatIdrDisplay(c.raisedIdr)} ({c.progressPercent}%)
            </Text>
          </Pressable>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: designTokens.colors.surface,
    borderRadius: designTokens.radius.lg,
    borderWidth: 1,
    borderColor: designTokens.colors.border,
    padding: 16,
  },
  heading: {
    fontSize: 18,
    fontWeight: '700',
    color: designTokens.colors.textPrimary,
    marginBottom: 8,
  },
  body: {
    fontSize: 14,
    color: designTokens.colors.textSecondary,
    marginBottom: 10,
    lineHeight: 20,
  },
  meta: {
    fontSize: 12,
    color: designTokens.colors.textSecondary,
    marginBottom: 8,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: designTokens.colors.textPrimary,
    marginBottom: 4,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 7,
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
    fontSize: 12,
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
    paddingVertical: 9,
    fontSize: 14,
    marginBottom: 10,
    backgroundColor: designTokens.colors.surface,
    color: designTokens.colors.textPrimary,
  },
  itemCard: {
    borderWidth: 1,
    borderColor: designTokens.colors.border,
    borderRadius: designTokens.radius.md,
    padding: 12,
    marginBottom: 10,
  },
  feedback: {
    backgroundColor: designTokens.colors.infoBg,
    color: designTokens.colors.infoText,
    padding: 10,
    borderRadius: 8,
    marginBottom: 10,
    fontSize: 13,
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
    fontSize: 14,
  },
  buttonSecondary: {
    borderWidth: 1,
    borderColor: designTokens.colors.border,
    paddingVertical: 10,
    borderRadius: designTokens.radius.md,
    alignItems: 'center',
  },
  buttonSecondaryText: {
    color: designTokens.colors.textPrimary,
    fontWeight: '600',
    fontSize: 13,
  },
});
