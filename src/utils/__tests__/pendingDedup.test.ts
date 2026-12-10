/**
 * pendingDedup 유닛 테스트
 *
 * 실행: npx jest src/utils/__tests__/pendingDedup.test.ts
 */

import { ParsedNotification, PendingTransaction } from '../../types';
import {
  parseNotificationDate,
  findDuplicatePendingIndex,
  isApprovedCrossAppDuplicate,
  findAutoCleanablePendingIds,
  findCrossAppRelatedPendingIds,
  hasPartnerCoupleDuplicate,
  ApprovedTxRecord,
  FirestoreTxSummary,
} from '../pendingDedup';
import { parseNotification, generateTransactionHash } from '../../services/BankNotificationParser';

function makePending(
  id: string,
  overrides: Partial<ParsedNotification> & { receivedAt?: Date; isCouple?: boolean } = {},
): PendingTransaction {
  const { receivedAt, isCouple, ...parsedOverrides } = overrides;
  return {
    id,
    parsed: {
      cardIssuer: '카카오뱅크',
      transactionType: 'approve',
      amount: 1000,
      merchant: '스타벅스',
      dateTime: null,
      balance: null,
      incomeOrExpense: 'expense',
      raw: '출금 1,000원 스타벅스',
      packageName: 'com.kakaobank.channel',
      ...parsedOverrides,
    },
    receivedAt: receivedAt || new Date(2026, 11, 10, 10, 39, 0),
    status: 'pending',
    isCouple: isCouple ?? false,
  };
}

