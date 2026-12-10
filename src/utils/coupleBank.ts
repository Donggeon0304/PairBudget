export interface CoupleAccountGroup {
  packageName: string;
  keywords: string[];
}

/**
 * 쉼표/세미콜론으로 구분된 입력 문자열을 정리된 키워드 배열로 분리하고
 * 기존 목록과 중복 없이 병합합니다.
 */
export function mergeCoupleKeywords(
  existingKeywords: string[],
  rawInput: string,
): string[] {
  const incoming = rawInput
    .split(/[,;]+/)
    .map(k => k.trim())
    .filter(Boolean);

  if (incoming.length === 0) return existingKeywords;

  const seen = new Set(existingKeywords);
  const next = [...existingKeywords];
  for (const kw of incoming) {
    if (!seen.has(kw)) {
      seen.add(kw);
      next.push(kw);
    }
  }
  return next;
}

/**
 * Firestore에 저장된 coupleAccountBanks 문자열 배열을 금융사(packageName)별 그룹으로 파싱합니다.
 * 예: ['com.kakaobank.channel:1893', 'com.kakaobank.channel:7326']
 *  → [{ packageName: 'com.kakaobank.channel', keywords: ['1893', '7326'] }]
 */
export function parseCoupleBankEntries(entries: string[]): CoupleAccountGroup[] {
  const order: string[] = [];
  const map = new Map<string, string[]>();

  for (const rawEntry of entries) {
    if (!rawEntry) continue;
    const colonIdx = rawEntry.indexOf(':');
    const packageName = (
      colonIdx >= 0 ? rawEntry.slice(0, colonIdx) : rawEntry
    ).trim();
    if (!packageName) continue;

    if (!map.has(packageName)) {
      order.push(packageName);
      map.set(packageName, []);
    }

    const rawKeyword = colonIdx >= 0 ? rawEntry.slice(colonIdx + 1) : '';
    if (rawKeyword.trim()) {
      const merged = mergeCoupleKeywords(map.get(packageName)!, rawKeyword);
      map.set(packageName, merged);
    }
  }

  return order.map(packageName => ({
    packageName,
    keywords: map.get(packageName) || [],
  }));
}

/**
 * UI의 금융사별 다중 키워드 그룹을 Firestore 저장 포맷(string[])으로 직렬화합니다.
 * 각 키워드당 1개 엔트리('pkg:keyword')로 저장하여 구버전 앱과도 호환됩니다.
 */
export function serializeCoupleBankGroups(
  groups: CoupleAccountGroup[],
): string[] {
  const result: string[] = [];
  const seenEntries = new Set<string>();

  for (const group of groups) {
    const pkg = group.packageName.trim();
    if (!pkg) continue;

    const cleanKeywords = mergeCoupleKeywords([], group.keywords.join(','));
    if (cleanKeywords.length === 0) {
      if (!seenEntries.has(pkg)) {
        seenEntries.add(pkg);
        result.push(pkg);
      }
    } else {
      for (const kw of cleanKeywords) {
        const entry = `${pkg}:${kw}`;
        if (!seenEntries.has(entry)) {
          seenEntries.add(entry);
          result.push(entry);
        }
      }
    }
  }

  return result;
}

/**
 * 수신된 알림(패키지명 + 본문 전체 텍스트)이 공동 통장/카드 규칙에 매칭되는지 판별합니다.
 * - 단일 엔트리('pkg:1893'), 복수 엔트리(['pkg:1893', 'pkg:7326']),
 *   쉼표 결합 문자열('pkg:1893,7326'), 키워드 미지정('pkg') 모두 지원합니다.
 */
export function matchesCoupleBank(
  entries: string[],
  packageName: string | undefined,
  textToMatch: string,
): boolean {
  if (!packageName || !entries || entries.length === 0) return false;

  return entries.some(rawEntry => {
    if (!rawEntry) return false;
    const colonIdx = rawEntry.indexOf(':');
    const pkg = (
      colonIdx >= 0 ? rawEntry.slice(0, colonIdx) : rawEntry
    ).trim();
    if (pkg !== packageName) return false;

    const rawKeyword = colonIdx >= 0 ? rawEntry.slice(colonIdx + 1) : '';
    if (!rawKeyword.trim()) return true;

    const keywords = rawKeyword
      .split(/[,;]+/)
      .map(k => k.trim())
      .filter(Boolean);
    if (keywords.length === 0) return true;

    return keywords.some(kw => textToMatch.includes(kw));
  });
}
