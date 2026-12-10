/**
 * coupleBank 유닛 테스트
 *
 * 실행: npx jest src/utils/__tests__/coupleBank.test.ts
 */

import {
  mergeCoupleKeywords,
  parseCoupleBankEntries,
  serializeCoupleBankGroups,
  matchesCoupleBank,
} from '../coupleBank';

describe('coupleBank', () => {
  describe('mergeCoupleKeywords', () => {
    it('splits comma/semicolon inputs, trims whitespace, and deduplicates', () => {
      expect(mergeCoupleKeywords(['1893'], '7326, 4321; 1893, ')).toEqual([
        '1893',
        '7326',
        '4321',
      ]);
    });

    it('preserves multi-word card/account keywords without splitting spaces', () => {
      expect(mergeCoupleKeywords([], '모임 체크카드, 1893')).toEqual([
        '모임 체크카드',
        '1893',
      ]);
    });
  });

  describe('parseCoupleBankEntries & serializeCoupleBankGroups', () => {
    it('groups multiple entries for the same bank while keeping insertion order', () => {
      const entries = [
        'com.kakaobank.channel:1893',
        'viva.republica.toss:1111',
        'com.kakaobank.channel:7326',
        'com.kakaobank.channel:4321',
      ];

      const groups = parseCoupleBankEntries(entries);
      expect(groups).toEqual([
        { packageName: 'com.kakaobank.channel', keywords: ['1893', '7326', '4321'] },
        { packageName: 'viva.republica.toss', keywords: ['1111'] },
      ]);

      // 하위 호환 포맷('pkg:keyword')으로 재직렬화
      expect(serializeCoupleBankGroups(groups)).toEqual([
        'com.kakaobank.channel:1893',
        'com.kakaobank.channel:7326',
        'com.kakaobank.channel:4321',
        'viva.republica.toss:1111',
      ]);
    });

    it('handles banks without keyword restrictions (whole app as couple)', () => {
      const groups = parseCoupleBankEntries(['com.kbstar.kbank']);
      expect(groups).toEqual([{ packageName: 'com.kbstar.kbank', keywords: [] }]);
      expect(serializeCoupleBankGroups(groups)).toEqual(['com.kbstar.kbank']);
    });

    it('drops trailing empty keywords when serializing', () => {
      expect(
        serializeCoupleBankGroups([
          { packageName: 'com.kakaobank.channel', keywords: [' ', '1893', ''] },
        ]),
      ).toEqual(['com.kakaobank.channel:1893']);
    });
  });

  describe('matchesCoupleBank', () => {
    const entries = [
      'com.kakaobank.channel:1893',
      'com.kakaobank.channel:7326',
      'viva.republica.toss:5555,6666',
      'com.kbstar.kbank',
    ];

    it('matches account notification and multiple card numbers under the same bank', () => {
      expect(
        matchesCoupleBank(
          entries,
          'com.kakaobank.channel',
          '입금 1,771원 프렌즈 체크카드 캐시백 → 입출금통장(1893)',
        ),
      ).toBe(true);

      expect(
        matchesCoupleBank(
          entries,
          'com.kakaobank.channel',
          '프렌즈 체크카드(7326) 15,000원 결제',
        ),
      ).toBe(true);

      expect(
        matchesCoupleBank(
          entries,
          'viva.republica.toss',
          '토스뱅크 모임카드(6666) 24,000원 결제',
        ),
      ).toBe(true);
    });

    it('rejects personal card under the same bank when its number is not registered', () => {
      expect(
        matchesCoupleBank(
          entries,
          'com.kakaobank.channel',
          '프렌즈 체크카드(9999) 12,000원 결제',
        ),
      ).toBe(false);
    });

    it('matches all notifications for a bank without keyword filter', () => {
      expect(
        matchesCoupleBank(entries, 'com.kbstar.kbank', '출금 30,000원 마트'),
      ).toBe(true);
    });

    it('returns false for unregistered bank packages', () => {
      expect(
        matchesCoupleBank(entries, 'com.shinhan.sbanking', '1893 10,000원'),
      ).toBe(false);
    });
  });
});
