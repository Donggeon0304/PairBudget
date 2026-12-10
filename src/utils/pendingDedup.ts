import { ParsedNotification, PendingTransaction } from '../types';
import { generateTransactionHash } from '../services/BankNotificationParser';

export interface ApprovedTxRecord {
  amount: number;
  issuer: string;
  dateTime: string;
  packageName?: string;
  approvedAt: number;
}

export interface FirestoreTxSummary {
  id: string;
  amount: number;
  date: Date;
  type?: 'income' | 'expense';
  txHash?: string;
  createdBy?: string;
  isCouple?: boolean;
}

const TEN_MINUTES_MS = 10 * 60 * 1000;
const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const TWO_MINUTES_MS = 2 * 60 * 1000;

/**
 * 알림의 parsed.dateTime("MM/DD HH:MM") 또는 fallback 시각을 Date 객체로 변환
 */
export function parseNotificationDate(
  dateTime?: string | null,
  fallback?: Date | string,
): Date {
  const fb = fallback ? new Date(fallback) : new Date();
  const validFb = isNaN(fb.getTime()) ? new Date() : fb;
  const dt = (dateTime || '').trim();
  if (!dt) return validFb;

  const m = dt.match(/(\d{1,2})\/(\d{1,2})\s+(\d{2}):(\d{2})/);
  if (m) {
    const refYear = validFb.getFullYear();
    const targetMonth = parseInt(m[1], 10) - 1;
    const targetDay = parseInt(m[2], 10);
    const hours = parseInt(m[3], 10);
    const mins = parseInt(m[4], 10);

    // 연말(12월)/연초(1월) 경계 보정
    let year = refYear;
    if (validFb.getMonth() === 0 && targetMonth === 11) {
      year = refYear - 1;
    } else if (validFb.getMonth() === 11 && targetMonth === 0) {
      year = refYear + 1;
    }

    return new Date(year, targetMonth, targetDay, hours, mins, 0, 0);
  }

  const parsed = new Date(dt);
  return isNaN(parsed.getTime()) ? validFb : parsed;
}

function truncateToMinute(date: Date): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
    0,
    0,
  );
}

function diffMinutes(d1: Date, d2: Date): number {
  return Math.abs(d1.getTime() - d2.getTime()) / 60000;
}

/**
 * 백그라운드 알림 수신 시 기존 대기 목록에서 중복 항목 인덱스 탐색.
 * - 같은 앱(packageName 동일) 알림은 연속 결제(예: 1,000원 x 5회) 누락 방지를 위해 항상 별개 거래로 유지(-1 반환).
 * - 서로 다른 앱(문자/은행/카드/카톡 등)에서 온 동일 금액+타입 알림은 기존 ±10분(또는 receivedAt 기준) 규칙으로 중복 탐지.
 */
