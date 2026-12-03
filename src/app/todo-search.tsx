/**
 * 할 일 검색 화면 (가계부 탭 '일자' 모드의 검색 버튼): 전체 기간의 TODO 내용을 찾아
 * 내용과 체크한 날(안 했으면 '미완료')을 보여준다.
 */
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { searchTodos, type Todo } from '../db/todos';
import { useDb } from '../hooks/useDb';
import { useDataVersion } from '../lib/dataVersion';
import { log } from '../lib/logger';
import { type Theme } from '../theme';
import { useStyles, useTheme } from '../lib/theme';

/** 입력이 멈춘 뒤 검색까지 기다리는 시간(ms) */
const DEBOUNCE_MS = 250;
/** 결과 최대 개수 */
const LIMIT = 300;

/** 'YYYY-MM' → 'YYYY년 M월' */
const ymLabel = (ym: string): string => `${ym.slice(0, 4)}년 ${parseInt(ym.slice(5, 7), 10)}월`;

/**
 * 할 일 검색 화면.
 */
export default function TodoSearchScreen() {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  // 목록 끝이 안드로이드 홈·내비 버튼에 가리지 않게 한다
  const insets = useSafeAreaInsets();
  const db = useDb();
  const version = useDataVersion();
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<{ query: string; items: Todo[] }>({ query: '', items: [] });

  useEffect(() => {
    const q = query.trim();
    let alive = true;
    const timer = setTimeout(() => {
      searchTodos(db, q, LIMIT)
        .then((items) => alive && setResult({ query: q, items }))
        .catch((e) => log.error('할 일 검색 실패', e));
    }, DEBOUNCE_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [db, query, version]);

  const { items } = result;
  const active = result.query !== '';

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: '할 일 검색' }} />
      <TextInput
        style={styles.input}
        value={query}
        onChangeText={setQuery}
        placeholder="할 일 내용 (전체 기간)"
        placeholderTextColor={theme.colors.subText}
        autoFocus
        autoCapitalize="none"
        returnKeyType="search"
        clearButtonMode="while-editing"
      />
      {active ? (
        <Text style={styles.summary}>
          {items.length >= LIMIT ? `${LIMIT}건 이상` : `${items.length}건`} · 완료 {items.filter((t) => t.done_date).length}건
        </Text>
      ) : null}
      <FlatList
        data={items}
        contentContainerStyle={{ paddingBottom: 16 + insets.bottom }}
        keyExtractor={(t) => String(t.id)}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListEmptyComponent={active ? <Text style={styles.empty}>검색 결과가 없습니다</Text> : undefined}
        renderItem={({ item }) => {
          const done = !!item.done_date;
          return (
            <View style={styles.item}>
              <Text style={[styles.text, done && styles.textDone]}>{item.text}</Text>
              <View style={styles.right}>
                <Text style={[styles.date, done && styles.dateDone]}>{done ? `☑ ${item.done_date}` : '미완료'}</Text>
                <Text style={styles.ym}>{ymLabel(item.ym)} 할 일</Text>
              </View>
            </View>
          );
        }}
      />
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: t.colors.bg },
    input: {
      margin: 10,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: t.radius,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 16,
      color: t.colors.text,
      backgroundColor: t.colors.surface,
    },
    summary: { paddingHorizontal: 14, paddingBottom: 6, fontSize: 13, color: t.colors.subText },
    empty: { textAlign: 'center', color: t.colors.subText, padding: 24 },
    item: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
    },
    text: { flex: 1, fontSize: 16, color: t.colors.text },
    textDone: { color: t.colors.subText },
    right: { alignItems: 'flex-end', marginLeft: 12 },
    date: { fontSize: 13, color: t.colors.muted },
    dateDone: { color: t.colors.primary, fontWeight: '600' },
    ym: { fontSize: 11, color: t.colors.subText, marginTop: 2 },
  });
