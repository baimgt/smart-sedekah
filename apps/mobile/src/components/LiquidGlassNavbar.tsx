import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { mobileTheme } from '../theme';

export interface LiquidNavTab<T extends string> {
  key: T;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  iconActive: keyof typeof Ionicons.glyphMap;
}

interface LiquidGlassNavbarProps<T extends string> {
  tabs: LiquidNavTab<T>[];
  activeTab: T;
  onSelectTab: (tab: T) => void;
  scrollY?: Animated.Value;
}

const DOCK_PADDING = 6;
const LENS_HEIGHT = 54;

function clamp(val: number, min: number, max: number) {
  return Math.max(min, Math.min(max, val));
}

export function LiquidGlassNavbar<T extends string>({
  tabs,
  activeTab,
  onSelectTab,
  scrollY,
}: LiquidGlassNavbarProps<T>) {
  const [trackWidth, setTrackWidth] = useState(0);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const activeIndex = Math.max(
    0,
    tabs.findIndex((t) => t.key === activeTab),
  );
  const tabWidth = trackWidth > 0 ? trackWidth / tabs.length : 0;

  // Animasi posisi lensa Liquid Glass & efek elastisitas cairan saat digeser
  const lensX = useRef(new Animated.Value(0)).current;
  const lensScaleX = useRef(new Animated.Value(1)).current;
  const lensScaleY = useRef(new Animated.Value(1)).current;
  const dragBoost = useRef(new Animated.Value(0)).current;
  const glintShift = useRef(new Animated.Value(0)).current;

  // Refs sinkron agar PanResponder selalu membaca state terbaru tanpa recreate
  const trackWidthRef = useRef(trackWidth);
  const tabWidthRef = useRef(tabWidth);
  const tabsRef = useRef(tabs);
  const activeIndexRef = useRef(activeIndex);
  const onSelectTabRef = useRef(onSelectTab);
  const isDraggingRef = useRef(false);
  const hasMeasuredRef = useRef(false);
  const skipNextEffectForKeyRef = useRef<T | null>(null);

  // Refs sementara selama satu sesi sentuhan/geser
  const startTouchXRef = useRef(0);
  const startedOnActiveRef = useRef(false);
  const startLensXRef = useRef(0);
  const lastPreviewIdxRef = useRef<number | null>(null);

  trackWidthRef.current = trackWidth;
  tabWidthRef.current = tabWidth;
  tabsRef.current = tabs;
  activeIndexRef.current = activeIndex;
  onSelectTabRef.current = onSelectTab;

  // Sinkronkan posisi lensa saat ukuran pertama kali diukur atau activeTab berubah dari luar
  useEffect(() => {
    if (tabWidth <= 0 || isDraggingRef.current) return;
    const targetX = activeIndex * tabWidth;

    if (!hasMeasuredRef.current) {
      hasMeasuredRef.current = true;
      lensX.setValue(targetX);
      return;
    }

    if (skipNextEffectForKeyRef.current === activeTab) {
      skipNextEffectForKeyRef.current = null;
      return;
    }

    // Efek luncuran cair + sedikit renggangan saat berpindah tab via ketuk / tombol lain
    Animated.parallel([
      Animated.spring(lensX, {
        toValue: targetX,
        useNativeDriver: true,
        stiffness: 240,
        damping: 22,
        mass: 0.9,
      }),
      Animated.sequence([
        Animated.timing(lensScaleX, {
          toValue: 1.1,
          duration: 110,
          useNativeDriver: true,
        }),
        Animated.spring(lensScaleX, {
          toValue: 1,
          useNativeDriver: true,
          stiffness: 260,
          damping: 18,
        }),
      ]),
      Animated.sequence([
        Animated.timing(lensScaleY, {
          toValue: 0.94,
          duration: 110,
          useNativeDriver: true,
        }),
        Animated.spring(lensScaleY, {
          toValue: 1,
          useNativeDriver: true,
          stiffness: 260,
          damping: 18,
        }),
      ]),
    ]).start();
  }, [activeIndex, activeTab, tabWidth, lensX, lensScaleX, lensScaleY]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, g) =>
          Math.abs(g.dx) > 4 && Math.abs(g.dx) >= Math.abs(g.dy),
        onPanResponderTerminationRequest: () => false,

        onPanResponderGrant: (evt) => {
          const tw = tabWidthRef.current;
          const totalW = trackWidthRef.current;
          const count = tabsRef.current.length;
          if (tw <= 0 || totalW <= 0) return;

          isDraggingRef.current = true;
          const touchX = clamp(evt.nativeEvent.locationX, 0, totalW);
          startTouchXRef.current = touchX;

          const touchedIdx = clamp(Math.floor(touchX / tw), 0, count - 1);
          const isOnActive = touchedIdx === activeIndexRef.current;
          startedOnActiveRef.current = isOnActive;

          const maxX = (count - 1) * tw;
          const initialLens = isOnActive
            ? activeIndexRef.current * tw
            : clamp(touchX - tw / 2, 0, maxX);
          startLensXRef.current = initialLens;

          lastPreviewIdxRef.current = touchedIdx;
          setHoverIndex(touchedIdx);

          // Angkat & perbesar sedikit lensa Liquid Glass saat disentuh (magnify effect)
          Animated.parallel([
            Animated.spring(lensScaleX, {
              toValue: 1.07,
              useNativeDriver: true,
              stiffness: 320,
              damping: 20,
            }),
            Animated.spring(lensScaleY, {
              toValue: 1.12,
              useNativeDriver: true,
              stiffness: 320,
              damping: 20,
            }),
            Animated.timing(dragBoost, {
              toValue: 1,
              duration: 130,
              useNativeDriver: true,
            }),
            ...(isOnActive
              ? []
              : [
                  Animated.spring(lensX, {
                    toValue: touchedIdx * tw,
                    useNativeDriver: true,
                    stiffness: 280,
                    damping: 24,
                  }),
                ]),
          ]).start();
        },

        onPanResponderMove: (_, g) => {
          const tw = tabWidthRef.current;
          const count = tabsRef.current.length;
          if (tw <= 0) return;

          const maxX = (count - 1) * tw;
          const rawX = startedOnActiveRef.current
            ? startLensXRef.current + g.dx
            : startTouchXRef.current + g.dx - tw / 2;

          // Efek karet lembut (rubber-band) di tepi kiri & kanan
          let nextX = rawX;
          if (rawX < 0) {
            nextX = rawX * 0.22;
          } else if (rawX > maxX) {
            nextX = maxX + (rawX - maxX) * 0.22;
          }

          lensX.setValue(nextX);

          // Efek peregangan cair (liquid stretch) & pergeseran kilau kaca mengikuti kecepatan geser
          const speed = Math.min(Math.abs(g.vx), 2.4);
          lensScaleX.setValue(1.07 + speed * 0.085);
          lensScaleY.setValue(1.12 - speed * 0.03);
          glintShift.setValue(clamp(g.vx * 10, -14, 14));

          const previewIdx = clamp(Math.round(nextX / tw), 0, count - 1);
          if (previewIdx !== lastPreviewIdxRef.current) {
            lastPreviewIdxRef.current = previewIdx;
            setHoverIndex(previewIdx);
          }
        },

        onPanResponderRelease: (_, g) => {
          const tw = tabWidthRef.current;
          const count = tabsRef.current.length;
          isDraggingRef.current = false;
          setHoverIndex(null);
          lastPreviewIdxRef.current = null;

          if (tw <= 0) return;

          const maxX = (count - 1) * tw;
          const isTap = Math.abs(g.dx) < 8;
          let targetIdx: number;

          if (isTap) {
            targetIdx = clamp(
              Math.floor(startTouchXRef.current / tw),
              0,
              count - 1,
            );
          } else {
            const rawX = startedOnActiveRef.current
              ? startLensXRef.current + g.dx
              : startTouchXRef.current + g.dx - tw / 2;
            const projectedX = clamp(rawX + g.vx * 22, 0, maxX);
            targetIdx = clamp(Math.round(projectedX / tw), 0, count - 1);
          }

          const targetX = targetIdx * tw;

          // Kembalikan lensa ke slot tujuan dengan pantulan cairan kaca yang mulus
          Animated.parallel([
            Animated.spring(lensX, {
              toValue: targetX,
              useNativeDriver: true,
              stiffness: 250,
              damping: 20,
              mass: 0.9,
            }),
            Animated.spring(lensScaleX, {
              toValue: 1,
              useNativeDriver: true,
              stiffness: 260,
              damping: 18,
            }),
            Animated.spring(lensScaleY, {
              toValue: 1,
              useNativeDriver: true,
              stiffness: 260,
              damping: 18,
            }),
            Animated.timing(dragBoost, {
              toValue: 0,
              duration: 180,
              useNativeDriver: true,
            }),
            Animated.spring(glintShift, {
              toValue: 0,
              useNativeDriver: true,
              stiffness: 240,
              damping: 20,
            }),
          ]).start();

          const nextTab = tabsRef.current[targetIdx];
          if (nextTab && nextTab.key !== tabsRef.current[activeIndexRef.current]?.key) {
            skipNextEffectForKeyRef.current = nextTab.key;
            onSelectTabRef.current(nextTab.key);
          }
        },

        onPanResponderTerminate: () => {
          const tw = tabWidthRef.current;
          isDraggingRef.current = false;
          setHoverIndex(null);
          lastPreviewIdxRef.current = null;

          Animated.parallel([
            Animated.spring(lensX, {
              toValue: activeIndexRef.current * tw,
              useNativeDriver: true,
              stiffness: 250,
              damping: 20,
            }),
            Animated.spring(lensScaleX, {
              toValue: 1,
              useNativeDriver: true,
            }),
            Animated.spring(lensScaleY, {
              toValue: 1,
              useNativeDriver: true,
            }),
            Animated.timing(dragBoost, {
              toValue: 0,
              duration: 160,
              useNativeDriver: true,
            }),
            Animated.spring(glintShift, {
              toValue: 0,
              useNativeDriver: true,
            }),
          ]).start();
        },
      }),
    [dragBoost, glintShift, lensScaleX, lensScaleY, lensX],
  );

  // Kilau kaca ikut bergeser halus saat halaman di-scroll
  const scrollShimmerX = scrollY
    ? scrollY.interpolate({
        inputRange: [0, 320, 720, 1200],
        outputRange: [-90, 60, 170, -40],
        extrapolate: 'clamp',
      })
    : null;

  const highlightedIndex = hoverIndex ?? activeIndex;

  return (
    <View style={styles.dockOuter} pointerEvents="box-none">
      <View style={styles.glassDock} accessibilityRole="tablist">
        {/* Lapisan latar kaca & pantulan cahaya yang terpotong rapi sesuai radius kapsul */}
        <View pointerEvents="none" style={styles.dockBackdropClip}>
          <View style={styles.dockTopSheen} />
          <View style={styles.dockBottomCaustic} />
          {scrollShimmerX && (
            <Animated.View
              style={[
                styles.scrollGlintStreak,
                {
                  transform: [
                    { translateX: scrollShimmerX },
                    { rotate: '-18deg' },
                  ],
                },
              ]}
            />
          )}
        </View>

        {/* Jalur interaktif: ketuk ATAU geser jari untuk meluncurkan lensa Liquid Glass */}
        <View
          collapsable={false}
          style={styles.track}
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            if (w > 0 && Math.abs(w - trackWidth) > 0.5) {
              setTrackWidth(w);
            }
          }}
          {...panResponder.panHandlers}
        >
          {/* LENSA CAIR LIQUID GLASS YANG IKUT BERGESER */}
          {tabWidth > 0 && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.liquidLens,
                {
                  width: tabWidth,
                  transform: [
                    { translateX: lensX },
                    { scaleX: lensScaleX },
                    { scaleY: lensScaleY },
                  ],
                },
              ]}
            >
              {/* Cahaya kaca ekstra terang ketika jari sedang menggeser */}
              <Animated.View
                style={[styles.lensDragGlow, { opacity: dragBoost }]}
              />
              {/* Lapisan refleksi kubah kaca bagian atas */}
              <View style={styles.lensTopDome} />
              {/* Kilau spekular yang ikut bergeser secara optik */}
              <Animated.View
                style={[
                  styles.lensGlintDot,
                  { transform: [{ translateX: glintShift }] },
                ]}
              />
              {/* Tepi refraksi emerald di bagian bawah */}
              <View style={styles.lensBottomRefraction} />
              {/* Cincin border bagian dalam */}
              <View style={styles.lensInnerRing} />
            </Animated.View>
          )}

          {/* 4 ITEM TAB SIMETRIS — pointerEvents="none" agar track menangkap gestur geser 100% mulus */}
          {tabs.map((tab, idx) => {
            const isHighlighted = highlightedIndex === idx;
            return (
              <View
                key={tab.key}
                pointerEvents="none"
                style={[
                  styles.tabSlot,
                  isHighlighted && styles.tabSlotHighlighted,
                ]}
              >
                <Ionicons
                  name={isHighlighted ? tab.iconActive : tab.icon}
                  size={isHighlighted ? 21 : 19}
                  color={
                    isHighlighted
                      ? mobileTheme.primaryDeep
                      : mobileTheme.textMuted
                  }
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.tabLabel,
                    isHighlighted && styles.tabLabelActive,
                  ]}
                >
                  {tab.label}
                </Text>
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dockOuter: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: Platform.OS === 'ios' ? 22 : 14,
  },
  glassDock: {
    position: 'relative',
    height: LENS_HEIGHT + DOCK_PADDING * 2,
    borderRadius: 34,
    padding: DOCK_PADDING,
    backgroundColor: 'rgba(255, 255, 255, 0.84)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.96)',
    shadowColor: '#064e3b',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.16,
    shadowRadius: 24,
    elevation: 16,
  },
  dockBackdropClip: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 32,
    overflow: 'hidden',
  },
  dockTopSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '46%',
    backgroundColor: 'rgba(255, 255, 255, 0.56)',
  },
  dockBottomCaustic: {
    position: 'absolute',
    bottom: 0,
    left: 18,
    right: 18,
    height: 2,
    backgroundColor: 'rgba(11, 110, 79, 0.14)',
    borderRadius: 99,
  },
  scrollGlintStreak: {
    position: 'absolute',
    top: -18,
    bottom: -18,
    width: 64,
    backgroundColor: 'rgba(255, 255, 255, 0.45)',
    borderRadius: 32,
  },
  track: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
    backgroundColor: 'rgba(255, 255, 255, 0.001)',
  },
  liquidLens: {
    position: 'absolute',
    left: 0,
    top: 0,
    height: LENS_HEIGHT,
    borderRadius: 27,
    overflow: 'hidden',
    backgroundColor: 'rgba(209, 250, 229, 0.62)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.96)',
    shadowColor: '#0b6e4f',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    elevation: 5,
  },
  lensDragGlow: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(167, 243, 208, 0.48)',
  },
  lensTopDome: {
    position: 'absolute',
    top: 2,
    left: 6,
    right: 6,
    height: 21,
    borderRadius: 99,
    backgroundColor: 'rgba(255, 255, 255, 0.68)',
  },
  lensGlintDot: {
    position: 'absolute',
    top: 5,
    left: 14,
    width: 22,
    height: 4,
    borderRadius: 99,
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
  },
  lensBottomRefraction: {
    position: 'absolute',
    bottom: 2,
    left: 12,
    right: 12,
    height: 3,
    borderRadius: 99,
    backgroundColor: 'rgba(11, 110, 79, 0.2)',
  },
  lensInnerRing: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 25,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.34)',
  },
  tabSlot: {
    flex: 1,
    height: LENS_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  tabSlotHighlighted: {
    transform: [{ translateY: -1 }, { scale: 1.04 }],
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: mobileTheme.textMuted,
    letterSpacing: -0.1,
  },
  tabLabelActive: {
    color: mobileTheme.primaryDeep,
    fontWeight: '800',
  },
});
