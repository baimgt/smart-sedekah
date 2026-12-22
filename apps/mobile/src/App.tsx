import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Platform,
  Pressable,
  RefreshControl,
  SafeAreaView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import {
  formatIdrDisplay,
  type CampaignPublicDto,
  type DonationDetailDto,
  type UserProfileDto,
} from '@smart-sedekah/shared';
import { AuthScreen, type AuthScreenMode } from './components/AuthScreen';
import { ExploreDonateTab } from './components/ExploreDonateTab';
import {
  LiquidGlassButton,
  SpringPressable,
} from './components/LiquidGlassButton';
import {
  LiquidGlassNavbar,
  type LiquidNavTab,
} from './components/LiquidGlassNavbar';
import { MyCampaignsTab } from './components/MyCampaignsTab';
import { mobileCampaignApi } from './lib/campaign-api';
import { mobileAuthApi } from './lib/secure-session';
import { mobileTheme, resolveMobileAssetUrl } from './theme';

const BRAND_LOGO = require('../assets/logo.png');

type TabKey = 'home' | 'explore' | 'my-campaigns' | 'account';

const NAV_TABS: LiquidNavTab<TabKey>[] = [
  { key: 'home', label: 'Beranda', icon: 'home-outline', iconActive: 'home' },
  {
    key: 'explore',
    label: 'Jelajahi',
    icon: 'compass-outline',
    iconActive: 'compass',
  },
  {
    key: 'my-campaigns',
    label: 'Kampanye',
    icon: 'heart-outline',
    iconActive: 'heart',
  },
  {
    key: 'account',
    label: 'Akun',
    icon: 'person-outline',
    iconActive: 'person',
  },
];

