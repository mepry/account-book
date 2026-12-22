/**
 * 루트 레이아웃: 앱 DB(SQLiteProvider) 초기화 + 테마 + 제스처 루트 + 스택(탭, 설정, 검색, 할 일, 이미지 상세).
 */
import { Stack } from 'expo-router';
import { SQLiteProvider, type SQLiteDatabase } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { cleanOrphanFiles } from '../db/attachments';
import { wrapExpoDb } from '../db/expoAdapter';
import { initSchema } from '../db/schema';
import { useSmsAutoImport } from '../hooks/useSmsAutoImport';
import { expoAttachmentStore } from '../lib/attachmentFiles';
import { log } from '../lib/logger';
import { ThemeProvider, useTheme } from '../lib/theme';

/**
 * DB가 처음 열릴 때 스키마를 만들고, DB에 없는 첨부 파일을 정리한다 (정리는 기다리지 않음).
 */
async function onInit(db: SQLiteDatabase): Promise<void> {
  const wrapped = wrapExpoDb(db);
  await initSchema(wrapped);
  cleanOrphanFiles(wrapped, expoAttachmentStore)
    .then((n) => n > 0 && log.info(`[attachments] 고아 파일 ${n}개 삭제`))
    .catch((e) => log.error('고아 파일 정리 실패', e));
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SQLiteProvider databaseName="accountbook.db" onInit={onInit}>
        <ThemeProvider>
          <ThemedStack />
        </ThemeProvider>
      </SQLiteProvider>
    </GestureHandlerRootView>
  );
}

/** 테마 색을 쓰는 스택 (설정·검색 화면 헤더 포함) */
function ThemedStack() {
  const theme = useTheme();
  // 카드 결제 문자 자동 추가 (설정에서 켠 경우, APK에서만)
  useSmsAutoImport();
  const { colors } = theme;
  return (
    <>
      <StatusBar style={theme.statusBar} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.header },
          headerTintColor: colors.headerText,
          headerShadowVisible: theme.colors.header !== theme.colors.bg,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="settings" options={{ title: '설정' }} />
        <Stack.Screen name="search" options={{ title: '검색' }} />
        <Stack.Screen name="todo-search" options={{ title: '할 일 검색' }} />
        <Stack.Screen name="todos" options={{ title: '할 일' }} />
        <Stack.Screen name="attachment/[id]" options={{ title: '이미지' }} />
      </Stack>
    </>
  );
}
