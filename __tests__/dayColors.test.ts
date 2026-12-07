import { colorRows, joinColors, parseColors, toggleColor } from '../src/lib/dayColors';

describe('parseColors', () => {
  it('예전 단일 값은 1개짜리 목록', () => {
    expect(parseColors('red')).toEqual(['red']);
  });
  it('쉼표로 나누고 모르는 키·중복은 뺀다', () => {
    expect(parseColors('red, blue,nope,red')).toEqual(['red', 'blue']);
  });
  it('최대 4개까지만', () => {
    expect(parseColors('red,orange,yellow,green,blue')).toEqual(['red', 'orange', 'yellow', 'green']);
  });
  it('빈 값은 빈 목록', () => {
    expect(parseColors('')).toEqual([]);
    expect(parseColors(null)).toEqual([]);
    expect(parseColors(undefined)).toEqual([]);
  });
});

describe('joinColors', () => {
  it('쉼표로 잇고, 비면 null', () => {
    expect(joinColors(['red', 'blue'])).toBe('red,blue');
    expect(joinColors([])).toBeNull();
  });
});

describe('toggleColor', () => {
  it('없으면 끝에 넣고 있으면 뺀다', () => {
    expect(toggleColor(['red'], 'blue')).toEqual(['red', 'blue']);
    expect(toggleColor(['red', 'blue'], 'red')).toEqual(['blue']);
  });
  it('4개가 차 있으면 더 넣지 않는다', () => {
    const full = ['red', 'orange', 'yellow', 'green'];
    expect(toggleColor(full, 'blue')).toEqual(full);
  });
});

describe('colorRows', () => {
  it('1·2개는 한 줄, 3·4개는 두 줄', () => {
    expect(colorRows([])).toEqual([]);
    expect(colorRows(['a'])).toEqual([['a']]);
    expect(colorRows(['a', 'b'])).toEqual([['a', 'b']]);
    expect(colorRows(['a', 'b', 'c'])).toEqual([['a', 'b'], ['c']]);
    expect(colorRows(['a', 'b', 'c', 'd'])).toEqual([['a', 'b'], ['c', 'd']]);
  });
});
