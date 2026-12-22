import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import {
  CAMPAIGN_CATEGORIES,
  CAMPAIGN_REVISION_FIELD_LABELS,
  CAMPAIGN_UPLOAD_LIMITS,
  DOCUMENT_TYPE_LABELS,
  PRIVACY_DISCLOSURE_COPY,
  designTokens,
  formatIdrDisplay,
  validateBudgetMatchesTarget,
  type BudgetItemDto,
  type CampaignCategory,
  type CampaignOwnerDetailDto,
  type CampaignSummaryDto,
  type DocumentType,
  type NotificationDto,
  type UserProfileDto,
} from '@smart-sedekah/shared';
import { mobileCampaignApi } from '../lib/campaign-api';
import { mobileTheme } from '../theme';
import type { AuthScreenMode } from './AuthScreen';
import { LiquidGlassButton } from './LiquidGlassButton';

interface MyCampaignsTabProps {
  user: UserProfileDto | null;
  onOpenAuth: (mode: AuthScreenMode) => void;
  onOpenDonationHistory?: () => void;
}

export function MyCampaignsTab({
  user,
  onOpenAuth,
  onOpenDonationHistory,
}: MyCampaignsTabProps) {
  const [campaigns, setCampaigns] = useState<CampaignSummaryDto[]>([]);
  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [selected, setSelected] = useState<CampaignOwnerDetailDto | null>(null);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Form draf U06
  const [privacyAck, setPrivacyAck] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<CampaignCategory>('SOSIAL');
  const [purpose, setPurpose] = useState('');
  const [generalLocation, setGeneralLocation] = useState('');
  const [beneficiaryRelation, setBeneficiaryRelation] = useState('');
  const [maskedBeneficiaryLabel, setMaskedBeneficiaryLabel] = useState('');
  const [story, setStory] = useState('');
  const [targetIdr, setTargetIdr] = useState('0');
  const [endsAtDate, setEndsAtDate] = useState('');
  const [budgetItems, setBudgetItems] = useState<BudgetItemDto[]>([
    { label: '', amountIdr: '0' },
  ]);
  const [truthAccepted, setTruthAccepted] = useState(false);

  const loadList = useCallback(async () => {
    if (!user) return;
    try {
      const [mine, notifRes] = await Promise.all([
        mobileCampaignApi.listMine(),
        mobileCampaignApi.listNotifications(),
      ]);
      setCampaigns(mine);
      setNotifications(notifRes.items);
      setUnreadCount(notifRes.unreadCount);
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Gagal memuat daftar kampanye',
      );
    }
  }, [user]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const hydrateDetail = (data: CampaignOwnerDetailDto) => {
    const v = data.currentVersion;
    setSelected(data);
    setPrivacyAck(Boolean(v.privacyNoticeAcknowledgedAt));
    setTitle(v.title);
    setCategory(v.category);
    setPurpose(v.purpose);
    setGeneralLocation(v.generalLocation);
    setBeneficiaryRelation(v.beneficiaryRelation);
    setMaskedBeneficiaryLabel(v.maskedBeneficiaryLabel);
    setStory(v.story);
    setTargetIdr(v.targetIdr);
    setEndsAtDate(v.endsAt ? v.endsAt.slice(0, 10) : '');
    setBudgetItems(
      v.budgetItems.length > 0 ? v.budgetItems : [{ label: '', amountIdr: '0' }],
    );
    setTruthAccepted(v.truthDeclarationAccepted);
  };

  const openCampaign = async (id: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const detail = await mobileCampaignApi.getMine(id);
      hydrateDetail(detail);
      setStep(1);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal membuka kampanye');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateDraft = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const draft = await mobileCampaignApi.createDraft({});
      hydrateDetail(draft);
      setStep(1);
      await loadList();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal membuat draf');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!selected) return;
    setBusy(true);
    setFeedback(null);
    try {
      const validBudget = budgetItems
        .filter(
          (b) =>
            b.label.trim().length >= 2 && /^[1-9][0-9]*$/.test(b.amountIdr.trim()),
        )
        .map((b) => ({ label: b.label.trim(), amountIdr: b.amountIdr.trim() }));

      const updated = await mobileCampaignApi.updateDraft(selected.id, {
        title,
        category,
        purpose,
        generalLocation,
        beneficiaryRelation,
        maskedBeneficiaryLabel,
        story,
        targetIdr: /^(0|[1-9][0-9]*)$/.test(targetIdr) ? targetIdr : '0',
        endsAt: endsAtDate ? new Date(`${endsAtDate}T23:59:59.000Z`).toISOString() : null,
        budgetItems: validBudget,
        privacyNoticeAcknowledged: privacyAck,
        truthDeclarationAccepted: truthAccepted,
      });
      hydrateDetail(updated);
      setFeedback('Draf tersimpan dan tersinkronisasi lintas perangkat.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal menyimpan draf');
    } finally {
      setBusy(false);
    }
  };

  const handlePickAndUpload = async (docType: DocumentType) => {
    if (!selected) return;
    setFeedback(null);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/jpeg', 'image/png'],
        copyToCacheDirectory: true,
      });
      if (picked.canceled || !picked.assets?.[0]) {
        return;
      }
      const asset = picked.assets[0];
      setBusy(true);
      await handleSaveDraft();
      await mobileCampaignApi.uploadDocument({
        campaignId: selected.id,
        visibility: 'PRIVATE',
        docType,
        uri: asset.uri,
        fileName: asset.name,
        mimeType: asset.mimeType || 'application/octet-stream',
        sizeBytes: asset.size || 1,
      });
      const fresh = await mobileCampaignApi.getMine(selected.id);
      hydrateDetail(fresh);
      setFeedback(`Berkas ${asset.name} berhasil diunggah & lolos pemindaian.`);
    } catch (err) {
      setFeedback(
        err instanceof Error
          ? err.message
          : 'Unggahan gagal. Cukup ulangi berkas ini saja.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async () => {
    if (!selected) return;
    setBusy(true);
    setFeedback(null);
    try {
      await handleSaveDraft();
      const submitted = await mobileCampaignApi.submit(selected.id);
      hydrateDetail(submitted);
      setFeedback(
        `Berhasil dikirim! Nomor pengajuan: ${submitted.submissionNumber} (v${submitted.version}).`,
      );
      await loadList();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Pengiriman gagal');
    } finally {
      setBusy(false);
    }
  };

  const handleStartRevision = async () => {
    if (!selected) return;
    setBusy(true);
    setFeedback(null);
    try {
      const rev = await mobileCampaignApi.startRevision(selected.id);
      hydrateDetail(rev);
      setStep(2);
      setFeedback(`Versi revisi v${rev.version} siap diperbaiki.`);
      await loadList();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal membuat revisi');
    } finally {
      setBusy(false);
    }
  };

  const budgetCheck = useMemo(() => {
    try {
      return validateBudgetMatchesTarget(
        /^(0|[1-9][0-9]*)$/.test(targetIdr) ? targetIdr : '0',
        budgetItems.filter((b) => /^(0|[1-9][0-9]*)$/.test(b.amountIdr)),
      );
    } catch {
      return { valid: false, totalBudgetIdr: 0n, targetBigInt: 0n, diffIdr: 0n };
    }
  }, [budgetItems, targetIdr]);

  if (!user) {
    return (
      <View style={styles.card}>
        <Text style={styles.heading}>Kampanye Saya</Text>
        <Text style={styles.body}>
          Masuk atau daftar terlebih dahulu untuk membuat draf lintas perangkat,
          mengunggah 4 berkas wajib, dan memantau verifikasi kampanye Anda.
        </Text>
        <View style={{ gap: 10 }}>
          <LiquidGlassButton
            title="Masuk ke Akun"
            variant="primary"
            leftIcon="log-in-outline"
            rightIcon="arrow-forward"
            onPress={() => onOpenAuth('login')}
          />
          <LiquidGlassButton
            title="Daftar Akun Baru"
            variant="glass"
            leftIcon="person-add-outline"
            onPress={() => onOpenAuth('register')}
          />
        </View>
      </View>
    );
  }

  if (selected) {
    const isEditable = selected.currentVersion.lockedAt === null;
    const latestDecisionLog = selected.verificationLogs.find(
      (l) =>
        l.action === 'ADMIN_DECISION_NEEDS_REVISION' ||
        l.action === 'ADMIN_DECISION_REJECT',
    );

    return (
      <View style={styles.card}>
        <Pressable
          accessibilityRole="button"
          style={styles.buttonSecondary}
          onPress={() => {
            setSelected(null);
            void loadList();
          }}
        >
          <Text style={styles.buttonSecondaryText}>← Kembali ke Daftar</Text>
        </Pressable>

        <Text style={[styles.heading, { marginTop: 12 }]}>
          {selected.title || '(Draf Kampanye)'} · v{selected.version}
        </Text>
        <Text style={styles.meta}>
          Status: {selected.status} {selected.submissionNumber ? `• No. ${selected.submissionNumber}` : ''}
        </Text>

        {feedback && <Text style={styles.feedback}>{feedback}</Text>}

        {latestDecisionLog && (
          <View style={styles.warningBox}>
            <Text style={styles.label}>Catatan Keputusan / Revisi:</Text>
            {latestDecisionLog.publicNote && (
              <Text style={styles.body}>{latestDecisionLog.publicNote}</Text>
            )}
            {latestDecisionLog.fieldNotes
              .filter((f) => f.status === 'NEEDS_REVISION')
              .map((f, idx) => (
                <Text key={idx} style={styles.meta}>
                  • Kolom {CAMPAIGN_REVISION_FIELD_LABELS[f.field]}: {f.note || 'Perlu perbaikan'}
                </Text>
              ))}
            {latestDecisionLog.checks.map((c) => (
              <Text key={c.documentId} style={styles.meta}>
                • {DOCUMENT_TYPE_LABELS[c.docType]}: {c.status} {c.note ? `— ${c.note}` : ''}
              </Text>
            ))}
          </View>
        )}

        {isEditable ? (
          <View>
            <View style={styles.row}>
              {([1, 2, 3, 4] as const).map((n) => (
                <Pressable
                  key={n}
                  accessibilityRole="button"
                  style={[styles.chip, step === n && styles.chipActive]}
                  onPress={() => setStep(n)}
                >
                  <Text style={[styles.chipText, step === n && styles.chipTextActive]}>
                    Tahap {n}
                  </Text>
                </Pressable>
              ))}
            </View>

            {step === 1 && (
              <View>
                <Text style={styles.label}>{PRIVACY_DISCLOSURE_COPY.title}</Text>
                <Text style={styles.body}>{PRIVACY_DISCLOSURE_COPY.purpose}</Text>
                <Text style={styles.body}>{PRIVACY_DISCLOSURE_COPY.accessControl}</Text>
                <Text style={styles.body}>{PRIVACY_DISCLOSURE_COPY.retention}</Text>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: privacyAck }}
                  style={[styles.chip, privacyAck && styles.chipActive, { marginBottom: 12 }]}
                  onPress={() => setPrivacyAck((prev) => !prev)}
                >
                  <Text style={[styles.chipText, privacyAck && styles.chipTextActive]}>
                    {privacyAck ? '✓ ' : ''}Saya memahami &amp; menyetujui pemberitahuan privasi
                  </Text>
                </Pressable>
                <Pressable
                  style={styles.buttonPrimary}
                  disabled={!privacyAck || busy}
                  onPress={async () => {
                    await handleSaveDraft();
                    setStep(2);
                  }}
                >
                  <Text style={styles.buttonPrimaryText}>Simpan &amp; Lanjut Tahap 2</Text>
                </Pressable>
              </View>
            )}

            {step === 2 && (
              <View>
                <Text style={styles.label}>Judul Kampanye</Text>
                <TextInput style={styles.input} value={title} onChangeText={setTitle} placeholder="Min. 10 karakter" />

                <Text style={styles.label}>Kategori</Text>
                <View style={styles.row}>
                  {CAMPAIGN_CATEGORIES.map((cat) => (
                    <Pressable
                      key={cat}
                      style={[styles.chip, category === cat && styles.chipActive]}
                      onPress={() => setCategory(cat)}
                    >
                      <Text style={[styles.chipText, category === cat && styles.chipTextActive]}>
                        {cat}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <Text style={styles.label}>Tujuan Penggalangan</Text>
                <TextInput style={styles.input} value={purpose} onChangeText={setPurpose} placeholder="Min. 15 karakter" />

                <Text style={styles.label}>Lokasi Umum (Kecamatan/Kota)</Text>
                <TextInput style={styles.input} value={generalLocation} onChangeText={setGeneralLocation} placeholder="Contoh: Kecamatan Cianjur" />

                <Text style={styles.label}>Hubungan dengan Penerima</Text>
                <TextInput style={styles.input} value={beneficiaryRelation} onChangeText={setBeneficiaryRelation} placeholder="Contoh: Pengurus RT 04" />

                <Text style={styles.label}>Label Penerima (Tersamarkan)</Text>
                <TextInput style={styles.input} value={maskedBeneficiaryLabel} onChangeText={setMaskedBeneficiaryLabel} placeholder="Contoh: Warga RT 04 (40 KK)" />

                <Text style={styles.label}>Cerita &amp; Rencana Penggunaan (Min. 50 karakter)</Text>
                <TextInput
                  style={[styles.input, { minHeight: 90, textAlignVertical: 'top' }]}
                  multiline
                  value={story}
                  onChangeText={setStory}
                  placeholder="Jelaskan kebutuhan dan jadwal penyaluran..."
                />

                <Text style={styles.label}>Target Dana Rupiah Bulat (tanpa titik)</Text>
                <TextInput
                  style={styles.input}
                  keyboardType="numeric"
                  value={targetIdr}
                  onChangeText={(t) => setTargetIdr(t.replace(/[^0-9]/g, ''))}
                />

                <Text style={styles.label}>Tanggal Berakhir (YYYY-MM-DD)</Text>
                <TextInput
                  style={styles.input}
                  value={endsAtDate}
                  onChangeText={setEndsAtDate}
                  placeholder="2027-06-30"
                />

                <Text style={styles.label}>Rincian Anggaran (Total harus == Target)</Text>
                {budgetItems.map((item, idx) => (
                  <View key={idx} style={{ marginBottom: 8 }}>
                    <TextInput
                      style={styles.input}
                      placeholder={`Pos anggaran ${idx + 1}`}
                      value={item.label}
                      onChangeText={(val) => {
                        const next = [...budgetItems];
                        next[idx] = { ...next[idx], label: val };
                        setBudgetItems(next);
                      }}
                    />
                    <TextInput
                      style={styles.input}
                      keyboardType="numeric"
                      placeholder="Nominal Rp"
                      value={item.amountIdr}
                      onChangeText={(val) => {
                        const next = [...budgetItems];
                        next[idx] = {
                          ...next[idx],
                          amountIdr: val.replace(/[^0-9]/g, ''),
                        };
                        setBudgetItems(next);
                      }}
                    />
                  </View>
                ))}
                <Pressable
                  style={[styles.buttonSecondary, { marginBottom: 10 }]}
                  onPress={() =>
                    setBudgetItems((prev) => [...prev, { label: '', amountIdr: '0' }])
                  }
                >
                  <Text style={styles.buttonSecondaryText}>+ Tambah Pos Anggaran</Text>
                </Pressable>

                <Text style={styles.meta}>
                  Total Anggaran: {formatIdrDisplay(budgetCheck.totalBudgetIdr)} / Target:{' '}
                  {formatIdrDisplay(budgetCheck.targetBigInt)}{' '}
                  {budgetCheck.valid ? '(Cocok)' : '(Belum cocok)'}
                </Text>

                <Pressable
                  style={[styles.buttonPrimary, { marginTop: 10 }]}
                  disabled={busy}
                  onPress={async () => {
                    await handleSaveDraft();
                    setStep(3);
                  }}
                >
                  <Text style={styles.buttonPrimaryText}>Simpan Draf &amp; Lanjut Berkas</Text>
                </Pressable>
              </View>
            )}

            {step === 3 && (
              <View>
                <Text style={styles.label}>
                  4 Kelompok Berkas Wajib (Maks. 5 MB PDF/JPEG/PNG, maks. 10 berkas)
                </Text>
                {CAMPAIGN_UPLOAD_LIMITS.MANDATORY_DOC_TYPES.map((docType) => {
                  const docs = selected.currentVersion.documents.filter(
                    (d) => d.docType === docType,
                  );
                  return (
                    <View key={docType} style={styles.docBox}>
                      <Text style={styles.label}>{DOCUMENT_TYPE_LABELS[docType]}</Text>
                      {docs.map((d) => (
                        <Text key={d.id} style={styles.meta}>
                          • {d.originalFileName} [{d.scanStatus}]
                        </Text>
                      ))}
                      <Pressable
                        style={[styles.buttonSecondary, { marginTop: 6 }]}
                        disabled={busy || !privacyAck}
                        onPress={() => void handlePickAndUpload(docType)}
                      >
                        <Text style={styles.buttonSecondaryText}>
                          Pilih &amp; Unggah {docType}
                        </Text>
                      </Pressable>
                    </View>
                  );
                })}
                <Pressable
                  style={styles.buttonPrimary}
                  onPress={() => setStep(4)}
                >
                  <Text style={styles.buttonPrimaryText}>Lanjut Pratinjau &amp; Kirim</Text>
                </Pressable>
              </View>
            )}

            {step === 4 && (
              <View>
                <Text style={styles.label}>Pratinjau Publik &amp; Pernyataan Kebenaran</Text>
                <Text style={styles.body}>
                  Judul: {title}{'\n'}
                  Target: {formatIdrDisplay(budgetCheck.targetBigInt)}{'\n'}
                  Penerima: {maskedBeneficiaryLabel} ({generalLocation}){'\n'}
                  Catatan: KTP dan surat resmi TIDAK pernah muncul di halaman publik.
                </Text>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: truthAccepted }}
                  style={[styles.chip, truthAccepted && styles.chipActive, { marginBottom: 12 }]}
                  onPress={() => setTruthAccepted((prev) => !prev)}
                >
                  <Text style={[styles.chipText, truthAccepted && styles.chipTextActive]}>
                    {truthAccepted ? '✓ ' : ''}Saya menyatakan seluruh data &amp; berkas adalah benar
                  </Text>
                </Pressable>
                <Pressable
                  style={styles.buttonPrimary}
                  disabled={!truthAccepted || busy}
                  onPress={handleSubmit}
                >
                  <Text style={styles.buttonPrimaryText}>
                    {busy ? 'Mengirim...' : 'Kunci Versi & Kirim Verifikasi'}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        ) : (
          <View style={{ marginTop: 10 }}>
            <Text style={styles.body}>
              Versi v{selected.version} terkunci pada status {selected.status}.
            </Text>
            {selected.appealChannel && (
              <Text style={styles.meta}>
                Kanal keberatan: {selected.appealChannel}
              </Text>
            )}
            {selected.status === 'NEEDS_REVISION' && (
              <Pressable
                style={[styles.buttonPrimary, { marginTop: 10 }]}
                disabled={busy}
                onPress={handleStartRevision}
              >
                <Text style={styles.buttonPrimaryText}>
                  Buat Revisi (Versi v{selected.version + 1})
                </Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={{ gap: 14 }}>
      <View style={styles.card}>
        <Text style={styles.heading}>Kampanye Saya</Text>
        {!user.emailVerified && (
          <Text style={styles.feedback}>
            Verifikasi email Anda terlebih dahulu sebelum membuat kampanye.
          </Text>
        )}
        {feedback && <Text style={styles.feedback}>{feedback}</Text>}

        <LiquidGlassButton
          title="Buat Kampanye Baru"
          variant="primary"
          leftIcon="add-circle-outline"
          disabled={!user.emailVerified}
          loading={busy}
          onPress={handleCreateDraft}
        />

        {campaigns.length === 0 ? (
          <Text style={[styles.body, { marginTop: 12 }]}>
            Belum ada draf atau pengajuan kampanye.
          </Text>
        ) : (
          campaigns.map((c) => (
            <Pressable
              key={c.id}
              style={styles.docBox}
              onPress={() => void openCampaign(c.id)}
            >
              <Text style={styles.label}>
                {c.title || '(Draf belum diberi judul)'} (v{c.version})
              </Text>
              <Text style={styles.meta}>
                {c.status} • {formatIdrDisplay(c.targetIdr)}
                {c.submissionNumber ? ` • ${c.submissionNumber}` : ''}
              </Text>
            </Pressable>
          ))
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>
          Pemberitahuan ({unreadCount} baru)
        </Text>
        {notifications.length === 0 ? (
          <Text style={styles.body}>Belum ada pemberitahuan.</Text>
        ) : (
          notifications.map((n) => (
            <Pressable
              key={n.id}
              style={styles.docBox}
              onPress={async () => {
                if (!n.readAt) {
                  await mobileCampaignApi.markNotificationRead(n.id).catch(() => undefined);
                }
                if (n.type.startsWith('DONATION_')) {
                  onOpenDonationHistory?.();
                } else if (n.campaignId) {
                  await openCampaign(n.campaignId);
                }
              }}
            >
              <Text style={styles.label}>{n.title}</Text>
              <Text style={styles.body}>{n.message}</Text>
            </Pressable>
          ))
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: mobileTheme.surface,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: mobileTheme.glassBorder,
    padding: 18,
    ...mobileTheme.cardShadow,
  },
  heading: {
    fontSize: 18,
    fontWeight: '800',
    color: mobileTheme.text,
    marginBottom: 8,
  },
  body: {
    fontSize: 13.5,
    color: mobileTheme.textSecondary,
    marginBottom: 10,
    lineHeight: 20,
  },
  meta: {
    fontSize: 12,
    color: mobileTheme.textMuted,
    marginBottom: 6,
  },
  label: {
    fontSize: 13.5,
    fontWeight: '700',
    color: mobileTheme.text,
    marginBottom: 5,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginVertical: 10,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: mobileTheme.border,
    backgroundColor: '#ffffff',
  },
  chipActive: {
    backgroundColor: mobileTheme.primary,
    borderColor: mobileTheme.primary,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '700',
    color: mobileTheme.text,
  },
  chipTextActive: {
    color: '#ffffff',
  },
  input: {
    borderWidth: 1.5,
    borderColor: mobileTheme.borderStrong,
    borderRadius: 13,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 14,
    marginBottom: 10,
    backgroundColor: '#ffffff',
    color: mobileTheme.text,
  },
  docBox: {
    borderWidth: 1,
    borderColor: mobileTheme.border,
    borderRadius: 14,
    padding: 13,
    marginTop: 10,
    backgroundColor: '#f8fafc',
  },
  warningBox: {
    backgroundColor: mobileTheme.warningBg,
    borderRadius: 14,
    padding: 13,
    marginVertical: 8,
  },
  feedback: {
    backgroundColor: mobileTheme.infoBg,
    color: mobileTheme.infoText,
    padding: 11,
    borderRadius: 12,
    marginVertical: 8,
    fontSize: 13,
    fontWeight: '600',
  },
  buttonPrimary: {
    backgroundColor: mobileTheme.primary,
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: 'center',
  },
  buttonPrimaryText: {
    color: '#ffffff',
    fontWeight: '800',
    fontSize: 14,
  },
  buttonSecondary: {
    borderWidth: 1.5,
    borderColor: mobileTheme.borderStrong,
    backgroundColor: '#ffffff',
    paddingVertical: 11,
    borderRadius: 14,
    alignItems: 'center',
  },
  buttonSecondaryText: {
    color: mobileTheme.text,
    fontWeight: '700',
    fontSize: 13,
  },
});
