/**
 * 색 도우미.
 */

/**
 * '#rrggbb' 색에 투명도를 붙여 'rgba(r, g, b, a)'로 바꾼다. 형식이 다르면 그대로 돌려준다.
 * @param hex '#rrggbb'
 * @param alpha 0~1
 */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
