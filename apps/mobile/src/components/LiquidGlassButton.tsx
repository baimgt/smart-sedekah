import React, { useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { mobileTheme } from '../theme';

export type LiquidButtonVariant =
  | 'primary'
  | 'glass'
  | 'heroLight'
  | 'heroGlass'
  | 'secondary'
  | 'danger';

interface LiquidGlassButtonProps {
  title: string;
  onPress: () => void;
  variant?: LiquidButtonVariant;
  size?: 'md' | 'sm';
  leftIcon?: keyof typeof Ionicons.glyphMap;
  rightIcon?: keyof typeof Ionicons.glyphMap;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}

const VARIANT_STYLES: Record<
  LiquidButtonVariant,
  {
    bg: string;
    border: string;
    topSheen: string;
    bottomRim: string;
    textColor: string;
    iconColor: string;
  }
> = {
  primary: {
    bg: 'rgba(11, 110, 79, 0.94)',
    border: 'rgba(167, 243, 208, 0.42)',
    topSheen: 'rgba(255, 255, 255, 0.24)',
    bottomRim: 'rgba(4, 47, 37, 0.28)',
    textColor: '#ffffff',
    iconColor: '#ffffff',
  },
  glass: {
    bg: 'rgba(255, 255, 255, 0.78)',
    border: 'rgba(255, 255, 255, 0.96)',
    topSheen: 'rgba(255, 255, 255, 0.75)',
    bottomRim: 'rgba(11, 110, 79, 0.1)',
    textColor: mobileTheme.primaryDeep,
    iconColor: mobileTheme.primary,
  },
  heroLight: {
    bg: 'rgba(255, 255, 255, 0.95)',
    border: 'rgba(255, 255, 255, 1)',
    topSheen: 'rgba(255, 255, 255, 0.92)',
    bottomRim: 'rgba(6, 78, 59, 0.12)',
    textColor: mobileTheme.primaryDeep,
    iconColor: mobileTheme.primaryDeep,
  },
  heroGlass: {
    bg: 'rgba(255, 255, 255, 0.18)',
    border: 'rgba(255, 255, 255, 0.42)',
    topSheen: 'rgba(255, 255, 255, 0.26)',
    bottomRim: 'rgba(4, 47, 37, 0.22)',
    textColor: '#ffffff',
    iconColor: '#ffffff',
  },
  secondary: {
    bg: 'rgba(255, 255, 255, 0.88)',
    border: 'rgba(203, 213, 225, 0.92)',
    topSheen: 'rgba(255, 255, 255, 0.78)',
    bottomRim: 'rgba(15, 23, 42, 0.06)',
    textColor: mobileTheme.text,
    iconColor: mobileTheme.primary,
  },
  danger: {
    bg: 'rgba(185, 28, 28, 0.94)',
    border: 'rgba(254, 202, 202, 0.36)',
    topSheen: 'rgba(255, 255, 255, 0.22)',
    bottomRim: 'rgba(69, 10, 10, 0.3)',
    textColor: '#ffffff',
    iconColor: '#ffffff',
  },
};

export function LiquidGlassButton({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  leftIcon,
  rightIcon,
  disabled = false,
  loading = false,
  style,
}: LiquidGlassButtonProps) {
  const scale = useRef(new Animated.Value(1)).current;
  const v = VARIANT_STYLES[variant];
  const isDisabled = disabled || loading;

  const animateTo = (toValue: number) => {
    Animated.spring(scale, {
      toValue,
      useNativeDriver: true,
      speed: 28,
      bounciness: 8,
    }).start();
  };

  return (
    <Animated.View
      style={[
        { transform: [{ scale }] },
        variant === 'primary' || variant === 'heroLight'
          ? mobileTheme.cardShadow
          : undefined,
        style,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        disabled={isDisabled}
        onPress={onPress}
        onPressIn={() => animateTo(0.96)}
        onPressOut={() => animateTo(1)}
        style={[
          styles.btnBase,
          size === 'sm' ? styles.btnSm : styles.btnMd,
          {
            backgroundColor: v.bg,
            borderColor: v.border,
            opacity: isDisabled ? 0.56 : 1,
          },
        ]}
      >
        {/* Lapisan kilau kaca bagian atas (Liquid Glass specular refraction) */}
        <View
          pointerEvents="none"
          style={[styles.topSheen, { backgroundColor: v.topSheen }]}
        />
        <View
          pointerEvents="none"
          style={[styles.topHairline, { backgroundColor: v.topSheen }]}
        />
        <View
          pointerEvents="none"
          style={[styles.bottomRim, { backgroundColor: v.bottomRim }]}
        />

        <View style={styles.contentRow}>
          {loading ? (
            <ActivityIndicator size="small" color={v.textColor} />
          ) : (
            leftIcon && (
              <Ionicons
                name={leftIcon}
                size={size === 'sm' ? 15 : 17}
                color={v.iconColor}
              />
            )
          )}
          <Text
            style={[
              size === 'sm' ? styles.textSm : styles.textMd,
              { color: v.textColor },
            ]}
            numberOfLines={1}
          >
            {title}
          </Text>
          {!loading && rightIcon && (
            <Ionicons
              name={rightIcon}
              size={size === 'sm' ? 15 : 17}
              color={v.iconColor}
            />
          )}
        </View>
      </Pressable>
    </Animated.View>
  );
}

interface SpringPressableProps {
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  disabled?: boolean;
  scaleTo?: number;
  children: React.ReactNode;
}

export function SpringPressable({
  onPress,
  style,
  containerStyle,
  disabled = false,
  scaleTo = 0.975,
  children,
}: SpringPressableProps) {
  const scale = useRef(new Animated.Value(1)).current;

  const animateTo = (toValue: number) => {
    Animated.spring(scale, {
      toValue,
      useNativeDriver: true,
      speed: 26,
      bounciness: 7,
    }).start();
  };

  return (
    <Animated.View style={[{ transform: [{ scale }] }, containerStyle]}>
      <Pressable
        disabled={disabled}
        onPress={onPress}
        onPressIn={() => animateTo(scaleTo)}
        onPressOut={() => animateTo(1)}
        style={style}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  btnBase: {
    position: 'relative',
    overflow: 'hidden',
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnMd: {
    minHeight: 48,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 16,
  },
  btnSm: {
    minHeight: 34,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  topSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '46%',
    opacity: 0.55,
  },
  topHairline: {
    position: 'absolute',
    top: 0,
    left: 10,
    right: 10,
    height: 1.5,
    borderRadius: 99,
    opacity: 0.9,
  },
  bottomRim: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 2,
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  textMd: {
    fontSize: 14.5,
    fontWeight: '800',
    letterSpacing: -0.1,
  },
  textSm: {
    fontSize: 12.5,
    fontWeight: '800',
  },
});
