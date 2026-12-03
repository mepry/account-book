import { useEffect, useState } from 'react';
import { Keyboard } from 'react-native';

/**
 * 키보드 높이 (안 보이면 0).
 * Android edge-to-edge에서는 키보드가 떠도 화면이 줄지 않아서, 가려지는 만큼 직접 비켜 주는 데 쓴다.
 */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}
