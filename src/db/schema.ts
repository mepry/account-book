/**
 * 앱 DB 스키마와 초기화.
 * 합계·달력·통계는 반드시 v_ledger 뷰를 사용한다 (할부 총액 행 이중 집계 방지).
 */
import type { SqlDb } from './adapter';

export const SCHEMA_VERSION = 2;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id INTEGER REFERENCES categories(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('expense', 'income')),
  default_excluded INTEGER NOT NULL DEFAULT 0, -- 쓰지 않음 (예전 DB 호환)
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS payment_methods (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('expense', 'income')),
  kind TEXT NOT NULL DEFAULT 'normal'
    CHECK (kind IN ('normal', 'installment_parent', 'installment_part')),
  date TEXT NOT NULL,
  time TEXT NOT NULL DEFAULT '00:00',
  amount INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  memo TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  payment_method_id INTEGER REFERENCES payment_methods(id) ON DELETE SET NULL,
  installment_months INTEGER NOT NULL DEFAULT 1,
  installment_seq INTEGER,
  parent_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE,
  excluded INTEGER NOT NULL DEFAULT 0 -- 쓰지 않음 (예전 DB 호환)
);
CREATE INDEX IF NOT EXISTS idx_tx_type_date ON transactions(type, date);
CREATE INDEX IF NOT EXISTS idx_tx_parent ON transactions(parent_id);

CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS transaction_tags (
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (transaction_id, tag_id)
);
CREATE INDEX IF NOT EXISTS idx_tt_tag ON transaction_tags(tag_id);

CREATE TABLE IF NOT EXISTS benefit_types (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS transaction_benefits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  benefit_type_id INTEGER NOT NULL REFERENCES benefit_types(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_tb_tx ON transaction_benefits(transaction_id);

-- 앱 설정 (테마 등)
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 날짜별 이모지 (지출·수입 달력 공용)
CREATE TABLE IF NOT EXISTS day_marks (
  date TEXT PRIMARY KEY,
  emoji TEXT NOT NULL
);

-- 날짜별 칸 배경색 (지출·수입 달력 공용, 값은 theme.ts DAY_COLORS의 키, 쉼표로 최대 4개 "red,blue")
CREATE TABLE IF NOT EXISTS day_colors (
  date TEXT PRIMARY KEY,
  color TEXT NOT NULL
);

-- 날짜별 메모 (지출·수입 달력 공용)
CREATE TABLE IF NOT EXISTS day_memos (
  date TEXT PRIMARY KEY,
  memo TEXT NOT NULL
);

-- 사용자가 직접 지정한 휴일 이름 (자동 공휴일 이름보다 우선)
CREATE TABLE IF NOT EXISTS day_holidays (
  date TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

-- 할 일. done_date = 체크한 날 (NULL = 아직 안 함)
CREATE TABLE IF NOT EXISTS todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  done_date TEXT,
  done_at INTEGER,
  ym TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_todos_done ON todos(done_date);

-- 시간 투두 (일정 달력). 1시간 단위: start_hour 0~23부터 hours시간 (start_hour + hours <= 24)
CREATE TABLE IF NOT EXISTS schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  start_hour INTEGER NOT NULL,
  hours INTEGER NOT NULL DEFAULT 1,
  text TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_schedules_date ON schedules(date);

-- 월별 고정지출·예산 (카테고리별 계획 금액). 한 달에 한 카테고리는 한 번만
CREATE TABLE IF NOT EXISTS budget_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ym TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('fixed', 'budget')),
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  UNIQUE (ym, category_id)
);

-- 카드 결제 문자 자동 추가 기록 (같은 문자 중복 방지, 취소 문자 대상 찾기)
CREATE TABLE IF NOT EXISTS sms_imports (
  key TEXT PRIMARY KEY,
  transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  received_at TEXT NOT NULL
);

-- 보관함 이미지. 파일은 앱 전용 폴더 attachments/{file_name}, 썸네일은 thumbs/{thumb_name}
CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'etc' CHECK (kind IN ('payslip', 'receipt', 'ticket', 'etc')),
  file_name TEXT NOT NULL,
  thumb_name TEXT NOT NULL,
  original_name TEXT,
  mime TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  size_bytes INTEGER,
  sha256 TEXT UNIQUE,
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  doc_date TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attachments_doc_date ON attachments(doc_date);

CREATE TABLE IF NOT EXISTS attachment_tags (
  attachment_id INTEGER NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (attachment_id, tag_id)
);

-- 이미지 ↔ 거래(target_id = 거래 id, 할부면 총액 행) / 날짜(target_id = YYYY-MM-DD)
CREATE TABLE IF NOT EXISTS attachment_links (
  attachment_id INTEGER NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('transaction', 'date')),
  target_id TEXT NOT NULL,
  PRIMARY KEY (attachment_id, target_type, target_id)
);
CREATE INDEX IF NOT EXISTS idx_attachment_links_target ON attachment_links(target_type, target_id);