export function findDuplicatePendingIndex(
  existing: PendingTransaction[],
  candidateParsed: ParsedNotification,
  candidatePkg: string,
  now: Date = new Date(),
): number {
  const newDt = (candidateParsed.dateTime || '').trim();
  const issuer1 = (candidateParsed.cardIssuer || '').toLowerCase().replace(/\s+/g, '');

  for (let i = 0; i < existing.length; i++) {
    const p = existing[i];
    const existReceivedAt = new Date(p.receivedAt);
    const timeDiffMs = Math.abs(now.getTime() - existReceivedAt.getTime());

    const existDt = (p.parsed.dateTime || '').trim();
    const hasSameDateTime = newDt !== '' && existDt !== '' && newDt === existDt;

    if (!hasSameDateTime && timeDiffMs >= FIFTEEN_MINUTES_MS) {
      continue;
    }

    if (p.parsed.amount !== candidateParsed.amount) continue;
    if (p.parsed.incomeOrExpense !== candidateParsed.incomeOrExpense) continue;

    // 같은 앱(packageName)에서 온 알림 → 별개 거래로 유지 (UI에서 중복 의심 배지로 안내)
    if (candidatePkg && p.parsed.packageName && candidatePkg === p.parsed.packageName) {
      continue;
    }

    const issuer2 = (p.parsed.cardIssuer || '').toLowerCase().replace(/\s+/g, '');
    const bothHaveIssuer = issuer1 !== '' && issuer2 !== '';
    const isDefinitelyDifferentIssuer =
      bothHaveIssuer && !issuer1.includes(issuer2) && !issuer2.includes(issuer1);
    const isSameOrUnknownIssuer = !isDefinitelyDifferentIssuer;

    if (isSameOrUnknownIssuer) {
      if (newDt && existDt) {
        if (newDt === existDt) return i;
        const d1 = parseNotificationDate(newDt, now);
        const d2 = parseNotificationDate(existDt, existReceivedAt);
        if (diffMinutes(d1, d2) <= 10) return i;
        continue;
      }

      if (newDt || existDt) {
        const d1 = newDt
          ? parseNotificationDate(newDt, now)
          : truncateToMinute(now);
        const d2 = existDt
          ? parseNotificationDate(existDt, existReceivedAt)
          : truncateToMinute(existReceivedAt);
        if (diffMinutes(d1, d2) <= 10) return i;
        continue;
      }

      if (timeDiffMs > TWO_MINUTES_MS) {
        continue;
      }
      return i;
    }

    // 서로 다른 금융사 + 서로 다른 앱
    if (candidatePkg && p.parsed.packageName && candidatePkg !== p.parsed.packageName) {
      if (newDt && existDt) {
        const d1 = parseNotificationDate(newDt, now);
        const d2 = parseNotificationDate(existDt, existReceivedAt);
        if (diffMinutes(d1, d2) <= 10) return i;
        continue;
      }

      if (newDt || existDt) {
        const d1 = newDt
          ? parseNotificationDate(newDt, now)
          : truncateToMinute(now);
        const d2 = existDt
          ? parseNotificationDate(existDt, existReceivedAt)
          : truncateToMinute(existReceivedAt);
        if (diffMinutes(d1, d2) <= 10) return i;
        continue;
      }

      // 둘 다 dateTime이 없으면 15분 이내(위 조건 통과) 중복 처리
      return i;
    }
  }

  return -1;
}

/**
 * 이미 등록 완료된 거래와 다른 앱에서 뒤늦게 들어온 중복 알림인지 판별.
 * 같은 packageName에서 들어오는 알림은 연속 결제 보호를 위해 차단하지 않음.
 */
export function isApprovedCrossAppDuplicate(
  approvedList: ApprovedTxRecord[],
  amount: number,
  issuer: string,
  dateTime: string,
  packageName?: string,
): boolean {
  const normalizedIssuer = (issuer || '').toLowerCase().replace(/\s+/g, '');
  const normalizedDateTime = (dateTime || '').trim();
  if (!normalizedDateTime) return false;

  return approvedList.some(approved => {
    if (approved.amount !== amount) return false;

    // 같은 앱 연속 결제는 차단하지 않음 (예: 같은 카드/페이 앱에서 1,000원 연속 결제)
    if (packageName && approved.packageName && packageName === approved.packageName) {
      return false;
    }

    if (
      normalizedIssuer &&
      approved.issuer &&
      !normalizedIssuer.includes(approved.issuer) &&
      !approved.issuer.includes(normalizedIssuer)
    ) {
      return false;
    }

    if (normalizedDateTime === approved.dateTime) return true;
    const d1 = parseNotificationDate(normalizedDateTime);
    const d2 = parseNotificationDate(approved.dateTime);
    return diffMinutes(d1, d2) <= 10;
  });
}

/**
 * 승인 대기 화면 로드 시 Firestore에 이미 다른 모임원이 등록한 공동통장 거래와 겹치는 대기 항목 ID를 찾습니다.
 * - 본인이 등록한 거래(createdBy === currentUserId)는 연속 결제(1,000원 x 5회 등) 보호를 위해 자동 삭제하지 않습니다.
 * - 내 대기 항목과 모임원 등록 거래가 모두 공동(isCouple === true)일 때만 중복으로 정리하며, 개인 거래는 건드리지 않습니다.
 * - 각 Firestore 문서는 최대 1개의 대기 항목과만 1:1 매칭되어 소진됩니다.
 */
