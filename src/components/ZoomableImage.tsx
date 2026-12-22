/**
 * 확대해서 볼 수 있는 이미지: 두 손가락 핀치 확대, 확대한 상태에서 끌어서 이동, 두 번 탭하면 그 자리 확대 / 원래대로.
 * 길게 누르면 onLongPress (전체 화면 열기 등). 표시는 expo-image, 제스처는 gesture-handler + reanimated.
 */
import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import {
  GestureDetector,
  useExclusiveGestures,
  useLongPressGesture,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

/** 최대 배율 */
const MAX_SCALE = 6;
/** 두 번 탭했을 때 배율 */
const DOUBLE_TAP_SCALE = 2.5;

interface Props {
  uri: string;
  style?: StyleProp<ViewStyle>;
  /** 길게 누름 (한 자리에서 움직이지 않고) */
  onLongPress?: () => void;
  accessibilityLabel?: string;
}

/**
 * 확대 이미지.
 */
export function ZoomableImage({ uri, style, onLongPress, accessibilityLabel }: Props) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);
  const w = size.width;
  const h = size.height;

  /** 이동 범위를 배율에 맞게 자른다 (이미지 밖으로 너무 나가지 않게) */
  const clampX = (x: number, s: number): number => {
    'worklet';
    const max = (w * (s - 1)) / 2;
    return Math.min(max, Math.max(-max, x));
  };
  const clampY = (y: number, s: number): number => {
    'worklet';
    const max = (h * (s - 1)) / 2;
    return Math.min(max, Math.max(-max, y));
  };

  /** 원래 크기로 */
  const reset = (): void => {
    'worklet';
    scale.value = withTiming(1);
    tx.value = withTiming(0);
    ty.value = withTiming(0);
    savedScale.value = 1;
    savedTx.value = 0;
    savedTy.value = 0;
  };

  const pinch = usePinchGesture({
    onUpdate: (e) => {
      const s = Math.min(MAX_SCALE, Math.max(0.8, savedScale.value * e.scale));
      scale.value = s;
      tx.value = clampX(savedTx.value, s);
      ty.value = clampY(savedTy.value, s);
    },
    onDeactivate: () => {
      if (scale.value <= 1) {
        reset();
        return;
      }
      savedScale.value = scale.value;
      savedTx.value = tx.value;
      savedTy.value = ty.value;
    },
  });

  const pan = usePanGesture({
    averageTouches: true,
    onUpdate: (e) => {
      if (savedScale.value <= 1 && scale.value <= 1) return;
      tx.value = clampX(savedTx.value + e.translationX, scale.value);
      ty.value = clampY(savedTy.value + e.translationY, scale.value);
    },
    onDeactivate: () => {
      savedTx.value = tx.value;
      savedTy.value = ty.value;
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onDeactivate: (e) => {
      if (savedScale.value > 1) {
        reset();
        return;
      }
      // 누른 곳이 가운데로 오도록 확대
      const s = DOUBLE_TAP_SCALE;
      const x = clampX((w / 2 - e.x) * (s - 1), s);
      const y = clampY((h / 2 - e.y) * (s - 1), s);
      scale.value = withTiming(s);
      tx.value = withTiming(x);
      ty.value = withTiming(y);
      savedScale.value = s;
      savedTx.value = x;
      savedTy.value = y;
    },
  });

  const longPress = useLongPressGesture({
    minDuration: 500,
    numberOfPointers: 1,
    onActivate: () => {
      if (onLongPress) runOnJS(onLongPress)();
    },
  });

  const gesture = useSimultaneousGestures(pinch, pan, useExclusiveGestures(doubleTap, longPress));

  const animated = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));

  return (
    <View
      style={[styles.wrap, style]}
      onLayout={(e) => setSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="image"
    >
      <GestureDetector gesture={gesture}>
        <Animated.View style={[StyleSheet.absoluteFill, animated]}>
          <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="contain" />
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { overflow: 'hidden' },
});