-- 월급명세서 (이미지 없이도 저장 가능)
CREATE TABLE IF NOT EXISTS payslips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attachment_id INTEGER UNIQUE REFERENCES attachments(id) ON DELETE SET NULL,
  ym TEXT NOT NULL,
  pay_date TEXT,
  gross INTEGER NOT NULL,
  deduction_total INTEGER NOT NULL,
  net INTEGER NOT NULL,
  income_tax INTEGER NOT NULL DEFAULT 0,
  local_tax INTEGER NOT NULL DEFAULT 0,
  nontaxable INTEGER NOT NULL DEFAULT 0,
  income_transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  memo TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_payslips_ym ON payslips(ym);

CREATE TABLE IF NOT EXISTS payslip_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payslip_id INTEGER NOT NULL REFERENCES payslips(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('pay', 'deduct')),
  name TEXT NOT NULL,
  amount INTEGER NOT NULL,
  taxable INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_payslip_items_payslip ON payslip_items(payslip_id);

CREATE VIEW IF NOT EXISTS v_ledger AS
  SELECT * FROM transactions WHERE kind != 'installment_parent';
`;

/** 처음 넣는 기본 혜택 종류 */
const DEFAULT_BENEFIT_TYPES = ['카카오포인트', '네이버포인트', '할인쿠폰'];

/** 새로 설치했을 때 넣는 기본 카테고리 (대분류: 소분류[]) */
const DEFAULT_CATEGORIES: Record<'expense' | 'income', [string, string[]][]> = {
  expense: [
    ['식비', ['식사/간식', '배달']],
    ['카페/음료', ['음료']],
    ['교통비', ['대중교통', '택시']],
    ['쇼핑비', ['옷', '전자제품']],
    ['미용비', ['화장품', '미용실']],
    ['문화생활비', ['영화/공연', '도서']],
    ['주거생활비', ['통신비', '생활용품']],
    ['건강관리비', ['병원/약']],
    ['사회생활비', ['선물/용돈']],
    ['저축', ['예금/적금', '주식/펀드']],
    ['기타', []],
  ],
  income: [
    ['근로소득', ['급여', '보너스']],
    ['기타', []],
  ],
};

/**
 * 스키마를 만들고, 카테고리가 비어 있으면 기본 카테고리를 넣는다.
 * @param db 대상 DB
 */
export async function initSchema(db: SqlDb): Promise<void> {
  await db.exec('PRAGMA foreign_keys = ON;');
  await db.exec(SCHEMA_SQL);
  await ensureColumn(db, 'todos', 'done_at', 'INTEGER');
  // 연말정산 카드공제 종류: credit / debit / cash_receipt / none (NULL = 미지정)
  await ensureColumn(db, 'payment_methods', 'deduction_kind', 'TEXT');
  // 할 일은 달별 (ym 열이 없던 때 만든 할 일은 추가한 달로)
  await ensureColumn(db, 'todos', 'ym', 'TEXT');
  await db.exec(`UPDATE todos SET ym = substr(created_at, 1, 7) WHERE ym IS NULL;
    CREATE INDEX IF NOT EXISTS idx_todos_ym ON todos(ym);`);
  const row = await db.first<{ n: number }>('SELECT COUNT(*) AS n FROM categories');
  if (!row || row.n === 0) await seedDefaultCategories(db);
  const bt = await db.first<{ n: number }>('SELECT COUNT(*) AS n FROM benefit_types');
  if (!bt || bt.n === 0) await seedDefaultBenefitTypes(db);
  const version = (await db.first<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0;
  if (version < SCHEMA_VERSION) await db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
}

/**
 * 예전에 만든 표에 없는 열을 더한다 (CREATE TABLE IF NOT EXISTS는 기존 표를 바꾸지 않으므로).
 * @param db 대상 DB
 * @param table 표 이름 (코드 상수만)
 * @param column 열 이름 (코드 상수만)
 * @param type 열 타입
 */
async function ensureColumn(db: SqlDb, table: string, column: string, type: string): Promise<void> {
  const cols = await db.all<{ name: string }>(`PRAGMA table_info(${table})`);
  if (!cols.some((c) => c.name === column)) await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`);
}

/**
 * 기본 혜택 종류를 넣는다.
 * @param db 대상 DB
 */
export async function seedDefaultBenefitTypes(db: SqlDb): Promise<void> {
  for (const [i, name] of DEFAULT_BENEFIT_TYPES.entries()) {
    await db.run('INSERT OR IGNORE INTO benefit_types (name, sort) VALUES (?, ?)', [name, i]);
  }
}

/**
 * 기본 카테고리를 넣는다.
 * @param db 대상 DB
 */
export async function seedDefaultCategories(db: SqlDb): Promise<void> {
  await db.transaction(async () => {
    for (const type of ['expense', 'income'] as const) {
      let sort = 0;
      for (const [major, minors] of DEFAULT_CATEGORIES[type]) {
        const { lastInsertRowId } = await db.run(
          'INSERT INTO categories (name, parent_id, type, sort) VALUES (?, NULL, ?, ?)',
          [major, type, sort++],
        );
        let sub = 0;
        for (const minor of minors) {
          await db.run('INSERT INTO categories (name, parent_id, type, sort) VALUES (?, ?, ?, ?)', [
            minor,
            lastInsertRowId,
            type,
            sub++,
          ]);
        }
      }
    }
    await db.run("INSERT INTO payment_methods (name, sort) VALUES ('현금', 0), ('카드', 1)");
  });
}