export function findAutoCleanablePendingIds(
  pendingItems: PendingTransaction[],
  firestoreDocs: FirestoreTxSummary[],
  currentUserId: string | undefined,
  getIsCoupleFn: (item: PendingTransaction) => boolean,
): string[] {
  if (!currentUserId || pendingItems.length === 0 || firestoreDocs.length === 0) {
    return [];
  }

  const usedDocIds = new Set<string>();
  const toRemoveIds: string[] = [];

  for (const item of pendingItems) {
    const itemAmount = item.parsed.amount;
    if (!itemAmount || itemAmount <= 0) continue;

    // 개인(isCouple=false) 항목은 모임원의 공동/개인 내역과 무관하게 유지
    const itemIsCouple = getIsCoupleFn(item);
    if (!itemIsCouple) continue;

    const itemType: 'income' | 'expense' =
      item.parsed.incomeOrExpense === 'income' ? 'income' : 'expense';
    const itemDate = parseNotificationDate(item.parsed.dateTime, item.receivedAt);
    const itemHash = generateTransactionHash(
      itemAmount,
      item.parsed.merchant,
      item.parsed.dateTime,
      item.parsed.cardIssuer,
      item.receivedAt,
    );

    const candidates = firestoreDocs.filter(doc => {
      if (usedDocIds.has(doc.id)) return false;
      // 본인이 등록한 내역으로 다른 연속 결제 대기 항목을 지우지 않음
      if (!doc.createdBy || doc.createdBy === currentUserId) return false;
      // 둘 다 공동(isCouple)으로 처리된 경우에만 모임원 간 중복 정리
      if (!doc.isCouple) return false;
      if (Math.abs(doc.amount) !== Math.abs(itemAmount)) return false;
      if (doc.type && doc.type !== itemType) return false;
      if (Math.abs(doc.date.getTime() - itemDate.getTime()) > TEN_MINUTES_MS) return false;
      return true;
    });

    const matchedDoc =
      candidates.find(doc => doc.txHash && doc.txHash === itemHash) || candidates[0];

    if (matchedDoc) {
      usedDocIds.add(matchedDoc.id);
      toRemoveIds.push(item.id);
    }
  }

  return toRemoveIds;
}

/**
 * 등록 시 모임 내 다른 구성원이 이미 동일한 공동통장 거래를 등록했는지 확인합니다.
 * 본인 항목과 기존 모임원 거래가 모두 공동(isCouple === true)일 때만 중복 차단하며,
 * 한쪽이라도 개인(false)이면 독립 저장을 허용합니다.
 */
export function hasPartnerCoupleDuplicate(
  currentIsCouple: boolean,
  existingDocs: Array<{ createdBy?: string; isCouple?: boolean }>,
  currentUserId: string | undefined,
): boolean {
  if (!currentIsCouple || !currentUserId) return false;
  return existingDocs.some(
    doc =>
      Boolean(doc.createdBy) &&
      doc.createdBy !== currentUserId &&
      Boolean(doc.isCouple),
  );
}

/**
 * 단일 항목 등록 시 함께 정리할 수 있는 "다른 앱에서 온 동일 거래" 대기 항목 ID 추출.
 * 금액, 입출금 타입, ±10분 시간 범위가 모두 일치하고 packageName이 다를 때만 포함합니다.
 */
export function findCrossAppRelatedPendingIds(
  registeredItem: PendingTransaction,
  registeredAmount: number,
  registeredType: 'income' | 'expense',
  pendingItems: PendingTransaction[],
): string[] {
  const pkg = registeredItem.parsed.packageName;
  if (!pkg) return [];

  const regDate = parseNotificationDate(
    registeredItem.parsed.dateTime,
    registeredItem.receivedAt,
  );

  const relatedIds: string[] = [];
  for (const p of pendingItems) {
    if (p.id === registeredItem.id) continue;
    if (!p.parsed.packageName || p.parsed.packageName === pkg) continue;
    if ((p.parsed.amount ?? 0) !== registeredAmount) continue;
    const pType: 'income' | 'expense' =
      p.parsed.incomeOrExpense === 'income' ? 'income' : 'expense';
    if (pType !== registeredType) continue;

    const pDate = parseNotificationDate(p.parsed.dateTime, p.receivedAt);
    if (Math.abs(pDate.getTime() - regDate.getTime()) <= TEN_MINUTES_MS) {
      relatedIds.push(p.id);
    }
  }

  return relatedIds;
}