function getStatusBadgeColors(status: string): {
  bg: string;
  text: string;
  label: string;
} {
  if (status === 'SETTLEMENT') {
    return {
      bg: mobileTheme.successBg,
      text: mobileTheme.successText,
      label: 'Lunas · Settlement',
    };
  }
  if (status === 'PENDING') {
    return {
      bg: mobileTheme.warningBg,
      text: mobileTheme.warningText,
      label: 'Menunggu Bayar',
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
      label: status,
    };
  }
  return { bg: mobileTheme.infoBg, text: mobileTheme.infoText, label: status };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [user, setUser] = useState<UserProfileDto | null>(null);
  const [authScreen, setAuthScreen] = useState<AuthScreenMode | null>(null);

  // Home featured campaigns & deep link to detail/QRIS
  const [homeCampaigns, setHomeCampaigns] = useState<CampaignPublicDto[]>([]);
  const [loadingHome, setLoadingHome] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedCampaignForExplore, setSelectedCampaignForExplore] =
    useState<CampaignPublicDto | null>(null);
  const [activeDonationForExplore, setActiveDonationForExplore] =
    useState<DonationDetailDto | null>(null);
  const [myDonations, setMyDonations] = useState<DonationDetailDto[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const tabFade = useRef(new Animated.Value(1)).current;
  const scrollY = useRef(new Animated.Value(0)).current;
  const headerGlintX = scrollY.interpolate({
    inputRange: [0, 280, 680, 1200],
    outputRange: [-70, 90, 210, -20],
    extrapolate: 'clamp',
  });

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const switchTab = useCallback(
    (next: TabKey) => {
      if (next !== 'explore') {
        setSelectedCampaignForExplore(null);
        setActiveDonationForExplore(null);
      }
      setActiveTab(next);
      tabFade.setValue(0.35);
      Animated.timing(tabFade, {
        toValue: 1,
        duration: 210,
        useNativeDriver: true,
      }).start();
    },
    [tabFade],
  );

  const loadHomeData = useCallback(async () => {
    try {
      const res = await mobileCampaignApi.listPublic({});
      setHomeCampaigns(res.items.slice(0, 6));
    } catch {
      setHomeCampaigns([]);
    } finally {
      setLoadingHome(false);
    }
  }, []);

  const loadMyDonations = useCallback(async () => {
    try {
      const res = await mobileCampaignApi.listMyDonations();
      setMyDonations(res.items);
    } catch {
      setMyDonations([]);
    }
  }, []);

  useEffect(() => {
    void loadHomeData();
    mobileAuthApi
      .me()
      .then((profile) => setUser(profile))
      .catch(() => setUser(null));
  }, [loadHomeData]);

  useEffect(() => {
    if (activeTab === 'account' && user) {
      void loadMyDonations();
    }
  }, [activeTab, user, loadMyDonations]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await Promise.all([
      loadHomeData(),
      user ? loadMyDonations() : Promise.resolve(),
    ]);
    setRefreshing(false);
  };

  const openCampaignDetail = (c: CampaignPublicDto) => {
    setActiveDonationForExplore(null);
    setSelectedCampaignForExplore(c);
    switchTab('explore');
  };

  const openDonationPayment = (d: DonationDetailDto) => {
    setSelectedCampaignForExplore(null);
    setActiveDonationForExplore(d);
    switchTab('explore');
  };

  // HALAMAN KHUSUS MASUK / DAFTAR / OTP / LUPA SANDI (TERPISAH DARI TAB AKUN!)
  if (authScreen) {
    return (
      <AuthScreen
        initialMode={authScreen}
        onClose={() => setAuthScreen(null)}
        onAuthenticated={(authenticatedUser, msg) => {
          setUser(authenticatedUser);
          setAuthScreen(null);
          showToast(msg);
          void loadMyDonations();
        }}
      />
    );
  }

  const topPad =
    Platform.OS === 'android' ? (RNStatusBar.currentHeight || 0) + 8 : 6;

  const settledCount = myDonations.filter((d) => d.status === 'SETTLEMENT').length;
  const totalSettledBigInt = myDonations
    .filter((d) => d.status === 'SETTLEMENT')
    .reduce((acc, d) => acc + BigInt(d.grossIdr || '0'), 0n);

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="dark" />

      {/* FLOATING LIQUID GLASS HEADER */}
      <View style={[styles.headerWrap, { paddingTop: topPad }]}>
        <View style={styles.glassHeader}>
          <View pointerEvents="none" style={styles.headerTopSheen} />
          <Animated.View
            pointerEvents="none"
            style={[
              styles.headerScrollGlint,
              {
                transform: [
                  { translateX: headerGlintX },
                  { rotate: '-18deg' },
                ],
              },
            ]}
          />
          <Pressable
            style={styles.brandRow}
            onPress={() => switchTab('home')}
          >
            <View style={styles.brandMark}>
              <Image
                source={BRAND_LOGO}
                style={styles.brandMarkImg}
                resizeMode="cover"
              />
            </View>
            <View style={styles.brandTextWrap}>
              <Text style={styles.brandTitle} numberOfLines={1}>
                Smart Sedekah
              </Text>
              <Text style={styles.brandSub} numberOfLines={1}>
                Sedekah Terverifikasi
              </Text>
            </View>
          </Pressable>

          {user ? (
            <SpringPressable
              containerStyle={styles.headerRightWrap}
              style={styles.userGlassPill}
              onPress={() => switchTab('account')}
            >
              <View style={styles.avatarCircle}>
                <Text style={styles.avatarInitial}>
                  {user.displayName.slice(0, 1).toUpperCase()}
                </Text>
              </View>
              <Text style={styles.userPillText} numberOfLines={1}>
                {user.displayName.split(' ')[0]}
              </Text>
            </SpringPressable>
          ) : (
            <View style={styles.headerAuthRow}>
              <LiquidGlassButton
                title="Masuk"
                variant="glass"
                size="sm"
                onPress={() => setAuthScreen('login')}
              />
              <LiquidGlassButton
                title="Daftar"
                variant="primary"
                size="sm"
                onPress={() => setAuthScreen('register')}
              />
            </View>
          )}
        </View>
      </View>

      {toast && (
        <View style={styles.toastWrap}>
          <View style={styles.toastPill}>
            <Ionicons name="checkmark-circle" size={16} color="#a7f3d0" />
            <Text style={styles.toastText}>{toast}</Text>
          </View>
        </View>
      )}

      <Animated.ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: true },
        )}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={mobileTheme.primary}
            colors={[mobileTheme.primary]}
          />
        }
      >
        <Animated.View style={{ opacity: tabFade }}>
          {/* ==================== BERANDA ==================== */}
          {activeTab === 'home' && (
            <View style={{ gap: 18 }}>
              {/* HERO EDITORIAL EMERALD */}
              <View style={styles.heroCard}>
                <View style={styles.heroGlowOrb} />
                <View style={styles.heroGlowOrbBottom} />
                <View style={styles.heroPill}>
                  <Ionicons name="sparkles" size={13} color="#a7f3d0" />
                  <Text style={styles.heroPillText}>
                    Verifikasi Berlapis · Audit Real-Time
                  </Text>
                </View>

                <Text style={styles.heroTitle}>
                  Sedekah lebih tenang dengan transparansi dari donasi hingga
                  penyaluran.
                </Text>
                <Text style={styles.heroSub}>
                  Setiap kampanye melewati pemeriksaan KTP, surat resmi, dan
                  rincian anggaran. Berdonasi cepat via QRIS mulai Rp1.000.
                </Text>

                <View style={styles.heroActions}>
                  <LiquidGlassButton
                    title="Jelajahi Kampanye"
                    variant="heroLight"
                    leftIcon="compass"
                    rightIcon="arrow-forward"
                    onPress={() => switchTab('explore')}
                  />
                  <LiquidGlassButton
                    title="Ajukan Kampanye"
                    variant="heroGlass"
                    leftIcon="add-circle-outline"
                    onPress={() => switchTab('my-campaigns')}
                  />
                </View>

                <View style={styles.heroMetricsGlass}>
                  <View style={styles.heroMetricRow}>
                    <View style={styles.heroMetricIcon}>
                      <Ionicons
                        name="shield-checkmark-outline"
                        size={16}
                        color="#a7f3d0"
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.heroMetricTitle}>
                        Publikasi Terkendali
                      </Text>
                      <Text style={styles.heroMetricSub}>
                        4 berkas wajib diperiksa &amp; disetujui tim verifikasi
                      </Text>
                    </View>
                  </View>

                  <View style={styles.heroMetricRow}>
                    <View style={styles.heroMetricIcon}>
                      <Ionicons
                        name="lock-closed-outline"
                        size={16}
                        color="#a7f3d0"
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.heroMetricTitle}>
                        Privasi Hamba Allah
                      </Text>
                      <Text style={styles.heroMetricSub}>
                        Nama donatur disembunyikan penuh hingga level API
                      </Text>
                    </View>
                  </View>

                  <View style={styles.heroMetricRow}>
                    <View style={styles.heroMetricIcon}>
                      <Ionicons
                        name="qr-code-outline"
                        size={16}
                        color="#a7f3d0"
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.heroMetricTitle}>
                        Rp0 Biaya Tambahan Donatur
                      </Text>
                      <Text style={styles.heroMetricSub}>
                        Pembayaran QRIS instan &amp; bukti donasi resmi
                      </Text>
                    </View>
                  </View>
                </View>
              </View>

              {/* SEKSI KAMPANYE AKTIF */}
              <View style={styles.sectionHeader}>
                <View>
                  <View style={styles.badgeSuccess}>
                    <Text style={styles.badgeSuccessText}>
                      Pilihan Terverifikasi
                    </Text>
                  </View>
                  <Text style={styles.sectionTitle}>
                    Kampanye Aktif Siap Dibantu
                  </Text>
                </View>
                <LiquidGlassButton
                  title="Semua"
                  variant="glass"
                  size="sm"
                  rightIcon="chevron-forward"
                  onPress={() => switchTab('explore')}
                />
              </View>

              {loadingHome ? (
                <View
                  style={[
                    styles.glassCard,
                    { alignItems: 'center', padding: 28 },
                  ]}
                >
                  <ActivityIndicator color={mobileTheme.primary} />
                  <Text style={[styles.mutedText, { marginTop: 8 }]}>
                    Memuat kampanye terverifikasi...
                  </Text>
                </View>
              ) : homeCampaigns.length === 0 ? (
                <View style={styles.glassCard}>
                  <Text style={styles.mutedText}>
                    Belum ada kampanye aktif yang dimuat. Pastikan server API
                    berjalan lalu tarik ke bawah untuk menyegarkan.
                  </Text>
                </View>
              ) : (
                homeCampaigns.map((c) => {
                  const coverUrl = c.publicPhotos[0]
                    ? resolveMobileAssetUrl(c.publicPhotos[0].url)
                    : null;
                  return (
                    <SpringPressable
                      key={c.id}
                      style={styles.campaignCard}
                      onPress={() => openCampaignDetail(c)}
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
                              <Text style={styles.badgeInfoText}>
                                {c.category}
                              </Text>
                            </View>
                            <View style={styles.badgeSuccess}>
                              <Ionicons
                                name="shield-checkmark"
                                size={11}
                                color={mobileTheme.successText}
                              />
                              <Text style={styles.badgeSuccessText}>
                                Terverifikasi
                              </Text>
                            </View>
                          </View>
                          {c.publicPhotos.length > 1 && (
                            <View style={styles.photoCountBadge}>
                              <Ionicons
                                name="images"
                                size={11}
                                color="#ffffff"
                              />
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
                        <Text style={styles.campaignMeta} numberOfLines={1}>
                          {c.organizerDisplayName} · {c.generalLocation}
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
                            <Text style={styles.percentText}>
                              ({c.progressPercent}%)
                            </Text>
                          </Text>
                          <Text style={styles.targetText}>
                            Target {formatIdrDisplay(c.targetIdr)}
                          </Text>
                        </View>

                        <View style={styles.cardCtaGlass}>
                          <View
                            pointerEvents="none"
                            style={styles.cardCtaSheen}
                          />
                          <Text style={styles.cardCtaText}>
                            Lihat Detail &amp; Sedekah
                          </Text>
                          <Ionicons
                            name="arrow-forward"
                            size={15}
                            color="#ffffff"
                          />
                        </View>
                      </View>
                    </SpringPressable>
                  );
                })
              )}
            </View>
          )}

          {/* ==================== JELAJAHI & DETAIL & QRIS ==================== */}
          {activeTab === 'explore' && (
            <ExploreDonateTab
              user={user}
              initialSelected={selectedCampaignForExplore}
              initialDonation={activeDonationForExplore}
              onClearInitial={() => {
                setSelectedCampaignForExplore(null);
                setActiveDonationForExplore(null);
              }}
              onOpenAuth={(mode) => setAuthScreen(mode)}
              onOpenHistory={() => {
                setActiveDonationForExplore(null);
                switchTab('account');
              }}
            />
          )}

          {/* ==================== KAMPANYE SAYA ==================== */}
          {activeTab === 'my-campaigns' && (
            <MyCampaignsTab
              user={user}
              onOpenAuth={(mode) => setAuthScreen(mode)}
              onOpenDonationHistory={() => switchTab('account')}
            />
          )}

          {/* ==================== AKUN & RIWAYAT (BERSIH TANPA FORM LOGIN!) ==================== */}
          {activeTab === 'account' && (
            <View style={{ gap: 16 }}>
              {user ? (
                <>
                  <View style={styles.profileHero}>
                    <View style={styles.profileAvatarLg}>
                      <Text style={styles.profileAvatarLgText}>
                        {user.displayName.slice(0, 2).toUpperCase()}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.profileName}>{user.displayName}</Text>
                      <Text style={styles.profileEmail}>{user.email}</Text>
                      <View style={[styles.badgeRow, { marginTop: 8 }]}>
                        <View style={styles.badgeSuccess}>
                          <Ionicons
                            name="checkmark-circle"
                            size={12}
                            color={mobileTheme.successText}
                          />
                          <Text style={styles.badgeSuccessText}>
                            {user.emailVerified
                              ? 'Email Terverifikasi'
                              : 'Menunggu Verifikasi'}
                          </Text>
                        </View>
                      </View>
                    </View>
                  </View>

                  <View style={styles.accountStatsRow}>
                    <View style={styles.accountStatTile}>
                      <Text style={styles.accountStatLabel}>
                        SEDEKAH LUNAS
                      </Text>
                      <Text style={styles.accountStatValue}>
                        {settledCount} kali
                      </Text>
                    </View>
                    <View style={styles.accountStatTile}>
                      <Text style={styles.accountStatLabel}>
                        TOTAL TERSALURKAN
                      </Text>
                      <Text
                        style={[
                          styles.accountStatValue,
                          { color: mobileTheme.primary },
                        ]}
                      >
                        {formatIdrDisplay(totalSettledBigInt)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.glassCard}>
                    <View style={styles.sectionHeader}>
                      <Text style={styles.cardHeading}>
                        Riwayat Sedekah Saya
                      </Text>
                      <LiquidGlassButton
                        title="Segarkan"
                        variant="glass"
                        size="sm"
                        leftIcon="refresh"
                        onPress={() => void loadMyDonations()}
                      />
                    </View>

                    {myDonations.length === 0 ? (
                      <View style={{ marginTop: 8, gap: 12 }}>
                        <Text style={styles.mutedText}>
                          Belum ada riwayat sedekah pada akun ini. Yuk mulai
                          kebaikan pertama Anda!
                        </Text>
                        <LiquidGlassButton
                          title="Jelajahi Kampanye"
                          variant="primary"
                          rightIcon="arrow-forward"
                          onPress={() => switchTab('explore')}
                        />
                      </View>
                    ) : (
                      <View style={{ marginTop: 10 }}>
                        {myDonations.map((d) => {
                          const st = getStatusBadgeColors(d.status);
                          return (
                            <SpringPressable
                              key={d.id}
                              style={styles.donationRowCard}
                              onPress={() => openDonationPayment(d)}
                            >
                              <View style={styles.donationRowTop}>
                                <Text
                                  style={styles.donationCampaign}
                                  numberOfLines={1}
                                >
                                  {d.campaignTitle}
                                </Text>
                                <View
                                  style={[
                                    styles.statusPill,
                                    { backgroundColor: st.bg },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.statusPillText,
                                      { color: st.text },
                                    ]}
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
                                {d.receiptNumber
                                  ? ` · Bukti: ${d.receiptNumber}`
                                  : ''}
                              </Text>
                              {d.status === 'PENDING' && (
                                <View style={styles.resumeQrisChip}>
                                  <Ionicons
                                    name="qr-code"
                                    size={13}
                                    color={mobileTheme.primary}
                                  />
                                  <Text style={styles.resumeQrisText}>
                                    Ketuk untuk buka QRIS &amp; cek mutasi →
                                  </Text>
                                </View>
                              )}
                            </SpringPressable>
                          );
                        })}
                      </View>
                    )}
                  </View>

                  <LiquidGlassButton
                    title="Keluar dari Akun"
                    variant="danger"
                    leftIcon="log-out-outline"
                    onPress={async () => {
                      await mobileAuthApi.logout();
                      setUser(null);
                      setMyDonations([]);
                      showToast('Anda telah keluar dari akun.');
                    }}
                  />
                </>
              ) : (
                /* TAMPILAN TAMU BERSIH — TOMBOL MASUK & DAFTAR MEMBUKA HALAMAN TERSENDIRI */
                <View style={styles.glassCard}>
                  <View style={styles.guestHero}>
                    <View style={styles.guestAvatarIcon}>
                      <Ionicons
                        name="person-circle-outline"
                        size={42}
                        color="#a7f3d0"
                      />
                    </View>
                    <Text style={styles.guestTitle}>
                      Masuk atau Daftar Akun
                    </Text>
                    <Text style={styles.guestSub}>
                      Kelola riwayat sedekah, unduh bukti resmi, dan ajukan
                      kampanye bantuan dari satu akun terverifikasi.
                    </Text>
                    <View style={{ width: '100%', gap: 10, marginTop: 16 }}>
                      <LiquidGlassButton
                        title="Masuk ke Akun"
                        variant="heroLight"
                        leftIcon="log-in-outline"
                        rightIcon="arrow-forward"
                        onPress={() => setAuthScreen('login')}
                      />
                      <LiquidGlassButton
                        title="Daftar Akun Baru (Gratis)"
                        variant="heroGlass"
                        leftIcon="person-add-outline"
                        onPress={() => setAuthScreen('register')}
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
              )}
            </View>
          )}
        </Animated.View>
      </Animated.ScrollView>

      {/* FLOATING LIQUID GLASS SLIDING & DRAGGABLE BOTTOM TAB DOCK */}
      <LiquidGlassNavbar
        tabs={NAV_TABS}
        activeTab={activeTab}
        onSelectTab={switchTab}
        scrollY={scrollY}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: mobileTheme.bg,
  },
  headerWrap: {
    paddingHorizontal: 14,
    paddingBottom: 8,
  },
  glassHeader: {
    position: 'relative',
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.98)',
    paddingHorizontal: 13,
    paddingVertical: 10,
    gap: 8,
    ...mobileTheme.cardShadow,
  },
  headerTopSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '45%',
    backgroundColor: 'rgba(255, 255, 255, 0.55)',
  },
  headerScrollGlint: {
    position: 'absolute',
    top: -16,
    bottom: -16,
    width: 56,
    backgroundColor: 'rgba(255, 255, 255, 0.42)',
    borderRadius: 28,
  },
  brandRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  brandMark: {
    width: 36,
    height: 36,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#016559',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  brandMarkImg: {
    width: 36,
    height: 36,
  },
  brandTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: mobileTheme.text,
    letterSpacing: -0.3,
  },
  brandSub: {
    fontSize: 10,
    fontWeight: '600',
    color: mobileTheme.textMuted,
  },
  headerRightWrap: {
    flexShrink: 0,
  },
  headerAuthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  userGlassPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: mobileTheme.mintBg,
    borderWidth: 1.5,
    borderColor: mobileTheme.mintBorder,
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 999,
    maxWidth: 130,
  },
  avatarCircle: {
    width: 22,
    height: 22,
    borderRadius: 999,
    backgroundColor: mobileTheme.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '800',
  },
  userPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: mobileTheme.primaryDeep,
  },
  toastWrap: {
    paddingHorizontal: 14,
    paddingBottom: 6,
  },
  toastPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: mobileTheme.primaryDeep,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.35)',
  },
  toastText: {
    flex: 1,
    color: '#ffffff',
    fontSize: 12.5,
    fontWeight: '700',
  },
  scrollContent: {
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 112,
  },
  heroCard: {
    backgroundColor: mobileTheme.primaryDeep,
    borderRadius: 26,
    padding: 22,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.3)',
    ...mobileTheme.dockShadow,
  },
  heroGlowOrb: {
    position: 'absolute',
    width: 220,
    height: 220,
    borderRadius: 999,
    backgroundColor: 'rgba(20, 184, 166, 0.26)',
    right: -65,
    top: -70,
  },
  heroGlowOrbBottom: {
    position: 'absolute',
    width: 170,
    height: 170,
    borderRadius: 999,
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    left: -55,
    bottom: -55,
  },
  heroPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.24)',
    marginBottom: 14,
  },
  heroPillText: {
    color: '#ecfdf5',
    fontSize: 11,
    fontWeight: '700',
  },
  heroTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#ffffff',
    lineHeight: 29,
    letterSpacing: -0.5,
    marginBottom: 10,
  },
  heroSub: {
    fontSize: 13.5,
    color: 'rgba(236, 253, 245, 0.88)',
    lineHeight: 20,
    marginBottom: 18,
  },
  heroActions: {
    gap: 10,
    marginBottom: 18,
  },
  heroMetricsGlass: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 18,
    padding: 14,
    gap: 12,
  },
  heroMetricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  heroMetricIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroMetricTitle: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  heroMetricSub: {
    color: 'rgba(236, 253, 245, 0.8)',
    fontSize: 11.5,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: mobileTheme.text,
    marginTop: 6,
    letterSpacing: -0.3,
  },
  glassCard: {
    backgroundColor: mobileTheme.surface,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: mobileTheme.glassBorder,
    padding: 18,
    ...mobileTheme.cardShadow,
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
  campaignCard: {
    backgroundColor: mobileTheme.surfaceSolid,
    borderRadius: 24,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: mobileTheme.glassBorder,
    ...mobileTheme.cardShadow,
  },
  campaignCover: {
    height: 180,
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
    color: 'rgba(236, 253, 245, 0.86)',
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
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  photoCountText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700',
  },
  campaignBody: {
    padding: 16,
    gap: 8,
  },
  campaignTitle: {
    fontSize: 16.5,
    fontWeight: '800',
    color: mobileTheme.text,
    lineHeight: 22,
  },
  campaignMeta: {
    fontSize: 12.5,
    color: mobileTheme.textMuted,
  },
  progressTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: '#e2e8f0',
    overflow: 'hidden',
    marginTop: 4,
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
    gap: 8,
  },
  raisedText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: mobileTheme.text,
  },
  percentText: {
    color: mobileTheme.primary,
  },
  targetText: {
    fontSize: 12,
    color: mobileTheme.textMuted,
  },
  cardCtaGlass: {
    marginTop: 6,
    position: 'relative',
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: 'rgba(11, 110, 79, 0.94)',
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.42)',
    paddingVertical: 12,
    borderRadius: 15,
  },
  cardCtaSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '46%',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  cardCtaText: {
    color: '#ffffff',
    fontSize: 13.5,
    fontWeight: '800',
  },
  profileHero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: mobileTheme.primaryDeep,
    borderRadius: 24,
    padding: 18,
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.28)',
    ...mobileTheme.cardShadow,
  },
  profileAvatarLg: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.36)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileAvatarLgText: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '800',
  },
  profileName: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '800',
  },
  profileEmail: {
    color: 'rgba(236, 253, 245, 0.82)',
    fontSize: 13,
    marginTop: 2,
  },
  accountStatsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  accountStatTile: {
    flex: 1,
    backgroundColor: mobileTheme.surface,
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: mobileTheme.glassBorder,
    padding: 14,
    ...mobileTheme.cardShadow,
  },
  accountStatLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    color: mobileTheme.textMuted,
    marginBottom: 4,
  },
  accountStatValue: {
    fontSize: 16,
    fontWeight: '800',
    color: mobileTheme.text,
  },
  guestHero: {
    backgroundColor: mobileTheme.primaryDeep,
    borderRadius: 20,
    padding: 20,
    alignItems: 'center',
  },
  guestAvatarIcon: {
    width: 66,
    height: 66,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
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
    color: 'rgba(236, 253, 245, 0.85)',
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
  resumeQrisChip: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: mobileTheme.mintBg,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  resumeQrisText: {
    color: mobileTheme.primaryDeep,
    fontSize: 12,
    fontWeight: '700',
  },
});
