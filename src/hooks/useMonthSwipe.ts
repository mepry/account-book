/**
 * 달력 가로 스와이프로 달 이동 + 달이 바뀔 때 이동 방향으로 살짝 밀려 들어오는 애니메이션.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, PanResponder } from 'react-native';
import { shiftYm } from '../components/MonthNav';

/** 손가락을 왼쪽으로 밀 때 이동할 달 수 (+1 = 다음 달). 오른쪽으로 밀면 반대. */
const SWIPE_LEFT_DELTA = +1;
/** 달 이동으로 인정하는 가로 이동 거리(px) */
const SWIPE_MIN_DX = 50;
/** 달 바뀜 애니메이션 시간(ms) */
const MONTH_ANIM_MS = 180;

/**
 * 스와이프 핸들러와 달력에 붙일 애니메이션 스타일.
 * @param setYm 보고 있는 달 바꾸기
 * @param shownYm 지금 화면에 그려진 달 (데이터를 다 불러온 뒤 바뀌는 값)
 */
export function useMonthSwipe(setYm: (update: (cur: string) => string) => void, shownYm: string) {
  // 세로 스크롤·날짜 탭은 그대로 두고 가로로 충분히 밀 때만 잡는다
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 20 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderTerminationRequest: () => false,
        onPanResponderRelease: (_, g) => {
          if (Math.abs(g.dx) < SWIPE_MIN_DX) return;
          const delta = g.dx < 0 ? SWIPE_LEFT_DELTA : -SWIPE_LEFT_DELTA;
          setYm((cur) => shiftYm(cur, delta));
        },
      }),
    [setYm],
  );

  // 그려지기 전에 시작값을 넣어야 새 달이 한 프레임 번쩍이지 않으므로 useLayoutEffect
  const [opacity] = useState(() => new Animated.Value(1));
  const [shift] = useState(() => new Animated.Value(0));
  const prevYm = useRef(shownYm);
  useLayoutEffect(() => {
    if (prevYm.current === shownYm) return;
    const dir = shownYm > prevYm.current ? 1 : -1;
    prevYm.current = shownYm;
    opacity.setValue(0.4);
    shift.setValue(dir * 28);
    const config = { toValue: 0, duration: MONTH_ANIM_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true };
    Animated.parallel([Animated.timing(opacity, { ...config, toValue: 1 }), Animated.timing(shift, config)]).start();
  }, [shownYm, opacity, shift]);

  return { panHandlers: swipe.panHandlers, calendarStyle: { opacity, transform: [{ translateX: shift }] } };
}