describe('pendingDedup', () => {
  describe('parseNotificationDate', () => {
    it('should parse MM/DD HH:MM relative to fallback year', () => {
      const fb = new Date(2026, 11, 10, 11, 0, 0);
      const d = parseNotificationDate('12/10 10:39', fb);
      expect(d.getFullYear()).toBe(2026);
      expect(d.getMonth()).toBe(11);
      expect(d.getDate()).toBe(10);
      expect(d.getHours()).toBe(10);
      expect(d.getMinutes()).toBe(39);
    });

    it('should handle Dec/Jan year rollover properly', () => {
      const janFallback = new Date(2027, 0, 2, 0, 10, 0);
      const decParsed = parseNotificationDate('12/31 23:55', janFallback);
      expect(decParsed.getFullYear()).toBe(2026);
      expect(decParsed.getMonth()).toBe(11);
      expect(decParsed.getDate()).toBe(31);
    });

    it('should fall back to receivedAt when dateTime is empty', () => {
      const fb = new Date(2026, 11, 10, 10, 39, 15);
      expect(parseNotificationDate(null, fb).getTime()).toBe(fb.getTime());
    });
  });

  describe('findDuplicatePendingIndex', () => {
    it('keeps both KakaoBank deposit + cashback summary notifications (same app, 1 min apart)', () => {
      const t1 = new Date(2026, 11, 10, 10, 39, 10);
      const t2 = new Date(2026, 11, 10, 10, 40, 12);

      const firstParsed = parseNotification(
        '입금 1,771원 프렌즈 체크카드 캐시백 → 입출금통장(1893)',
        'com.kakaobank.channel',
      );
      const secondParsed = parseNotification(
        '프렌즈 체크카드 캐시백 입금결과 안내 11월 프렌즈 체크카드(7326) 결제금액에 대한 캐시백 1,771원이 계좌로 입금되었습니다.\n- 기본 캐시백 1,771원\n- 프로모션 캐시백 0원',
        'com.kakaobank.channel',
      );

      expect(firstParsed.cardIssuer).toBe('카카오뱅크');
      expect(secondParsed.cardIssuer).toBe('카카오뱅크');
      expect(firstParsed.amount).toBe(1771);
      expect(secondParsed.amount).toBe(1771);

      const existing: PendingTransaction[] = [
        {
          id: 'p1',
          parsed: firstParsed,
          receivedAt: t1,
          status: 'pending',
          isCouple: true,
        },
      ];

      expect(
        findDuplicatePendingIndex(existing, secondParsed, 'com.kakaobank.channel', t2),
      ).toBe(-1);
    });

    it('keeps 5 consecutive 1,000 KRW payments from the same card app', () => {
      const existing: PendingTransaction[] = [];
      for (let i = 0; i < 4; i++) {
        const dt = new Date(2026, 11, 10, 11, i, 5);
        const parsed = parseNotification(
          `[KB국민카드] 1,000원 승인 12/10 11:0${i} 자판기`,
          'com.kbcard.cxh.appcard',
        );
        expect(findDuplicatePendingIndex(existing, parsed, 'com.kbcard.cxh.appcard', dt)).toBe(-1);
        existing.push({
          id: `k_${i}`,
          parsed,
          receivedAt: dt,
          status: 'pending',
          isCouple: false,
        });
      }

      const fifthTime = new Date(2026, 11, 10, 11, 4, 5);
      const fifthParsed = parseNotification(
        '[KB국민카드] 1,000원 승인 12/10 11:04 자판기',
        'com.kbcard.cxh.appcard',
      );
      expect(findDuplicatePendingIndex(existing, fifthParsed, 'com.kbcard.cxh.appcard', fifthTime)).toBe(-1);
      expect(existing).toHaveLength(4);
    });

    it('deduplicates cross-app notifications (card app + SMS) within 10 minutes', () => {
      const appTime = new Date(2026, 11, 10, 11, 0, 5);
      const smsTime = new Date(2026, 11, 10, 11, 1, 20);

      const appItem = makePending('app1', {
        cardIssuer: 'KB국민',
        amount: 15000,
        merchant: '스타벅스',
        dateTime: '12/10 11:00',
        packageName: 'com.kbcard.cxh.appcard',
        receivedAt: appTime,
      });

      const smsParsed: ParsedNotification = {
        cardIssuer: 'KB국민',
        transactionType: 'approve',
        amount: 15000,
        merchant: '스타벅스 강남점',
        dateTime: '12/10 11:01',
        balance: null,
        incomeOrExpense: 'expense',
        raw: '[KB국민카드] 승인 15,000원 12/10 11:01 스타벅스 강남점',
        packageName: 'com.samsung.android.messaging',
      };

      expect(
        findDuplicatePendingIndex([appItem], smsParsed, 'com.samsung.android.messaging', smsTime),
      ).toBe(0);
    });

    it('deduplicates cross-app notifications with different issuers within 10 minutes', () => {
      const t1 = new Date(2026, 11, 10, 11, 0, 0);
      const t2 = new Date(2026, 11, 10, 11, 2, 0);

      const spayItem = makePending('spay1', {
        cardIssuer: '삼성페이',
        amount: 8500,
        merchant: '버거킹',
        dateTime: '12/10 11:00',
        packageName: 'com.samsung.android.spay',
        receivedAt: t1,
      });

      const cardParsed: ParsedNotification = {
        cardIssuer: '신한',
        transactionType: 'approve',
        amount: 8500,
        merchant: '버거킹',
        dateTime: '12/10 11:02',
        balance: null,
        incomeOrExpense: 'expense',
        raw: '[신한카드] 8,500원 승인 12/10 11:02 버거킹',
        packageName: 'com.shinhancard.smartshinhan',
      };

      expect(
        findDuplicatePendingIndex([spayItem], cardParsed, 'com.shinhancard.smartshinhan', t2),
      ).toBe(0);
    });

    it('handles month boundary (02/28 23:58 vs 03/01 00:02) accurately for cross-app dedup', () => {
      const febTime = new Date(2026, 1, 28, 23, 58, 0);
      const marTime = new Date(2026, 2, 1, 0, 2, 0);

      const appItem = makePending('feb1', {
        cardIssuer: '신한',
        amount: 12000,
        dateTime: '02/28 23:58',
        packageName: 'com.shinhancard.smartshinhan',
        receivedAt: febTime,
      });

      const smsParsed: ParsedNotification = {
        cardIssuer: '신한',
        transactionType: 'approve',
        amount: 12000,
        merchant: '야식',
        dateTime: '03/01 00:02',
        balance: null,
        incomeOrExpense: 'expense',
        raw: '[신한] 12,000원 승인 03/01 00:02 야식',
        packageName: 'com.samsung.android.messaging',
      };

      expect(
        findDuplicatePendingIndex([appItem], smsParsed, 'com.samsung.android.messaging', marTime),
      ).toBe(0);
    });

    it('does not deduplicate cross-app notifications more than 10 minutes apart', () => {
      const t1 = new Date(2026, 11, 10, 11, 0, 0);
      const t2 = new Date(2026, 11, 10, 11, 12, 0);

      const item = makePending('app1', {
        cardIssuer: 'KB국민',
        amount: 5000,
        dateTime: '12/10 11:00',
        packageName: 'com.kbcard.cxh.appcard',
        receivedAt: t1,
      });

      const smsParsed: ParsedNotification = {
        cardIssuer: 'KB국민',
        transactionType: 'approve',
        amount: 5000,
        merchant: '카페',
        dateTime: '12/10 11:12',
        balance: null,
        incomeOrExpense: 'expense',
        raw: '[KB국민] 5,000원 12/10 11:12 카페',
        packageName: 'com.samsung.android.messaging',
      };

      expect(
        findDuplicatePendingIndex([item], smsParsed, 'com.samsung.android.messaging', t2),
      ).toBe(-1);
    });
  });

  describe('isApprovedCrossAppDuplicate', () => {
    it('allows consecutive payments from the same app right after approving one', () => {
      const list: ApprovedTxRecord[] = [
        {
          amount: 1000,
          issuer: 'kb국민',
          dateTime: '12/10 11:00',
          packageName: 'com.kbcard.cxh.appcard',
          approvedAt: Date.now(),
        },
      ];

      expect(
        isApprovedCrossAppDuplicate(
          list,
          1000,
          'KB국민',
          '12/10 11:01',
          'com.kbcard.cxh.appcard',
        ),
      ).toBe(false);
    });

    it('blocks late SMS duplicate from another app after card push was already approved', () => {
      const list: ApprovedTxRecord[] = [
        {
          amount: 1000,
          issuer: 'kb국민',
          dateTime: '12/10 11:00',
          packageName: 'com.kbcard.cxh.appcard',
          approvedAt: Date.now(),
        },
      ];

      expect(
        isApprovedCrossAppDuplicate(
          list,
          1000,
          'KB국민',
          '12/10 11:01',
          'com.samsung.android.messaging',
        ),
      ).toBe(true);
    });
  });

  describe('findAutoCleanablePendingIds', () => {
    it('does NOT delete remaining consecutive 1,000 KRW items registered by self', () => {
      const base = new Date(2026, 11, 10, 11, 0, 0);
      const pending = [
        makePending('p2', { amount: 1000, dateTime: '12/10 11:01', receivedAt: new Date(base.getTime() + 60000) }),
        makePending('p3', { amount: 1000, dateTime: '12/10 11:02', receivedAt: new Date(base.getTime() + 120000) }),
      ];

      const selfRegisteredDoc: FirestoreTxSummary = {
        id: 'fs1',
        amount: 1000,
        date: base,
        type: 'expense',
        createdBy: 'user_me',
        isCouple: false,
        txHash: generateTransactionHash(1000, '스타벅스', '12/10 11:00', '카카오뱅크', base),
      };

      const toRemove = findAutoCleanablePendingIds(
        pending,
        [selfRegisteredDoc],
        'user_me',
        item => Boolean(item.isCouple),
      );
      expect(toRemove).toEqual([]);
    });

    it('removes 1-to-1 matching couple transaction already registered by partner', () => {
      const t1 = new Date(2026, 11, 10, 10, 39, 0);
      const pending = [
        makePending('couple_1', {
          amount: 1771,
          incomeOrExpense: 'income',
          merchant: '프렌즈 체크카드 캐시백',
          receivedAt: t1,
          isCouple: true,
        }),
        makePending('couple_2', {
          amount: 1771,
          incomeOrExpense: 'income',
          merchant: '프렌즈 체크카드 캐시백',
          receivedAt: new Date(t1.getTime() + 60000),
          isCouple: true,
        }),
      ];

      const partnerDoc: FirestoreTxSummary = {
        id: 'fs_partner',
        amount: 1771,
        date: t1,
        type: 'income',
        createdBy: 'user_partner',
        isCouple: true,
      };

      const toRemove = findAutoCleanablePendingIds(
        pending,
        [partnerDoc],
        'user_me',
        item => Boolean(item.isCouple),
      );
      // Firestore 문서 1건당 대기 항목 최대 1건만 1:1 소진
      expect(toRemove).toEqual(['couple_1']);
    });

    it('keeps personal transaction when partner registered couple transaction (and vice versa)', () => {
      const t1 = new Date(2026, 11, 10, 10, 39, 0);
      const sharedHash = generateTransactionHash(
        1771,
        '프렌즈 체크카드 캐시백',
        null,
        '카카오뱅크',
        t1,
      );

      // B가 공동으로 먼저 등록한 상태에서, A는 개인으로 유지 중
      const pendingForA = [
        makePending('a_personal', {
          amount: 1771,
          incomeOrExpense: 'income',
          merchant: '프렌즈 체크카드 캐시백',
          receivedAt: t1,
          isCouple: false,
        }),
      ];
      const coupleDocByB: FirestoreTxSummary = {
        id: 'fs_b_couple',
        amount: 1771,
        date: t1,
        type: 'income',
        createdBy: 'user_B',
        isCouple: true,
        txHash: sharedHash,
      };
      expect(
        findAutoCleanablePendingIds(
          pendingForA,
          [coupleDocByB],
          'user_A',
          it => Boolean(it.isCouple),
        ),
      ).toEqual([]);

      // 반대로 A가 개인으로 먼저 등록한 상태에서, B가 공동으로 전환해 보관 중
      const pendingForB = [
        makePending('b_couple', {
          amount: 1771,
          incomeOrExpense: 'income',
          merchant: '프렌즈 체크카드 캐시백',
          receivedAt: t1,
          isCouple: true,
        }),
      ];
      const personalDocByA: FirestoreTxSummary = {
        id: 'fs_a_personal',
        amount: 1771,
        date: t1,
        type: 'income',
        createdBy: 'user_A',
        isCouple: false,
        txHash: sharedHash,
      };
      expect(
        findAutoCleanablePendingIds(
          pendingForB,
          [personalDocByA],
          'user_B',
          it => Boolean(it.isCouple),
        ),
      ).toEqual([]);
    });
  });

  describe('hasPartnerCoupleDuplicate', () => {
    it('blocks only when both current item and partner doc are couple', () => {
      expect(
        hasPartnerCoupleDuplicate(true, [{ createdBy: 'user_B', isCouple: true }], 'user_A'),
      ).toBe(true);

      // A=개인, B=공동 → 둘 다 저장 가능
      expect(
        hasPartnerCoupleDuplicate(false, [{ createdBy: 'user_B', isCouple: true }], 'user_A'),
      ).toBe(false);

      // A=공동, B=개인 → 둘 다 저장 가능
      expect(
        hasPartnerCoupleDuplicate(true, [{ createdBy: 'user_A', isCouple: false }], 'user_B'),
      ).toBe(false);

      // 본인의 같은 분 연속 공동 결제 → 차단 안 함
      expect(
        hasPartnerCoupleDuplicate(true, [{ createdBy: 'user_A', isCouple: true }], 'user_A'),
      ).toBe(false);
    });
  });

  describe('findCrossAppRelatedPendingIds', () => {
    it('removes only cross-app items with same type and within 10 minutes', () => {
      const t0 = new Date(2026, 11, 10, 11, 0, 0);
      const registered = makePending('reg', {
        amount: 15000,
        incomeOrExpense: 'expense',
        packageName: 'com.kbcard.cxh.appcard',
        receivedAt: t0,
      });

      const candidates = [
        registered,
        // 1분 차 다른 앱 (제거 대상)
        makePending('sms_dup', {
          amount: 15000,
          incomeOrExpense: 'expense',
          packageName: 'com.samsung.android.messaging',
          receivedAt: new Date(t0.getTime() + 60000),
        }),
        // 1분 차 같은 앱 (연속 결제 보호 - 유지)
        makePending('same_app', {
          amount: 15000,
          incomeOrExpense: 'expense',
          packageName: 'com.kbcard.cxh.appcard',
          receivedAt: new Date(t0.getTime() + 60000),
        }),
        // 1시간 차 다른 앱 (시간 초과 - 유지)
        makePending('old_sms', {
          amount: 15000,
          incomeOrExpense: 'expense',
          packageName: 'com.samsung.android.messaging',
          receivedAt: new Date(t0.getTime() + 60 * 60000),
        }),
        // 1분 차 다른 앱이지만 수입 (타입 불일치 - 유지)
        makePending('wrong_type', {
          amount: 15000,
          incomeOrExpense: 'income',
          packageName: 'com.samsung.android.messaging',
          receivedAt: new Date(t0.getTime() + 60000),
        }),
      ];

      const related = findCrossAppRelatedPendingIds(registered, 15000, 'expense', candidates);
      expect(related).toEqual(['sms_dup']);
    });
  });
});
