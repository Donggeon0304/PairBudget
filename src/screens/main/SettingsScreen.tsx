/**
 * PairBudget 설정 화면
 * 프로필, 가계부 관리, 알림, 계정 설정
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  StatusBar,
  Linking,
  Modal,
  TextInput,
  Platform,
  PermissionsAndroid,
  Share,
  ActivityIndicator,
  Dimensions,
  KeyboardAvoidingView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/Ionicons';
import { Colors } from '../../theme/colors';
import { Spacing, BorderRadius } from '../../theme/spacing';
import { GlassCard } from '../../components/GlassCard';
import { useAlert } from '../../components/CustomAlert';
import CategoryIcon from '../../components/CategoryIcon';
import { useAuth } from '../../contexts/AuthContext';
import { useHousehold } from '../../contexts/HouseholdContext';
import { saveCoupleAccountBanks, checkNotificationPermission, requestNotificationPermission } from '../../services/NotificationService';
import { checkForUpdate, CURRENT_VERSION_NAME } from '../../services/UpdateService';
import { getFixedCostExcludeCategories, setFixedCostExcludeCategories, ExcludeCategorySetting } from '../../services/SecureStorage';
import {
  loadFixedCostPreferences,
  pinFixedCost,
  restoreFixedCost,
  dismissFixedCost,
  updateFixedCostCustomProps,
  FixedCostPreference,
} from '../../services/FixedCostPreferenceService';
import { analyzeFixedCostsDetailed, FixedCostItem } from '../../utils/FixedCostAnalyzer';
import {
  parseCoupleBankEntries,
  serializeCoupleBankGroups,
  mergeCoupleKeywords,
} from '../../utils/coupleBank';
import { formatCurrency } from '../../utils/formatCurrency';
import { useFiscalCycle } from '../../contexts/FiscalCycleContext';
import { DraggableList } from '../../components/DraggableList';
import ScrollToTopButton from '../../components/ScrollToTopButton';
import firestore from '@react-native-firebase/firestore';

// ─── Types ───────────────────────────────────────────────────────────────────

interface SettingsRowProps {
  icon: string; // Ionicons name
  title: string;
  subtitle?: string;
  value?: string;
  badge?: { text: string; color: string };
  showArrow?: boolean;
  danger?: boolean;
  onPress?: () => void;
  trailing?: React.ReactNode;
}

// ─── Settings Row Component ──────────────────────────────────────────────────

const SettingsRow: React.FC<SettingsRowProps> = ({
  icon,
  title,
  subtitle,
  value,
  badge,
  showArrow = true,
  danger = false,
  onPress,
  trailing,
}) => (
  <TouchableOpacity
    style={styles.settingsRow}
    onPress={onPress}
    activeOpacity={onPress ? 0.6 : 1}
    disabled={!onPress}
  >
    <View style={styles.rowLeft}>
      <Icon 
        name={icon} 
        size={22} 
        color={danger ? Colors.Danger : Colors.TextSecondary} 
        style={styles.rowIcon} 
      />
      <View style={styles.rowTextContainer}>
        <Text
          style={[styles.rowTitle, danger && { color: Colors.Danger }]}
        >
          {title}
        </Text>
        {subtitle && <Text style={styles.rowSubtitle}>{subtitle}</Text>}
      </View>
    </View>
    <View style={styles.rowRight}>
      {value && <Text style={styles.rowValue}>{value}</Text>}
      {badge && (
        <View
          style={[
            styles.badge,
            { backgroundColor: `${badge.color}20` },
          ]}
        >
          <Text style={[styles.badgeText, { color: badge.color }]}>
            {badge.text}
          </Text>
        </View>
      )}
      {trailing}
      {showArrow && onPress && (
        <Icon name="chevron-forward" size={16} color={Colors.TextMuted} style={styles.rowArrow} />
      )}
    </View>
  </TouchableOpacity>
);

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Strip the @pairbudget.com suffix from emails for display */
const formatEmail = (email: string): string => {
  return email.replace(/@pairbudget\.com$/i, '');
};

/** Preset avatar emojis */
const PRESET_AVATARS = [
  { id: 'boy', emoji: '👦', label: '남자아이' },
  { id: 'girl', emoji: '👧', label: '여자아이' },
  { id: 'man', emoji: '👨', label: '남자' },
  { id: 'woman', emoji: '👩', label: '여자' },
  { id: 'cat', emoji: '🐱', label: '고양이' },
  { id: 'dog', emoji: '🐶', label: '강아지' },
  { id: 'bear', emoji: '🐻', label: '곰' },
  { id: 'fox', emoji: '🦊', label: '여우' },
  { id: 'rabbit', emoji: '🐰', label: '토끼' },
  { id: 'panda', emoji: '🐼', label: '판다' },
  { id: 'frog', emoji: '🐸', label: '개구리' },
  { id: 'penguin', emoji: '🐧', label: '펭귄' },
];

/** 지원 은행 및 카드사 목록 */
const SUPPORTED_BANKS: { packageName: string; name: string; color: string; initial: string; type: 'bank' | 'card' }[] = [
  // 은행
  { packageName: 'com.kakaobank.channel', name: '카카오뱅크', color: '#FFEB00', initial: '카뱅', type: 'bank' },
  { packageName: 'viva.republica.toss', name: '토스뱅크', color: '#0064FF', initial: '토스', type: 'bank' },
  { packageName: 'com.kbstar.kbank', name: 'KB국민은행', color: '#FFB300', initial: 'KB', type: 'bank' },
  { packageName: 'com.shinhan.sbanking', name: '신한은행', color: '#0046FF', initial: '신한', type: 'bank' },
  { packageName: 'com.wooribank.pib.smart', name: '우리은행', color: '#0066B3', initial: '우리', type: 'bank' },
  { packageName: 'com.hanabank.ebk.channel.android.hananbank', name: '하나은행', color: '#009B8D', initial: '하나', type: 'bank' },
  { packageName: 'com.nonghyup.banking', name: 'NH농협은행', color: '#00A651', initial: 'NH', type: 'bank' },
  { packageName: 'com.ibk.neobanking', name: 'IBK기업은행', color: '#004B8D', initial: 'IBK', type: 'bank' },
  { packageName: 'com.scbank.ma30', name: 'SC제일은행', color: '#0072AA', initial: 'SC', type: 'bank' },
  { packageName: 'com.kdb.staron', name: 'KDB산업은행', color: '#003478', initial: 'KDB', type: 'bank' },
  { packageName: 'com.su.banking', name: '수협은행', color: '#005BAC', initial: '수협', type: 'bank' },
  { packageName: 'com.dgb.smart', name: 'DGB대구은행', color: '#007BC0', initial: 'DGB', type: 'bank' },
  { packageName: 'com.bnk.bfg', name: 'BNK부산은행', color: '#ED1C24', initial: 'BNK', type: 'bank' },
  { packageName: 'com.knb.psb', name: 'BNK경남은행', color: '#D2232A', initial: '경남', type: 'bank' },
  { packageName: 'com.jeonbukbank.jb', name: 'JB전북은행', color: '#00954E', initial: 'JB', type: 'bank' },
  { packageName: 'com.kjbank.goldwing', name: '광주은행', color: '#0072BC', initial: '광주', type: 'bank' },
  // 카드사
  { packageName: 'com.shinhancard.smartshinhan', name: '신한카드', color: '#0046FF', initial: '신카', type: 'card' },
  { packageName: 'com.kbcard.cxh.appcard', name: 'KB국민카드', color: '#5C5047', initial: '국카', type: 'card' },
  { packageName: 'com.samsungcard.mpocket', name: '삼성카드', color: '#0C4DA2', initial: '삼카', type: 'card' },
  { packageName: 'com.hyundaicard.appcard', name: '현대카드', color: '#000000', initial: '현카', type: 'card' },
  { packageName: 'com.lotte.lottemembers', name: '롯데카드', color: '#ED1C24', initial: '롯데', type: 'card' },
  { packageName: 'com.wooricard.smartapp', name: '우리카드', color: '#0066B3', initial: '우카', type: 'card' },
  { packageName: 'com.hanaskcard.paycla', name: '하나카드', color: '#009B8D', initial: '하카', type: 'card' },
  { packageName: 'nh.smart.card', name: 'NH농협카드', color: '#FFB300', initial: '농카', type: 'card' },
  { packageName: 'com.bccard.mobilecard', name: 'BC카드', color: '#ED1C24', initial: 'BC', type: 'card' },
];

/** 은행 뱃지 시인성 스타일 (카카오뱅크 등 밝은 노랑색 계열 텍스트 가독성 확보) */
const getBankBadgeStyle = (color: string) => {
  const c = color.toUpperCase();
  if (c === '#FFEB00' || c === '#FEE500' || c === '#FFB300') {
    return {
      bg: '#FEF9C3',       // 부드러운 옐로우 배경
      text: '#A16207',     // 노란/골드 계열이면서 또렷하게 읽히는 딥 앰버
      borderWidth: 1,
      borderColor: '#FDE047',
    };
  }
  return {
    bg: color + '20',
    text: color,
    borderWidth: 0,
    borderColor: 'transparent',
  };
};

/** Get avatar emoji or first character of displayName */
const getAvatarDisplay = (photoURL?: string, displayName?: string): string => {
  if (photoURL) {
    const preset = PRESET_AVATARS.find(a => a.id === photoURL);
    if (preset) return preset.emoji;
  }
  return displayName ? displayName.charAt(0) : '?';
};

// ─── Settings Screen ─────────────────────────────────────────────────────────

const SettingsScreen: React.FC = () => {
  const insets = useSafeAreaInsets();
  const { user, logout, updateUserProfile, linkWithGoogle, isGoogleLinked } = useAuth();
  const { household, categories, updateHouseholdName, addCategory, updateCategory, batchUpdateCategories, deleteCategory, resetCategories, resetTransactions, setCoupleAccountBanks, leaveHousehold, getMemberProfiles } = useHousehold();
  const { showAlert } = useAlert();
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [listenerEnabled, setListenerEnabled] = useState(false);

  const scrollRef = useRef<ScrollView>(null);
  const [scrollY, setScrollY] = useState(0);

  // ─── 모달 상태 ─────────────────────────────────────────────────────────
  const [profileModalVisible, setProfileModalVisible] = useState(false);
  const [profileNameInput, setProfileNameInput] = useState('');
  const [selectedAvatar, setSelectedAvatar] = useState(user?.photoURL || '');

  const [householdModalVisible, setHouseholdModalVisible] = useState(false);
  const [householdNameInput, setHouseholdNameInput] = useState('');

  const [categoryModalVisible, setCategoryModalVisible] = useState(false);
  const [categoryModalKey, setCategoryModalKey] = useState(0);
  const [addCategoryModalVisible, setAddCategoryModalVisible] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryType, setNewCategoryType] = useState<'expense' | 'income'>('expense');
  const [categoryViewType, setCategoryViewType] = useState<'expense' | 'income'>('expense');
  const [activeCategoryGroup, setActiveCategoryGroup] = useState<string>('');
  const [newCategoryGroup, setNewCategoryGroup] = useState<string>('');
  const [showGroupPicker, setShowGroupPicker] = useState(false);
  const [showCustomGroupInput, setShowCustomGroupInput] = useState(false);

  const [coupleBankModalVisible, setCoupleBankModalVisible] = useState(false);
  const [selectedBanks, setSelectedBanks] = useState<string[]>(household?.coupleAccountBanks || []);
  const [bankTab, setBankTab] = useState<'all' | 'bank' | 'card'>('all');
  const [coupleAccountItems, setCoupleAccountItems] = useState<
    { id: string; packageName: string; keywords: string[]; draftInput: string }[]
  >([]);

  const fiscalCycle = useFiscalCycle();
  const [fixedCostExcludeModalVisible, setFixedCostExcludeModalVisible] = useState(false);
  const [excludeCategories, setExcludeCategories] = useState<ExcludeCategorySetting[]>([]);
  const [expandedExcludeGroups, setExpandedExcludeGroups] = useState<Set<string>>(new Set());

  const [fixedCostPrefModalVisible, setFixedCostPrefModalVisible] = useState(false);
  const [fixedCostPrefs, setFixedCostPrefs] = useState<Record<string, FixedCostPreference>>({});
  const [activeFixedCosts, setActiveFixedCosts] = useState<FixedCostItem[]>([]);
  const [candidateFixedCosts, setCandidateFixedCosts] = useState<FixedCostItem[]>([]);
  const [fixedCostLoading, setFixedCostLoading] = useState(false);
  const [fixedCostTab, setFixedCostTab] = useState<'active' | 'candidates' | 'dismissed'>('active');
  const [editingItem, setEditingItem] = useState<FixedCostItem | null>(null);
  const [aliasInput, setAliasInput] = useState('');
  const [selectedEditCategory, setSelectedEditCategory] = useState<{ group: string; name: string; icon: string } | null>(null);
  const [categoryPickerVisible, setCategoryPickerVisible] = useState(false);

  const [memberProfiles, setMemberProfiles] = useState<{uid: string; displayName: string; photoURL?: string}[]>([]);

  // ─── 파생 값 ───────────────────────────────────────────────────────────
  const displayName = user?.displayName || '사용자';
  const email = user?.email ? formatEmail(user.email) : '';
  const avatarText = getAvatarDisplay(user?.photoURL, displayName);

  const householdName = household?.name || '';
  const inviteCode = household?.inviteCode || '';
  const memberCount = household?.members?.length ?? 0;
  const coupleBankCount = parseCoupleBankEntries(household?.coupleAccountBanks || []).length;

  // ─── 멤버 프로필 로드 ────────────────────────────────────────────────────────
  useEffect(() => {
    const loadMembers = async () => {
      try {
        const profiles = await getMemberProfiles();
        setMemberProfiles(profiles);
      } catch (e) {
        console.log('Failed to load member profiles:', e);
      }
    };
    if (household?.members?.length) loadMembers();
  }, [household?.members]);

  // ─── 알림 권한 체크 ────────────────────────────────────────────────────
  useEffect(() => {
    const checkPostNotification = async () => {
      if (Platform.OS === 'android') {
        if (Platform.Version >= 33) {
          try {
            const granted = await PermissionsAndroid.check(
              PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
            );
            setNotificationsEnabled(granted);
          } catch {
            setNotificationsEnabled(false);
          }
        } else {
          setNotificationsEnabled(true);
        }
      }
    };
    checkPostNotification();
  }, []);

  // ─── 알림 접근(Listener) 상태 체크 ────────────────────────────────────
  const checkListenerStatus = async () => {
    try {
      const status = await checkNotificationPermission();
      setListenerEnabled(status === 'authorized');
    } catch {
      setListenerEnabled(false);
    }
  };

  useEffect(() => {
    checkListenerStatus();
  }, []);

  // ─── 핸들러 ────────────────────────────────────────────────────────────

  const handleLogout = () => {
    showAlert({
      title: '로그아웃',
      message: '정말 로그아웃 하시겠습니까?',
      icon: 'confirm',
      buttons: [
        { text: '취소', style: 'cancel' },
        {
          text: '로그아웃',
          style: 'destructive',
          onPress: async () => {
            try {
              await logout();
            } catch (error) {
              console.error('로그아웃 실패:', error);
            }
          },
        },
      ],
    });
  };

  const handleCopyInviteCode = async () => {
    if (inviteCode) {
      try {
        const { Clipboard } = require('react-native');
        if (Clipboard?.setString) {
          Clipboard.setString(inviteCode);
        }
      } catch (e) {
        // Clipboard not available
      }
      showAlert({ title: '복사 완료', message: `초대 코드: ${inviteCode}\n클립보드에 복사되었습니다!`, icon: 'success' });
    }
  };

  const handleOpenNotificationSettings = () => {
    requestNotificationPermission();
    // 설정에서 돌아왔을 때 상태 재확인 (3초 후)
    setTimeout(() => checkListenerStatus(), 3000);
  };

  const handleRequestPostNotification = async () => {
    if (Platform.OS === 'android' && Platform.Version >= 33) {
      try {
        const result = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
        );
        if (result === PermissionsAndroid.RESULTS.GRANTED) {
          setNotificationsEnabled(true);
          showAlert({ title: '완료', message: '알림이 허용되었습니다!', icon: 'success' });
        } else if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
          // 사용자가 "다시 묻지 않기"를 선택한 경우 → 앱 설정으로 안내
          showAlert({
            title: '알림 권한 필요',
            message: '거래 감지 알림을 받으려면 앱 설정에서 알림을 허용해주세요.',
            icon: 'warning',
            buttons: [
              { text: '취소', style: 'cancel' },
              {
                text: '설정 열기',
                onPress: () => {
                  const { Linking } = require('react-native');
                  Linking.openSettings();
                },
              },
            ],
          });
        }
      } catch {
        showAlert({ title: '오류', message: '알림 권한 요청에 실패했습니다.', icon: 'error' });
      }
    }
  };

  // 프로필 편집
  const handleOpenProfileModal = () => {
    setProfileNameInput(displayName);
    setSelectedAvatar(user?.photoURL || '');
    setProfileModalVisible(true);
  };

  const handleSaveProfile = async () => {
    const trimmed = profileNameInput.trim();
    if (!trimmed) {
      showAlert({ title: '오류', message: '닉네임을 입력해주세요.', icon: 'error' });
      return;
    }
    try {
      await updateUserProfile({ displayName: trimmed, photoURL: selectedAvatar });
    } catch (error: any) {
      console.error('프로필 업데이트 실패:', error?.message || error);
      showAlert({ title: '오류', message: '프로필 변경에 실패했습니다.', icon: 'error' });
      return;
    }

    // 과거 거래의 createdByName도 일괄 업데이트
    if (user?.householdId && user?.uid) {
      try {
        const txSnap = await firestore()
          .collection('households')
          .doc(user.householdId)
          .collection('transactions')
          .where('createdBy', '==', user.uid)
          .get();

        if (!txSnap.empty) {
          // Firestore batch 제한: 500건씩 나누어 처리
          const BATCH_LIMIT = 500;
          const docs = txSnap.docs;
          for (let i = 0; i < docs.length; i += BATCH_LIMIT) {
            const chunk = docs.slice(i, i + BATCH_LIMIT);
            const batch = firestore().batch();
            chunk.forEach(doc => {
              batch.update(doc.ref, { createdByName: trimmed });
            });
            await batch.commit();
          }
          console.log(`과거 거래 ${docs.length}건 이름 업데이트 완료`);
        }
      } catch (error: any) {
        console.error('과거 거래 이름 업데이트 실패:', error?.code, error?.message || error);
        showAlert({
          title: '일부 오류',
          message: `프로필은 변경되었지만, 과거 거래 내역의 이름 업데이트에 실패했습니다.\n(${error?.code || '알 수 없는 오류'})`,
          icon: 'warning',
        });
        setProfileModalVisible(false);
        return;
      }
    }

    setProfileModalVisible(false);
    showAlert({ title: '완료', message: '프로필이 변경되었습니다.', icon: 'success' });
  };

  // 가계부 이름 변경
  const handleOpenHouseholdModal = () => {
    setHouseholdNameInput(householdName);
    setHouseholdModalVisible(true);
  };

  const handleSaveHouseholdName = async () => {
    const trimmed = householdNameInput.trim();
    if (!trimmed) {
      showAlert({ title: '오류', message: '가계부 이름을 입력해주세요.', icon: 'error' });
      return;
    }
    try {
      await updateHouseholdName(trimmed);
      setHouseholdModalVisible(false);
      showAlert({ title: '완료', message: '가계부 이름이 변경되었습니다.', icon: 'success' });
    } catch (error) {
      console.error('가계부 이름 변경 실패:', error);
      showAlert({ title: '오류', message: '가계부 이름 변경에 실패했습니다.', icon: 'error' });
    }
  };

  // 카테고리 관리
  const handleOpenCategoryModal = () => {
    setCategoryModalKey(k => k + 1);
    setCategoryModalVisible(true);
  };

  const handleDeleteCategory = (categoryId: string, categoryName: string) => {
    showAlert({
      title: '카테고리 삭제',
      message: `"${categoryName}" 카테고리를 삭제하시겠습니까?`,
      icon: 'delete',
      buttons: [
        { text: '취소', style: 'cancel' },
        {
          text: '삭제',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteCategory(categoryId);
            } catch (error) {
              console.error('카테고리 삭제 실패:', error);
              showAlert({ title: '오류', message: '카테고리 삭제에 실패했습니다.', icon: 'error' });
            }
          },
        },
      ],
    });
  };

  const handleResetCategories = () => {
    showAlert({
      title: '카테고리 초기화',
      message: '모든 카테고리를 삭제하고 기본 카테고리(대메뉴/소메뉴 구조)로 재설정합니다.\n\n기존 거래 내역의 카테고리는 유지됩니다.',
      icon: 'warning',
      buttons: [
        { text: '취소', style: 'cancel' },
        {
          text: '초기화',
          style: 'destructive',
          onPress: async () => {
            try {
              await resetCategories();
              // 진단: Firestore에서 직접 읽어서 확인
              const diagSnap = await firestore()
                .collection('households')
                .doc(user?.householdId || '')
                .collection('categories')
                .where('type', '==', 'income')
                .get();
              const diagGroups = [...new Set(diagSnap.docs.map(d => d.data().group || d.data().name))];
              showAlert({
                title: '완료',
                message: `카테고리 초기화 완료\n\n[진단] Firestore 수입: ${diagSnap.docs.length}개\n수입 대메뉴: ${diagGroups.join(', ')}`,
                icon: 'success',
              });
            } catch (error) {
              showAlert({ title: '오류', message: '카테고리 초기화에 실패했습니다.', icon: 'error' });
            }
          },
        },
      ],
    });
  };

  const handleOpenAddCategoryModal = () => {
    setNewCategoryName('');
    setNewCategoryType('expense');
    setNewCategoryGroup(activeCategoryGroup || '');
    setShowGroupPicker(false);
    setShowCustomGroupInput(false);
    setAddCategoryModalVisible(true);
  };

  const handleAddCategory = async () => {
    const trimmed = newCategoryName.trim();
    if (!trimmed) {
      showAlert({ title: '오류', message: '카테고리 이름을 입력해주세요.', icon: 'error' });
      return;
    }
    try {
      await addCategory({
        name: trimmed,
        group: newCategoryGroup.trim() || '기타',
        icon: newCategoryType === 'expense' ? 'cash-outline' : 'wallet-outline',
        color: newCategoryType === 'expense' ? '#636E72' : '#74B9FF',
        type: newCategoryType,
        order: categories.filter(c => c.type === newCategoryType).length,
        isDefault: false,
      });
      setAddCategoryModalVisible(false);
      showAlert({ title: '완료', message: '카테고리가 추가되었습니다.', icon: 'success' });
    } catch (error) {
      console.error('카테고리 추가 실패:', error);
      showAlert({ title: '오류', message: '카테고리 추가에 실패했습니다.', icon: 'error' });
    }
  };

  // 카테고리 순서 변경 (소메뉴 - 같은 그룹 내 아이템)
  const handleReorderCategory = async (categoryId: string, direction: 'up' | 'down') => {
    const filtered = categories.filter(c => c.type === categoryViewType);
    const groupMap = new Map<string, typeof filtered>();
    filtered.forEach(cat => {
      const group = (cat as any).group || cat.name;
      if (!groupMap.has(group)) groupMap.set(group, []);
      groupMap.get(group)!.push(cat);
    });
    const effectiveGroup = activeCategoryGroup || (Array.from(groupMap.keys())[0] || '');
    const groupCats = (groupMap.get(effectiveGroup) || []).sort((a, b) => a.order - b.order);
    const currentIndex = groupCats.findIndex(c => c.id === categoryId);
    if (currentIndex < 0) return;

    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= groupCats.length) return;

    const currentCat = groupCats[currentIndex];
    const targetCat = groupCats[targetIndex];

    try {
      await updateCategory(currentCat.id, { order: targetCat.order });
      await updateCategory(targetCat.id, { order: currentCat.order });
    } catch (error) {
      console.error('카테고리 순서 변경 실패:', error);
      showAlert({ title: '오류', message: '순서 변경에 실패했습니다.', icon: 'error' });
    }
  };

  // 대메뉴(그룹) 순서 변경 - 그룹 내 모든 카테고리의 order를 일괄 변경
  const handleReorderGroup = async (groupName: string, direction: 'up' | 'down') => {
    const filtered = categories.filter(c => c.type === categoryViewType);
    const groupMap = new Map<string, typeof filtered>();
    filtered.forEach(cat => {
      const group = (cat as any).group || cat.name;
      if (!groupMap.has(group)) groupMap.set(group, []);
      groupMap.get(group)!.push(cat);
    });
    const groups = Array.from(groupMap.keys());
    const currentIndex = groups.indexOf(groupName);
    if (currentIndex < 0) return;

    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= groups.length) return;

    const currentGroupCats = groupMap.get(groups[currentIndex]) || [];
    const targetGroupCats = groupMap.get(groups[targetIndex]) || [];

    // 현재 그룹의 order 범위와 타겟 그룹의 order 범위를 스왑
    const currentOrders = currentGroupCats.map(c => c.order).sort((a, b) => a - b);
    const targetOrders = targetGroupCats.map(c => c.order).sort((a, b) => a - b);

    // 타겟 그룹의 시작 order부터 현재 그룹 아이템들을 재배치
    const baseOrderForCurrent = targetOrders[0];
    const baseOrderForTarget = direction === 'up'
      ? baseOrderForCurrent + currentGroupCats.length
      : currentOrders[0];
    const baseOrderForCurrentAdjusted = direction === 'up'
      ? targetOrders[0]
      : currentOrders[0] + targetGroupCats.length;

    try {
      const sortedCurrentCats = [...currentGroupCats].sort((a, b) => a.order - b.order);
      const sortedTargetCats = [...targetGroupCats].sort((a, b) => a.order - b.order);

      // 현재 그룹 아이템들에 새 order 부여
      for (let i = 0; i < sortedCurrentCats.length; i++) {
        await updateCategory(sortedCurrentCats[i].id, { order: baseOrderForCurrentAdjusted + i });
      }
      // 타겟 그룹 아이템들에 새 order 부여
      for (let i = 0; i < sortedTargetCats.length; i++) {
        await updateCategory(sortedTargetCats[i].id, { order: baseOrderForTarget + i });
      }
    } catch (error) {
      console.error('그룹 순서 변경 실패:', error);
      showAlert({ title: '오류', message: '그룹 순서 변경에 실패했습니다.', icon: 'error' });
    }
  };

  // 공동 통장/카드 관리
  const handleOpenCoupleBankModal = () => {
    const groups = parseCoupleBankEntries(household?.coupleAccountBanks || []);
    const items = groups.map((group, idx) => ({
      id: `${group.packageName}_${idx}_${Date.now()}`,
      packageName: group.packageName,
      keywords: group.keywords,
      draftInput: '',
    }));
    setCoupleAccountItems(items);
    setBankTab('all');
    setCoupleBankModalVisible(true);
  };

  const handleToggleBank = (packageName: string) => {
    setCoupleAccountItems(prev => {
      const exists = prev.some(item => item.packageName === packageName);
      if (exists) {
        return prev.filter(item => item.packageName !== packageName);
      } else {
        return [
          ...prev,
          {
            id: `${packageName}_${Date.now()}`,
            packageName,
            keywords: [],
            draftInput: '',
          },
        ];
      }
    });
  };

  const handleDraftKeywordChange = (id: string, text: string) => {
    setCoupleAccountItems(prev =>
      prev.map(item => {
        if (item.id !== id) return item;
        if (/[,;]/.test(text)) {
          const parts = text.split(/[,;]/);
          const trailing = parts.pop() || '';
          const merged = mergeCoupleKeywords(item.keywords, parts.join(','));
          return { ...item, keywords: merged, draftInput: trailing };
        }
        return { ...item, draftInput: text };
      }),
    );
  };

  const handleAddBankKeyword = (id: string) => {
    setCoupleAccountItems(prev =>
      prev.map(item => {
        if (item.id !== id) return item;
        const nextKeywords = mergeCoupleKeywords(item.keywords, item.draftInput);
        return { ...item, keywords: nextKeywords, draftInput: '' };
      }),
    );
  };

  const handleRemoveBankKeyword = (id: string, keyword: string) => {
    setCoupleAccountItems(prev =>
      prev.map(item =>
        item.id === id
          ? { ...item, keywords: item.keywords.filter(k => k !== keyword) }
          : item,
      ),
    );
  };

  const handleRemoveBankItem = (id: string) => {
    setCoupleAccountItems(prev => prev.filter(item => item.id !== id));
  };

  const handleSaveCoupleBanks = async () => {
    try {
      const groups = coupleAccountItems.map(item => ({
        packageName: item.packageName,
        keywords: mergeCoupleKeywords(item.keywords, item.draftInput),
      }));
      const serialized = serializeCoupleBankGroups(groups);
      setSelectedBanks(serialized);
      await setCoupleAccountBanks(serialized);
      await saveCoupleAccountBanks(serialized); // AsyncStorage 캐싱 (headless task용)
      setCoupleBankModalVisible(false);
      showAlert({ title: '완료', message: '공동 통장/카드가 저장되었습니다.', icon: 'success' });
    } catch (error) {
      console.error('공동 통장/카드 저장 실패:', error);
      showAlert({ title: '오류', message: '공동 통장/카드 저장에 실패했습니다.', icon: 'error' });
    }
  };

  // 고정비 제외 카테고리 모달 열기
  const handleOpenFixedCostExcludeModal = async () => {
    const saved = await getFixedCostExcludeCategories();
    setExcludeCategories(saved);
    setFixedCostExcludeModalVisible(true);
  };

  // 고정비 제외: 그룹 전체 토글
  const toggleExcludeGroup = (group: string) => {
    setExcludeCategories(prev => {
      const hasFullGroup = prev.some(e => e.group === group && !e.name);
      if (hasFullGroup) {
        // 그룹 전체 제거 (소카테고리 단위 설정도 모두 제거)
        return prev.filter(e => e.group !== group);
      } else {
        // 기존 소카테고리 설정 제거 후 그룹 전체 추가
        return [...prev.filter(e => e.group !== group), { group }];
      }
    });
  };

  // 고정비 제외: 소카테고리 토글
  const toggleExcludeSubcategory = (group: string, name: string) => {
    setExcludeCategories(prev => {
      const hasFullGroup = prev.some(e => e.group === group && !e.name);
      if (hasFullGroup) {
        // 그룹 전체가 체크된 상태 → 이 소카테고리만 해제 = 나머지 소카테고리를 개별 추가
        const groupCats = categories.filter(c => c.type === 'expense' && (c as any).group === group);
        const others = groupCats.filter(c => c.name !== name).map(c => ({ group, name: c.name }));
        return [...prev.filter(e => e.group !== group), ...others];
      }
      const hasThis = prev.some(e => e.group === group && e.name === name);
      if (hasThis) {
        return prev.filter(e => !(e.group === group && e.name === name));
      } else {
        // 추가 후 그룹 전체가 되었는지 체크
        const newList = [...prev, { group, name }];
        const groupCats = categories.filter(c => c.type === 'expense' && (c as any).group === group);
        const excludedInGroup = newList.filter(e => e.group === group && e.name);
        if (excludedInGroup.length >= groupCats.length) {
          // 모든 소카테고리가 체크됨 → 그룹 전체로 변경
          return [...newList.filter(e => e.group !== group), { group }];
        }
        return newList;
      }
    });
  };

  // 소카테고리가 제외 상태인지 체크
  const isSubcategoryExcluded = (group: string, name: string): boolean => {
    return excludeCategories.some(e =>
      (e.group === group && !e.name) || (e.group === group && e.name === name),
    );
  };

  // 그룹 전체가 제외 상태인지 체크
  const isGroupFullyExcluded = (group: string): boolean => {
    return excludeCategories.some(e => e.group === group && !e.name);
  };

  // 그룹에 부분 제외가 있는지 (일부 소카테고리만)
  const isGroupPartiallyExcluded = (group: string): boolean => {
    if (isGroupFullyExcluded(group)) return false;
    return excludeCategories.some(e => e.group === group && e.name);
  };

  const handleSaveFixedCostExclude = async () => {
    await setFixedCostExcludeCategories(excludeCategories);
    setFixedCostExcludeModalVisible(false);
    showAlert({ title: '완료', message: '고정비 제외 카테고리가 저장되었습니다.', icon: 'success' });
  };

  // ── 고정비 관리 매니저 ──
  const refreshFixedCostManager = async () => {
    if (!user?.householdId || !user?.uid) return;
    const [prefs, currentExcludes] = await Promise.all([
      loadFixedCostPreferences(user.householdId),
      getFixedCostExcludeCategories(),
    ]);
    setFixedCostPrefs(prefs);
    const { fixedCosts, manualCandidates } = await analyzeFixedCostsDetailed(
      user.householdId,
      new Date(),
      user.uid,
      'personal',
      fiscalCycle,
      currentExcludes,
    );
    setActiveFixedCosts(fixedCosts);
    setCandidateFixedCosts(manualCandidates);
  };

  const handleOpenFixedCostPrefModal = async () => {
    if (!user?.householdId || !user?.uid) return;
    setFixedCostPrefModalVisible(true);
    setFixedCostLoading(true);
    setFixedCostTab('active');
    try {
      await refreshFixedCostManager();
    } catch (e) {
      console.warn('[FixedCostSettings] load failed:', e);
    } finally {
      setFixedCostLoading(false);
    }
  };

  const handlePinCandidateItem = async (item: FixedCostItem) => {
    if (!user?.householdId) return;
    try {
      await pinFixedCost(user.householdId, {
        key: item.preferenceKey,
        displayName: item.originalDescription || item.description,
        categoryGroup: item.categoryGroup,
        categoryName: item.categoryName,
        categoryIcon: item.categoryIcon,
      });
      await refreshFixedCostManager();
      showAlert({ title: '등록 완료', message: `"${item.description}" 항목이 고정비에 등록되었습니다.`, icon: 'success' });
    } catch {
      showAlert({ title: '오류', message: '고정비 등록 중 문제가 발생했습니다.' });
    }
  };

  const handleUnpinFixedCostItem = (item: FixedCostItem) => {
    showAlert({
      title: '고정비 등록 해제',
      message: `"${item.description}" 수동 등록을 해제하시겠습니까?\n다시 '등록 추천' 목록으로 이동합니다.`,
      icon: 'warning',
      buttons: [
        { text: '취소', style: 'cancel' },
        {
          text: '해제',
          style: 'destructive',
          onPress: async () => {
            try {
              await restoreFixedCost(user!.householdId!, item.preferenceKey);
              await refreshFixedCostManager();
            } catch {
              showAlert({ title: '오류', message: '처리 중 문제가 발생했습니다.' });
            }
          },
        },
      ],
    });
  };

  const handleDismissFixedCostItem = (item: FixedCostItem) => {
    showAlert({
      title: '고정비 제외',
      message: `"${item.description}" 항목을 고정비에서 제외하시겠습니까?\n'숨긴 항목' 탭에서 언제든 다시 복원할 수 있습니다.`,
      icon: 'warning',
      buttons: [
        { text: '취소', style: 'cancel' },
        {
          text: '제외',
          style: 'destructive',
          onPress: async () => {
            try {
              await dismissFixedCost(user!.householdId!, {
                key: item.preferenceKey,
                displayName: item.originalDescription || item.description,
                categoryGroup: item.categoryGroup,
                categoryName: item.categoryName,
                categoryIcon: item.categoryIcon,
              });
              const prefs = await loadFixedCostPreferences(user!.householdId!);
              setFixedCostPrefs(prefs);
              setActiveFixedCosts(prev => prev.filter(f => f.preferenceKey !== item.preferenceKey));
            } catch {
              showAlert({ title: '오류', message: '제외 처리 중 문제가 발생했습니다.' });
            }
          },
        },
      ],
    });
  };

  const handleOpenEditFixedCost = (item: FixedCostItem) => {
    setEditingItem(item);
    setAliasInput(item.customName || '');
    setSelectedEditCategory({
      group: item.categoryGroup,
      name: item.categoryName,
      icon: item.categoryIcon,
    });
  };

  const handleSaveFixedCostEdit = async () => {
    if (!editingItem || !user?.householdId) return;
    try {
      await updateFixedCostCustomProps(user.householdId, editingItem.preferenceKey, {
        displayName: editingItem.originalDescription || editingItem.description,
        customName: aliasInput.trim() || undefined,
        categoryGroup: editingItem.categoryGroup,
        categoryName: editingItem.categoryName,
        categoryIcon: editingItem.categoryIcon,
        customCategoryGroup: selectedEditCategory?.group,
        customCategoryName: selectedEditCategory?.name,
        customCategoryIcon: selectedEditCategory?.icon,
      });

      const finalName = aliasInput.trim() ? aliasInput.trim() : (editingItem.originalDescription || editingItem.description);
      setActiveFixedCosts(prev => prev.map(f => {
        if (f.preferenceKey === editingItem.preferenceKey) {
          return {
            ...f,
            description: finalName,
            customName: aliasInput.trim() || undefined,
            categoryGroup: selectedEditCategory?.group || f.categoryGroup,
            categoryName: selectedEditCategory?.name || f.categoryName,
            categoryIcon: selectedEditCategory?.icon || f.categoryIcon,
          };
        }
        return f;
      }));

      const prefs = await loadFixedCostPreferences(user.householdId);
      setFixedCostPrefs(prefs);
      setEditingItem(null);
      showAlert({ title: '저장 완료', message: '고정비 정보가 수정되었습니다.', icon: 'success' });
    } catch {
      showAlert({ title: '오류', message: '저장 중 문제가 발생했습니다.' });
    }
  };

  const handleRestoreFixedCostPref = async (key: string) => {
    if (!user?.householdId || !user?.uid) return;
    showAlert({
      title: '복원',
      message: '이 항목을 다시 고정비로 복원하시겠습니까?',
      icon: 'warning',
      buttons: [
        { text: '취소', style: 'cancel' },
        {
          text: '복원',
          onPress: async () => {
            try {
              await restoreFixedCost(user.householdId!, key);
              await refreshFixedCostManager();
              showAlert({ title: '복원 완료', message: '항목이 고정비로 다시 복원되었습니다.', icon: 'success' });
            } catch {
              showAlert({ title: '오류', message: '처리 중 문제가 발생했습니다.' });
            }
          },
        },
      ],
    });
  };

  // ─── 모달 렌더 ─────────────────────────────────────────────────────────

  const renderProfileModal = () => (
    <Modal
      visible={profileModalVisible}
      transparent
      animationType="fade"
      onRequestClose={() => setProfileModalVisible(false)}
    >
      <View style={styles.modalOverlay}>
        <View style={[styles.modalContainer, { maxHeight: '85%' }]}>
          <Text style={styles.modalTitle}>프로필 편집</Text>

          {/* 아바타 선택 */}
          <Text style={styles.avatarSectionTitle}>아바타 선택</Text>
          <View style={styles.avatarGrid}>
            {PRESET_AVATARS.map(avatar => (
              <TouchableOpacity
                key={avatar.id}
                style={[
                  styles.avatarOption,
                  selectedAvatar === avatar.id && styles.avatarOptionSelected,
                ]}
                onPress={() => setSelectedAvatar(avatar.id)}
              >
                <Text style={styles.avatarEmoji}>{avatar.emoji}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* 닉네임 입력 */}
          <Text style={styles.avatarSectionTitle}>닉네임</Text>
          <TextInput
            style={styles.modalInput}
            value={profileNameInput}
            onChangeText={setProfileNameInput}
            placeholder="닉네임을 입력하세요"
            placeholderTextColor={Colors.TextMuted}
            maxLength={20}
          />
          <View style={styles.modalButtonRow}>
            <TouchableOpacity
              style={styles.modalCancelBtn}
              onPress={() => setProfileModalVisible(false)}
            >
              <Text style={styles.modalCancelText}>취소</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.modalConfirmBtn}
              onPress={handleSaveProfile}
            >
              <Text style={styles.modalConfirmText}>저장</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  const renderHouseholdModal = () => (
    <Modal
      visible={householdModalVisible}
      transparent
      animationType="fade"
      onRequestClose={() => setHouseholdModalVisible(false)}
    >
      <View style={styles.modalOverlay}>
        <View style={styles.modalContainer}>
          <Text style={styles.modalTitle}>가계부 이름 변경</Text>
          <TextInput
            style={styles.modalInput}
            value={householdNameInput}
            onChangeText={setHouseholdNameInput}
            placeholder="새 가계부 이름을 입력하세요"
            placeholderTextColor={Colors.TextMuted}
            autoFocus
            maxLength={30}
          />
          <View style={styles.modalButtonRow}>
            <TouchableOpacity
              style={styles.modalCancelBtn}
              onPress={() => setHouseholdModalVisible(false)}
            >
              <Text style={styles.modalCancelText}>취소</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.modalConfirmBtn}
              onPress={handleSaveHouseholdName}
            >
              <Text style={styles.modalConfirmText}>확인</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  const renderCategoryModal = () => {
    const filtered = categories.filter(c => c.type === categoryViewType);
    const groupMap = new Map<string, typeof filtered>();
    filtered.forEach(cat => {
      const group = (cat as any).group || cat.name;
      if (!groupMap.has(group)) groupMap.set(group, []);
      groupMap.get(group)!.push(cat);
    });
    const groups = Array.from(groupMap.keys());
    const effectiveGroup = activeCategoryGroup || (groups.length > 0 ? groups[0] : '');
    const activeCats = groupMap.get(effectiveGroup) || [];

    return (
      <Modal
        visible={categoryModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setCategoryModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContainer, styles.categoryModalContainer]}>
            <View style={styles.categoryModalHeader}>
              <Text style={styles.modalTitle}>카테고리 관리</Text>
              <TouchableOpacity
                onPress={() => setCategoryModalVisible(false)}
                hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
                style={{ padding: 8, marginRight: -8, marginTop: -8 }}
              >
                <Icon name="close" size={24} color={Colors.TextSecondary} />
              </TouchableOpacity>
            </View>

            {/* 지출/수입 토글 */}
            <View style={{ flexDirection: 'row', marginHorizontal: 16, marginBottom: 8, backgroundColor: Colors.Surface, borderRadius: 8, padding: 3 }}>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 8, borderRadius: 6, alignItems: 'center', backgroundColor: categoryViewType === 'expense' ? Colors.Primary : 'transparent' }}
                onPress={() => { setCategoryViewType('expense'); setActiveCategoryGroup(''); }}
              >
                <Text style={{ fontWeight: '700', color: categoryViewType === 'expense' ? '#FFF' : Colors.TextMuted }}>지출</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 8, borderRadius: 6, alignItems: 'center', backgroundColor: categoryViewType === 'income' ? Colors.Primary : 'transparent' }}
                onPress={() => { setCategoryViewType('income'); setActiveCategoryGroup(''); }}
              >
                <Text style={{ fontWeight: '700', color: categoryViewType === 'income' ? '#FFF' : Colors.TextMuted }}>수입</Text>
              </TouchableOpacity>
            </View>

            {/* 좌/우 분할 */}
            <View style={{ flex: 1, flexDirection: 'row' }}>
              {/* 좌: 대메뉴 (드래그 앤 드롭) */}
              <View style={{ flexBasis: 105, flexGrow: 0, flexShrink: 0, backgroundColor: Colors.Surface, borderRightWidth: 1, borderRightColor: Colors.Divider }}>
                <DraggableList
                  key={`groups-${categoryModalKey}`}
                  data={groups}
                  keyExtractor={(g) => g}
                  onItemPress={(group) => setActiveCategoryGroup(group)}
                  itemHeight={52}
                  onReorder={async (reordered) => {
                    try {
                      const filtered = categories.filter(c => c.type === categoryViewType);
                      const groupMap = new Map<string, typeof filtered>();
                      filtered.forEach(cat => {
                        const g = (cat as any).group || cat.name;
                        if (!groupMap.has(g)) groupMap.set(g, []);
                        groupMap.get(g)!.push(cat);
                      });
                      const updates: { id: string; data: { order: number } }[] = [];
                      let orderCounter = 0;
                      for (const grp of reordered) {
                        const cats = (groupMap.get(grp) || []).sort((a, b) => a.order - b.order);
                        for (const cat of cats) {
                          if (cat.order !== orderCounter) {
                            updates.push({ id: cat.id, data: { order: orderCounter } });
                          }
                          orderCounter++;
                        }
                      }
                      if (updates.length > 0) await batchUpdateCategories(updates);
                    } catch (error) {
                      console.error('그룹 순서 변경 실패:', error);
                    }
                  }}
                  renderItem={(group) => {
                    const isActive = effectiveGroup === group;
                    return (
                      <View
                        style={{
                          height: 52,
                          justifyContent: 'center',
                          alignItems: 'center',
                          paddingHorizontal: 6,
                          backgroundColor: isActive ? Colors.Background : Colors.Surface,
                          borderLeftWidth: 3,
                          borderLeftColor: isActive ? Colors.Primary : 'transparent',
                          borderBottomWidth: 1,
                          borderBottomColor: Colors.Divider,
                        }}
                      >
                        <Text style={{ fontSize: 13, fontWeight: isActive ? '700' : '500', color: isActive ? Colors.Text : Colors.TextMuted, textAlign: 'center' }} numberOfLines={2}>{group}</Text>
                      </View>
                    );
                  }}
                />
              </View>

              {/* 우: 소메뉴 (드래그 앤 드롭) */}
              <View style={{ flex: 1, backgroundColor: Colors.Background }}>
                <DraggableList
                  key={`cats-${categoryModalKey}-${effectiveGroup}`}
                  data={activeCats.sort((a, b) => a.order - b.order)}
                  keyExtractor={(cat) => cat.id}
                  itemHeight={52}
                  onReorder={async (reordered) => {
                    try {
                      // 대메뉴 그룹 순서를 그대로 보존하면서 현재 그룹 내부 소메뉴만 재정렬
                      const updates: { id: string; data: { order: number } }[] = [];
                      let orderCounter = 0;
                      for (const grp of groups) {
                        const cats = grp === effectiveGroup
                          ? reordered
                          : (groupMap.get(grp) || []).sort((a, b) => a.order - b.order);
                        for (const cat of cats) {
                          if (cat.order !== orderCounter) {
                            updates.push({ id: cat.id, data: { order: orderCounter } });
                          }
                          orderCounter++;
                        }
                      }
                      if (updates.length > 0) await batchUpdateCategories(updates);
                    } catch (error) {
                      console.error('카테고리 순서 변경 실패:', error);
                    }
                  }}
                  renderItem={(cat) => (
                    <View style={{ height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: Colors.Divider, backgroundColor: Colors.Background }}>
                      <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: cat.color + '18', justifyContent: 'center', alignItems: 'center', marginRight: 10 }}>
                        <Icon name={cat.icon || 'cash-outline'} size={16} color={cat.color} />
                      </View>
                      <Text style={{ flex: 1, fontSize: 14, fontWeight: '500', color: Colors.Text }}>{cat.name}</Text>
                      <TouchableOpacity
                        onPress={() => handleDeleteCategory(cat.id, cat.name)}
                        hitSlop={{ top: 12, bottom: 12, left: 16, right: 12 }}
                        style={{ padding: 12, marginRight: -8 }}
                      >
                        <Icon name="trash-outline" size={16} color={Colors.Danger} />
                      </TouchableOpacity>
                    </View>
                  )}
                />
                {activeCats.length === 0 && (
                  <Text style={{ textAlign: 'center', color: Colors.TextMuted, marginTop: 20 }}>카테고리가 없습니다</Text>
                )}
              </View>
            </View>

            {/* 하단 버튼 */}
            <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4 }}>
              <TouchableOpacity
                style={styles.addCategoryBtn}
                onPress={handleOpenAddCategoryModal}
              >
                <Icon name="add-circle-outline" size={20} color="#FFFFFF" />
                <Text style={styles.addCategoryBtnText}>카테고리 추가</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.addCategoryBtn, { backgroundColor: Colors.Danger, marginTop: 8 }]}
                onPress={handleResetCategories}
              >
                <Icon name="refresh-outline" size={20} color="#FFFFFF" />
                <Text style={styles.addCategoryBtnText}>기본 카테고리로 초기화</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    );
  };

  const renderAddCategoryModal = () => (
    <Modal
      visible={addCategoryModalVisible}
      transparent
      animationType="fade"
      onRequestClose={() => setAddCategoryModalVisible(false)}
    >
      <View style={styles.modalOverlay}>
        <View style={styles.modalContainer}>
          <Text style={styles.modalTitle}>카테고리 추가</Text>

          {/* 타입 선택 */}
          <View style={styles.typeSelector}>
            <TouchableOpacity
              style={[styles.typeSelectorBtn, newCategoryType === 'expense' && styles.typeSelectorBtnActive]}
              onPress={() => { setNewCategoryType('expense'); setNewCategoryGroup(''); }}
            >
              <Text style={[styles.typeSelectorText, newCategoryType === 'expense' && styles.typeSelectorTextActive]}>지출</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.typeSelectorBtn, newCategoryType === 'income' && styles.typeSelectorBtnActive]}
              onPress={() => { setNewCategoryType('income'); setNewCategoryGroup(''); }}
            >
              <Text style={[styles.typeSelectorText, newCategoryType === 'income' && styles.typeSelectorTextActive]}>수입</Text>
            </TouchableOpacity>
          </View>

          {/* 대메뉴 선택 */}
          <Text style={{ fontSize: 13, fontWeight: '600', color: Colors.TextSecondary, marginBottom: 6, marginTop: 4 }}>대메뉴 (그룹)</Text>
          <TouchableOpacity
            style={[styles.modalInput, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}
            onPress={() => setShowGroupPicker(!showGroupPicker)}
          >
            <Text style={{ color: newCategoryGroup ? Colors.Text : Colors.TextMuted }}>
              {newCategoryGroup || '대메뉴를 선택하세요'}
            </Text>
            <Icon name={showGroupPicker ? 'chevron-up' : 'chevron-down'} size={18} color={Colors.TextMuted} />
          </TouchableOpacity>
          {showGroupPicker && (
            <ScrollView style={{ maxHeight: 140, borderWidth: 1, borderColor: Colors.CardBorder, borderRadius: 8, marginBottom: 8 }}>
              {Array.from(new Set(
                categories.filter(c => c.type === newCategoryType).map(c => (c as any).group || c.name)
              )).map(group => (
                <TouchableOpacity
                  key={group}
                  style={{ paddingVertical: 10, paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: Colors.Divider, backgroundColor: newCategoryGroup === group ? Colors.Primary + '10' : 'transparent' }}
                  onPress={() => { setNewCategoryGroup(group); setShowGroupPicker(false); }}
                >
                  <Text style={{ fontSize: 14, color: newCategoryGroup === group ? Colors.Primary : Colors.Text, fontWeight: newCategoryGroup === group ? '700' : '400' }}>{group}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                style={{ paddingVertical: 10, paddingHorizontal: 14, backgroundColor: Colors.Surface }}
                onPress={() => { setNewCategoryGroup(''); setShowGroupPicker(false); setShowCustomGroupInput(true); }}
              >
                <Text style={{ fontSize: 14, color: Colors.Primary, fontWeight: '600' }}>+ 새 대메뉴 직접 입력</Text>
              </TouchableOpacity>
            </ScrollView>
          )}
          {showCustomGroupInput && (
            <TextInput
              style={[styles.modalInput, { marginBottom: 8 }]}
              value={newCategoryGroup}
              onChangeText={setNewCategoryGroup}
              placeholder="새 대메뉴명 입력"
              placeholderTextColor={Colors.TextMuted}
              maxLength={10}
              autoFocus
            />
          )}

          {/* 소메뉴 이름 */}
          <Text style={{ fontSize: 13, fontWeight: '600', color: Colors.TextSecondary, marginBottom: 6 }}>소메뉴 (카테고리명)</Text>
          <TextInput
            style={styles.modalInput}
            value={newCategoryName}
            onChangeText={setNewCategoryName}
            placeholder="카테고리 이름을 입력하세요"
            placeholderTextColor={Colors.TextMuted}
            maxLength={20}
          />

          <View style={styles.modalButtonRow}>
            <TouchableOpacity
              style={styles.modalCancelBtn}
              onPress={() => setAddCategoryModalVisible(false)}
            >
              <Text style={styles.modalCancelText}>취소</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.modalConfirmBtn}
              onPress={handleAddCategory}
            >
              <Text style={styles.modalConfirmText}>추가</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  const renderCoupleBankModal = () => {
    const filteredBanks = SUPPORTED_BANKS.filter(
      b => bankTab === 'all' || b.type === bankTab,
    );

    return (
      <Modal
        visible={coupleBankModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setCoupleBankModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={[
            styles.modalOverlay,
            {
              paddingTop: Math.max(insets.top, Spacing.md),
              paddingBottom: Math.max(insets.bottom, Spacing.md),
            },
          ]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalContainer, styles.categoryModalContainer, { height: '82%', maxHeight: '88%' }]}>
            <View style={styles.categoryModalHeader}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <Text style={[styles.modalTitle, { marginBottom: 2 }]}>공동 계좌 / 카드 설정</Text>
                <Text style={{ fontSize: 12, color: Colors.TextMuted }}>
                  등록된 알림은 공동으로 자동 분류됩니다
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setCoupleBankModalVisible(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Icon name="close" size={24} color={Colors.TextSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={{ flex: 1 }}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {/* ── 1. 상단: 선택된 공동 계좌/카드 목록 ── */}
              <View style={{ paddingHorizontal: 16, marginTop: 8, marginBottom: 16 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <Text style={{ fontSize: 14, fontWeight: '700', color: Colors.Text }}>
                    선택된 목록 ({coupleAccountItems.length}개)
                  </Text>
                  {coupleAccountItems.length > 0 && (
                    <TouchableOpacity onPress={() => setCoupleAccountItems([])}>
                      <Text style={{ fontSize: 12, color: Colors.Danger, fontWeight: '600' }}>전체 해제</Text>
                    </TouchableOpacity>
                  )}
                </View>

                {coupleAccountItems.length === 0 ? (
                  <View style={{
                    paddingVertical: 18,
                    paddingHorizontal: 16,
                    borderRadius: BorderRadius.md,
                    backgroundColor: Colors.Surface,
                    borderWidth: 1,
                    borderStyle: 'dashed',
                    borderColor: Colors.CardBorder,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                    <Icon name="card-outline" size={24} color={Colors.TextMuted} style={{ marginBottom: 6 }} />
                    <Text style={{ fontSize: 13, color: Colors.TextMuted, textAlign: 'center' }}>
                      선택된 금융사가 없습니다.{'\n'}아래 목록에서 터치하여 추가해주세요.
                    </Text>
                  </View>
                ) : (
                  <View style={{ gap: 8 }}>
                    {coupleAccountItems.map(item => {
                      const bankInfo = SUPPORTED_BANKS.find(b => b.packageName === item.packageName) || {
                        name: item.packageName,
                        color: Colors.Primary,
                        initial: '?',
                      };
                      return (
                        <View
                          key={item.id}
                          style={{
                            backgroundColor: Colors.Surface,
                            borderRadius: BorderRadius.md,
                            borderWidth: 1.5,
                            borderColor: Colors.Primary + '40',
                            padding: 12,
                            shadowColor: '#000',
                            shadowOffset: { width: 0, height: 2 },
                            shadowOpacity: 0.05,
                            shadowRadius: 4,
                            elevation: 2,
                          }}
                        >
                          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 8 }}>
                              <View style={{
                                width: 32,
                                height: 32,
                                borderRadius: 16,
                                backgroundColor: getBankBadgeStyle(bankInfo.color).bg,
                                borderWidth: getBankBadgeStyle(bankInfo.color).borderWidth,
                                borderColor: getBankBadgeStyle(bankInfo.color).borderColor,
                                justifyContent: 'center',
                                alignItems: 'center',
                                marginRight: 10,
                              }}>
                                <Text style={{ fontSize: 11, fontWeight: '800', color: getBankBadgeStyle(bankInfo.color).text }}>
                                  {bankInfo.initial}
                                </Text>
                              </View>
                              <Text
                                style={{ fontSize: 15, fontWeight: '700', color: Colors.Text, flexShrink: 1 }}
                                numberOfLines={1}
                              >
                                {bankInfo.name}
                              </Text>
                            </View>
                            <TouchableOpacity
                              onPress={() => handleRemoveBankItem(item.id)}
                              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            >
                              <Icon name="close-circle" size={20} color={Colors.TextMuted} />
                            </TouchableOpacity>
                          </View>

                          {/* 식별 번호 복수 등록 (선택) */}
                          {item.keywords.length > 0 && (
                            <View style={{
                              flexDirection: 'row',
                              flexWrap: 'wrap',
                              gap: 6,
                              marginTop: 10,
                            }}>
                              {item.keywords.map(kw => (
                                <TouchableOpacity
                                  key={kw}
                                  onPress={() => handleRemoveBankKeyword(item.id, kw)}
                                  activeOpacity={0.7}
                                  style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 4,
                                    maxWidth: '100%',
                                    paddingHorizontal: 8,
                                    paddingVertical: 4,
                                    borderRadius: BorderRadius.sm,
                                    backgroundColor: Colors.Primary + '14',
                                    borderWidth: 1,
                                    borderColor: Colors.Primary + '40',
                                  }}
                                >
                                  <Text
                                    style={{ fontSize: 12, fontWeight: '700', color: Colors.Primary, flexShrink: 1 }}
                                    numberOfLines={1}
                                  >
                                    {kw}
                                  </Text>
                                  <Icon name="close" size={12} color={Colors.Primary} />
                                </TouchableOpacity>
                              ))}
                            </View>
                          )}

                          <View style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            marginTop: 10,
                            backgroundColor: Colors.Background,
                            borderRadius: BorderRadius.sm,
                            paddingLeft: 10,
                            paddingRight: 4,
                            paddingVertical: 4,
                            borderWidth: 1,
                            borderColor: Colors.Divider,
                          }}>
                            <Icon name="key-outline" size={14} color={Colors.TextMuted} style={{ marginRight: 6 }} />
                            <TextInput
                              style={{
                                flex: 1,
                                minWidth: 0,
                                fontSize: 13,
                                color: Colors.Text,
                                paddingVertical: 4,
                              }}
                              placeholder="끝 4자리 입력 (예: 1893)"
                              placeholderTextColor={Colors.TextMuted}
                              value={item.draftInput}
                              onChangeText={val => handleDraftKeywordChange(item.id, val)}
                              onSubmitEditing={() => handleAddBankKeyword(item.id)}
                              returnKeyType="done"
                              maxLength={30}
                            />
                            {item.draftInput.trim().length > 0 && (
                              <TouchableOpacity
                                onPress={() => handleAddBankKeyword(item.id)}
                                style={{
                                  flexShrink: 0,
                                  paddingHorizontal: 10,
                                  paddingVertical: 5,
                                  borderRadius: BorderRadius.sm - 2,
                                  backgroundColor: Colors.Primary,
                                  marginLeft: 4,
                                }}
                              >
                                <Text style={{ fontSize: 12, fontWeight: '700', color: '#FFFFFF' }}>
                                  추가
                                </Text>
                              </TouchableOpacity>
                            )}
                          </View>
                          <Text style={{ fontSize: 11, color: Colors.TextMuted, marginTop: 6 }}>
                            {item.keywords.length > 0 || item.draftInput.trim().length > 0
                              ? '등록된 번호 중 하나라도 포함된 알림만 공동으로 분류됩니다'
                              : '번호 미입력 시 이 앱의 모든 알림이 공동으로 분류됩니다'}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>

              {/* ── 2. 중간: 탭 선택 (전체 / 은행 / 카드) ── */}
              <View style={{
                flexDirection: 'row',
                marginHorizontal: 16,
                marginBottom: 12,
                backgroundColor: Colors.Background,
                borderRadius: BorderRadius.sm,
                padding: 3,
              }}>
                {(['all', 'bank', 'card'] as const).map(tab => (
                  <TouchableOpacity
                    key={tab}
                    style={{
                      flex: 1,
                      paddingVertical: 7,
                      alignItems: 'center',
                      borderRadius: BorderRadius.sm - 2,
                      backgroundColor: bankTab === tab ? Colors.Surface : 'transparent',
                      shadowColor: bankTab === tab ? '#000' : 'transparent',
                      shadowOffset: { width: 0, height: 1 },
                      shadowOpacity: 0.1,
                      shadowRadius: 2,
                      elevation: bankTab === tab ? 2 : 0,
                    }}
                    onPress={() => setBankTab(tab)}
                  >
                    <Text style={{
                      fontSize: 13,
                      fontWeight: bankTab === tab ? '700' : '500',
                      color: bankTab === tab ? Colors.Primary : Colors.TextMuted,
                    }}>
                      {tab === 'all' ? '전체' : tab === 'bank' ? '은행' : '카드사'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* ── 3. 하단: 금융사 목록 ── */}
              <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}>
                <Text style={{ fontSize: 12, color: Colors.TextMuted, marginBottom: 8 }}>
                  터치하여 공동 통장/카드로 추가하세요
                </Text>
                <View style={{ gap: 6 }}>
                  {filteredBanks.map(bank => {
                    const isSelected = coupleAccountItems.some(
                      item => item.packageName === bank.packageName,
                    );
                    return (
                      <TouchableOpacity
                        key={bank.packageName}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingVertical: 10,
                          paddingHorizontal: 14,
                          borderRadius: BorderRadius.md,
                          backgroundColor: isSelected ? Colors.Primary + '10' : Colors.Surface,
                          borderWidth: 1,
                          borderColor: isSelected ? Colors.Primary + '60' : Colors.Divider,
                        }}
                        onPress={() => handleToggleBank(bank.packageName)}
                        activeOpacity={0.6}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 8 }}>
                          <View style={{
                            width: 32,
                            height: 32,
                            borderRadius: 16,
                            backgroundColor: getBankBadgeStyle(bank.color).bg,
                            borderWidth: getBankBadgeStyle(bank.color).borderWidth,
                            borderColor: getBankBadgeStyle(bank.color).borderColor,
                            justifyContent: 'center',
                            alignItems: 'center',
                            marginRight: 10,
                          }}>
                            <Text style={{
                              fontSize: 11,
                              fontWeight: '800',
                              color: getBankBadgeStyle(bank.color).text,
                            }}>
                              {bank.initial}
                            </Text>
                          </View>
                          <Text
                            style={{
                              fontSize: 14,
                              fontWeight: isSelected ? '700' : '500',
                              color: isSelected ? Colors.Primary : Colors.Text,
                              flexShrink: 1,
                            }}
                            numberOfLines={1}
                          >
                            {bank.name}
                          </Text>
                        </View>
                        <Icon
                          name={isSelected ? 'checkmark-circle' : 'add-circle-outline'}
                          size={22}
                          color={isSelected ? Colors.Primary : Colors.TextMuted}
                        />
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            </ScrollView>

            <View style={[styles.modalButtonRow, { paddingHorizontal: 20, paddingTop: 12 }]}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setCoupleBankModalVisible(false)}
              >
                <Text style={styles.modalCancelText}>취소</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalConfirmBtn}
                onPress={handleSaveCoupleBanks}
              >
                <Text style={styles.modalConfirmText}>
                  저장
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    );
  };

  const renderFixedCostExcludeModal = () => {
    // 지출 카테고리만, 그룹별로 묶기
    const expenseCats = categories.filter(c => c.type === 'expense');
    const groupMap = new Map<string, typeof expenseCats>();
    expenseCats.forEach(cat => {
      const group = (cat as any).group || cat.name;
      if (!groupMap.has(group)) groupMap.set(group, []);
      groupMap.get(group)!.push(cat);
    });
    const groups = Array.from(groupMap.keys());

    return (
      <Modal
        visible={fixedCostExcludeModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setFixedCostExcludeModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContainer, styles.categoryModalContainer]}>
            <View style={styles.categoryModalHeader}>
              <Text style={styles.modalTitle}>고정비 제외 카테고리</Text>
              <TouchableOpacity onPress={() => setFixedCostExcludeModalVisible(false)}>
                <Icon name="close" size={24} color={Colors.TextSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 12, color: Colors.TextMuted, paddingHorizontal: 16, marginBottom: 8 }}>
              체크된 카테고리는 고정비 분석에서 제외됩니다
            </Text>

            <ScrollView style={styles.categoryList} showsVerticalScrollIndicator={false}>
              {groups.map(group => {
                const groupCats = groupMap.get(group) || [];
                const isFullExclude = isGroupFullyExcluded(group);
                const isPartial = isGroupPartiallyExcluded(group);

                return (
                  <View key={group}>
                    {/* 그룹 헤더 (체크 + 접기/펼치기) */}
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingVertical: 12,
                        paddingHorizontal: 16,
                        backgroundColor: Colors.Surface,
                        borderBottomWidth: 1,
                        borderBottomColor: Colors.Divider,
                      }}
                    >
                      <TouchableOpacity
                        onPress={() => toggleExcludeGroup(group)}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Icon
                          name={isFullExclude ? 'checkbox' : isPartial ? 'remove-circle' : 'square-outline'}
                          size={22}
                          color={isFullExclude || isPartial ? Colors.Primary : Colors.TextMuted}
                        />
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', marginLeft: 10 }}
                        onPress={() => {
                          setExpandedExcludeGroups(prev => {
                            const next = new Set(prev);
                            if (next.has(group)) next.delete(group);
                            else next.add(group);
                            return next;
                          });
                        }}
                        activeOpacity={0.7}
                      >
                        <Text style={{ flex: 1, fontSize: 15, fontWeight: '700', color: Colors.Text }}>
                          {group}
                        </Text>
                        <Text style={{ fontSize: 12, color: Colors.TextMuted, marginRight: 6 }}>
                          {groupCats.length}개
                        </Text>
                        <Icon
                          name={expandedExcludeGroups.has(group) ? 'chevron-up' : 'chevron-down'}
                          size={18}
                          color={Colors.TextMuted}
                        />
                      </TouchableOpacity>
                    </View>

                    {/* 소카테고리 목록 (펼쳐졌을 때만) */}
                    {expandedExcludeGroups.has(group) && groupCats.sort((a, b) => a.order - b.order).map(cat => {
                      const checked = isSubcategoryExcluded(group, cat.name);
                      return (
                        <TouchableOpacity
                          key={cat.id}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            paddingVertical: 10,
                            paddingHorizontal: 16,
                            paddingLeft: 36,
                            borderBottomWidth: 1,
                            borderBottomColor: Colors.Divider,
                          }}
                          onPress={() => toggleExcludeSubcategory(group, cat.name)}
                        >
                          <Icon
                            name={checked ? 'checkbox' : 'square-outline'}
                            size={20}
                            color={checked ? Colors.Primary : Colors.TextMuted}
                          />
                          <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: cat.color + '18', justifyContent: 'center', alignItems: 'center', marginLeft: 10, marginRight: 8 }}>
                            <Icon name={cat.icon || 'cash-outline'} size={14} color={cat.color} />
                          </View>
                          <Text style={{ flex: 1, fontSize: 14, color: Colors.Text }}>{cat.name}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                );
              })}
            </ScrollView>

            <View style={[styles.modalButtonRow, { paddingHorizontal: 20, paddingTop: 12 }]}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setFixedCostExcludeModalVisible(false)}
              >
                <Text style={styles.modalCancelText}>취소</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalConfirmBtn}
                onPress={handleSaveFixedCostExclude}
              >
                <Text style={styles.modalConfirmText}>저장</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    );
  };

  // ── 스마트 고정비 관리 매니저 모달 ──
  const renderFixedCostPrefModal = () => {
    const dismissedItems = Object.entries(fixedCostPrefs).filter(([, p]) => p.action === 'dismiss');

    return (
      <Modal
        visible={fixedCostPrefModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setFixedCostPrefModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContainer, { maxHeight: '85%', paddingBottom: Spacing.md }]}>
            {/* 헤더 */}
            <View style={styles.categoryModalHeader}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.modalTitle}>고정비 관리</Text>
                <Text style={{ fontSize: 12, color: Colors.TextMuted, marginTop: 2 }}>
                  별칭 수정, 추천 항목 수동 등록, 불필요한 항목 제외를 관리합니다
                </Text>
              </View>
              <TouchableOpacity onPress={() => setFixedCostPrefModalVisible(false)}>
                <Icon name="close" size={24} color={Colors.TextSecondary} />
              </TouchableOpacity>
            </View>

            {/* 탭 전환 바 */}
            <View style={{ flexDirection: 'row', backgroundColor: Colors.Background, borderRadius: 10, padding: 3, marginVertical: Spacing.sm }}>
              <TouchableOpacity
                style={{
                  flex: 1,
                  paddingVertical: 8,
                  alignItems: 'center',
                  borderRadius: 8,
                  backgroundColor: fixedCostTab === 'active' ? Colors.Surface : 'transparent',
                  shadowColor: '#000',
                  shadowOffset: { width: 0, height: 1 },
                  shadowOpacity: fixedCostTab === 'active' ? 0.08 : 0,
                  shadowRadius: 2,
                  elevation: fixedCostTab === 'active' ? 2 : 0,
                }}
                onPress={() => setFixedCostTab('active')}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: fixedCostTab === 'active' ? Colors.Primary : Colors.TextMuted }}>
                  활성 ({activeFixedCosts.length})
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  flex: 1,
                  paddingVertical: 8,
                  alignItems: 'center',
                  borderRadius: 8,
                  backgroundColor: fixedCostTab === 'candidates' ? Colors.Surface : 'transparent',
                  shadowColor: '#000',
                  shadowOffset: { width: 0, height: 1 },
                  shadowOpacity: fixedCostTab === 'candidates' ? 0.08 : 0,
                  shadowRadius: 2,
                  elevation: fixedCostTab === 'candidates' ? 2 : 0,
                }}
                onPress={() => setFixedCostTab('candidates')}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: fixedCostTab === 'candidates' ? Colors.Primary : Colors.TextMuted }}>
                  등록 추천 ({candidateFixedCosts.length})
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  flex: 1,
                  paddingVertical: 8,
                  alignItems: 'center',
                  borderRadius: 8,
                  backgroundColor: fixedCostTab === 'dismissed' ? Colors.Surface : 'transparent',
                  shadowColor: '#000',
                  shadowOffset: { width: 0, height: 1 },
                  shadowOpacity: fixedCostTab === 'dismissed' ? 0.08 : 0,
                  shadowRadius: 2,
                  elevation: fixedCostTab === 'dismissed' ? 2 : 0,
                }}
                onPress={() => setFixedCostTab('dismissed')}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: fixedCostTab === 'dismissed' ? Colors.Primary : Colors.TextMuted }}>
                  숨긴 항목 ({dismissedItems.length})
                </Text>
              </TouchableOpacity>
            </View>

            {/* 본문 */}
            {fixedCostLoading ? (
              <View style={{ paddingVertical: 40, alignItems: 'center' }}>
                <ActivityIndicator size="small" color={Colors.Primary} />
                <Text style={{ marginTop: 8, fontSize: 13, color: Colors.TextMuted }}>고정비를 분석하고 있습니다...</Text>
              </View>
            ) : fixedCostTab === 'active' ? (
              activeFixedCosts.length === 0 ? (
                <View style={{ paddingVertical: 40, alignItems: 'center' }}>
                  <Icon name="receipt-outline" size={38} color={Colors.TextMuted} />
                  <Text style={{ color: Colors.TextMuted, marginTop: 8, fontSize: 14 }}>
                    감지된 고정비가 없습니다
                  </Text>
                  <Text style={{ color: Colors.TextMuted, fontSize: 12, marginTop: 4, textAlign: 'center' }}>
                    매월 정기적으로 결제되는 내역이 감지되면 자동으로 표시됩니다
                  </Text>
                </View>
              ) : (
                <ScrollView style={{ maxHeight: Dimensions.get('window').height * 0.45 }} showsVerticalScrollIndicator={false}>
                  {activeFixedCosts.map((item, idx) => (
                    <View
                      key={item.preferenceKey || `fc-${idx}`}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingVertical: 10,
                        paddingHorizontal: 8,
                        borderBottomWidth: 0.5,
                        borderBottomColor: Colors.Divider,
                      }}
                    >
                      {/* 아이콘 */}
                      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: Colors.Primary + '15', alignItems: 'center', justifyContent: 'center', marginRight: 10 }}>
                        <CategoryIcon icon={item.categoryIcon} categoryName={item.categoryName} size={18} color={Colors.Primary} />
                      </View>

                      {/* 이름 & 정보 */}
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
                          <Text style={{ fontSize: 14, fontWeight: '700', color: Colors.Text }} numberOfLines={1}>
                            {item.description}
                          </Text>
                          {item.source === 'pinned' && (
                            <View style={{ backgroundColor: '#F59E0B20', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4 }}>
                              <Text style={{ fontSize: 10, color: '#D97706', fontWeight: '700' }}>수동등록</Text>
                            </View>
                          )}
                          {item.customName && (
                            <View style={{ backgroundColor: Colors.Primary + '15', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4 }}>
                              <Text style={{ fontSize: 10, color: Colors.Primary, fontWeight: '700' }}>별칭</Text>
                            </View>
                          )}
                        </View>
                        {item.customName && (
                          <Text style={{ fontSize: 11, color: Colors.TextMuted, marginTop: 1 }} numberOfLines={1}>
                            원래 적요: {item.originalDescription}
                          </Text>
                        )}
                        <Text style={{ fontSize: 12, color: Colors.Primary, fontWeight: '600', marginTop: 2 }}>
                          {formatCurrency(item.amount)}
                          <Text style={{ fontSize: 11, color: Colors.TextMuted, fontWeight: '400' }}>
                            {' '}· {item.categoryName} {item.expectedDay ? `(약 ${item.expectedDay}일)` : ''}
                          </Text>
                        </Text>
                      </View>

                      {/* 액션 버튼들 */}
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <TouchableOpacity
                          style={{
                            paddingHorizontal: 10,
                            paddingVertical: 5,
                            borderRadius: 6,
                            backgroundColor: Colors.Primary + '12',
                          }}
                          onPress={() => handleOpenEditFixedCost(item)}
                        >
                          <Text style={{ fontSize: 12, color: Colors.Primary, fontWeight: '700' }}>수정</Text>
                        </TouchableOpacity>
                        {item.source === 'pinned' ? (
                          <TouchableOpacity
                            style={{
                              paddingHorizontal: 8,
                              paddingVertical: 5,
                              borderRadius: 6,
                              backgroundColor: '#EF444412',
                              borderWidth: 0.5,
                              borderColor: '#EF444440',
                            }}
                            onPress={() => handleUnpinFixedCostItem(item)}
                          >
                            <Text style={{ fontSize: 12, color: '#EF4444', fontWeight: '600' }}>해제</Text>
                          </TouchableOpacity>
                        ) : (
                          <TouchableOpacity
                            style={{
                              paddingHorizontal: 8,
                              paddingVertical: 5,
                              borderRadius: 6,
                              backgroundColor: Colors.Surface,
                              borderWidth: 0.5,
                              borderColor: Colors.CardBorder,
                            }}
                            onPress={() => handleDismissFixedCostItem(item)}
                          >
                            <Text style={{ fontSize: 12, color: Colors.TextMuted }}>제외</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  ))}
                </ScrollView>
              )
            ) : fixedCostTab === 'candidates' ? (
              candidateFixedCosts.length === 0 ? (
                <View style={{ paddingVertical: 40, alignItems: 'center' }}>
                  <Icon name="sparkles-outline" size={38} color={Colors.TextMuted} />
                  <Text style={{ color: Colors.TextMuted, marginTop: 8, fontSize: 14 }}>
                    수동 등록을 추천할 항목이 없습니다
                  </Text>
                  <Text style={{ color: Colors.TextMuted, fontSize: 12, marginTop: 4, textAlign: 'center', paddingHorizontal: 12 }}>
                    매달 비슷한 날짜에 1건씩 발생하지만 금액 변동이 커서 자동 제외된 내역이 여기에 표시됩니다
                  </Text>
                </View>
              ) : (
                <ScrollView style={{ maxHeight: Dimensions.get('window').height * 0.45 }} showsVerticalScrollIndicator={false}>
                  <View style={{ backgroundColor: Colors.Primary + '0D', borderRadius: 8, padding: 10, marginBottom: 8 }}>
                    <Text style={{ fontSize: 11, color: Colors.TextSecondary, lineHeight: 16 }}>
                      매월 비슷한 날짜에 정기적으로 발생하지만, 금액 변동 폭(20% 초과) 때문에 자동 고정비에서 보류된 항목입니다. 원하시면 수동으로 등록하세요.
                    </Text>
                  </View>
                  {candidateFixedCosts.map((item, idx) => {
                    const historySummary = item.evidence
                      .slice(0, 5)
                      .map(ev => {
                        const tx = ev.transactions[0];
                        if (!tx) return '';
                        return `${tx.date.getMonth() + 1}/${tx.date.getDate()}(${formatCurrency(tx.amount)})`;
                      })
                      .filter(Boolean)
                      .join(' · ');

                    return (
                      <View
                        key={item.preferenceKey || `cand-${idx}`}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          paddingVertical: 10,
                          paddingHorizontal: 8,
                          borderBottomWidth: 0.5,
                          borderBottomColor: Colors.Divider,
                        }}
                      >
                        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: '#F59E0B18', alignItems: 'center', justifyContent: 'center', marginRight: 10 }}>
                          <CategoryIcon icon={item.categoryIcon} categoryName={item.categoryName} size={18} color="#D97706" />
                        </View>

                        <View style={{ flex: 1, marginRight: 8 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text style={{ fontSize: 14, fontWeight: '700', color: Colors.Text }} numberOfLines={1}>
                              {item.description}
                            </Text>
                            {typeof item.cv === 'number' && (
                              <View style={{ backgroundColor: '#F59E0B20', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4 }}>
                                <Text style={{ fontSize: 10, color: '#D97706', fontWeight: '700' }}>
                                  변동 {Math.round(item.cv * 100)}%
                                </Text>
                              </View>
                            )}
                          </View>
                          <Text style={{ fontSize: 12, color: Colors.Text, fontWeight: '600', marginTop: 2 }}>
                            평균 {formatCurrency(item.amount)}
                            <Text style={{ fontSize: 11, color: Colors.TextMuted, fontWeight: '400' }}>
                              {' '}· {item.categoryName} {item.expectedDay ? `(약 ${item.expectedDay}일)` : ''}
                            </Text>
                          </Text>
                          {!!historySummary && (
                            <Text style={{ fontSize: 10, color: Colors.TextMuted, marginTop: 3 }} numberOfLines={2}>
                              {historySummary}
                            </Text>
                          )}
                        </View>

                        <TouchableOpacity
                          style={{
                            paddingHorizontal: 12,
                            paddingVertical: 6,
                            borderRadius: 6,
                            backgroundColor: Colors.Primary,
                          }}
                          onPress={() => handlePinCandidateItem(item)}
                        >
                          <Text style={{ fontSize: 12, color: '#fff', fontWeight: '700' }}>등록</Text>
                        </TouchableOpacity>
                      </View>
                    );
                  })}
                </ScrollView>
              )
            ) : (
              dismissedItems.length === 0 ? (
                <View style={{ paddingVertical: 40, alignItems: 'center' }}>
                  <Icon name="checkmark-circle-outline" size={38} color={Colors.TextMuted} />
                  <Text style={{ color: Colors.TextMuted, marginTop: 8, fontSize: 14 }}>
                    숨긴 고정비가 없습니다
                  </Text>
                </View>
              ) : (
                <ScrollView style={{ maxHeight: Dimensions.get('window').height * 0.45 }} showsVerticalScrollIndicator={false}>
                  {dismissedItems.map(([key, pref]) => (
                    <View
                      key={key}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingVertical: 10,
                        paddingHorizontal: 8,
                        borderBottomWidth: 0.5,
                        borderBottomColor: Colors.Divider,
                      }}
                    >
                      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: Colors.CardBorder, alignItems: 'center', justifyContent: 'center', marginRight: 10 }}>
                        <CategoryIcon icon={pref.categoryIcon} categoryName={pref.categoryName} size={18} color={Colors.TextMuted} />
                      </View>
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <Text style={{ fontSize: 14, fontWeight: '600', color: Colors.TextMuted }} numberOfLines={1}>
                          {pref.displayName}
                        </Text>
                        <Text style={{ fontSize: 12, color: Colors.TextMuted, marginTop: 1 }}>
                          {pref.categoryGroup} {pref.categoryName ? `> ${pref.categoryName}` : ''}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 6,
                          backgroundColor: Colors.Primary + '15',
                        }}
                        onPress={() => handleRestoreFixedCostPref(key)}
                      >
                        <Text style={{ fontSize: 12, color: Colors.Primary, fontWeight: '700' }}>복원</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </ScrollView>
              )
            )}

            {/* 닫기 버튼 */}
            <View style={[styles.modalButtonRow, { marginTop: Spacing.md }]}>
              <TouchableOpacity
                style={styles.modalConfirmBtn}
                onPress={() => setFixedCostPrefModalVisible(false)}
              >
                <Text style={styles.modalConfirmText}>확인</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* ── 고정비 별칭/카테고리 수정 모달 ── */}
        {editingItem && (
          <Modal
            visible={!!editingItem}
            transparent
            animationType="fade"
            onRequestClose={() => setEditingItem(null)}
          >
            <View style={styles.modalOverlay}>
              <View style={[styles.modalContainer, { width: '85%' }]}>
                <View style={styles.categoryModalHeader}>
                  <Text style={styles.modalTitle}>고정비 정보 수정</Text>
                  <TouchableOpacity onPress={() => setEditingItem(null)}>
                    <Icon name="close" size={22} color={Colors.TextSecondary} />
                  </TouchableOpacity>
                </View>

                <View style={{ marginVertical: Spacing.sm }}>
                  <Text style={{ fontSize: 12, color: Colors.TextMuted, marginBottom: 4 }}>원래 가맹점(적요)</Text>
                  <Text style={{ fontSize: 14, fontWeight: '600', color: Colors.Text, marginBottom: Spacing.md }}>
                    {editingItem.originalDescription || editingItem.description} ({formatCurrency(editingItem.amount)})
                  </Text>

                  {/* 별칭 입력 */}
                  <Text style={{ fontSize: 13, fontWeight: '700', color: Colors.Text, marginBottom: 6 }}>
                    고정비 별칭 (이름)
                  </Text>
                  <TextInput
                    style={{
                      borderWidth: 1,
                      borderColor: Colors.CardBorder,
                      borderRadius: 8,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      fontSize: 14,
                      color: Colors.Text,
                      backgroundColor: Colors.Background,
                    }}
                    placeholder="예: 청년도약계좌, 주택청약, 헬스장"
                    placeholderTextColor={Colors.TextMuted}
                    value={aliasInput}
                    onChangeText={setAliasInput}
                    maxLength={20}
                  />
                  <Text style={{ fontSize: 11, color: Colors.TextMuted, marginTop: 4 }}>
                    비워두면 원래 적요명으로 표시됩니다.
                  </Text>

                  {/* 카테고리 변경 */}
                  <Text style={{ fontSize: 13, fontWeight: '700', color: Colors.Text, marginTop: Spacing.md, marginBottom: 6 }}>
                    대표 카테고리
                  </Text>
                  <TouchableOpacity
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      borderWidth: 1,
                      borderColor: Colors.CardBorder,
                      borderRadius: 8,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      backgroundColor: Colors.Background,
                    }}
                    onPress={() => setCategoryPickerVisible(true)}
                  >
                    {selectedEditCategory && (
                      <CategoryIcon icon={selectedEditCategory.icon} categoryName={selectedEditCategory.name} size={18} color={Colors.Primary} style={{ marginRight: 8 }} />
                    )}
                    <Text style={{ flex: 1, fontSize: 14, color: Colors.Text, fontWeight: '600' }}>
                      {selectedEditCategory ? `${selectedEditCategory.group} > ${selectedEditCategory.name}` : '카테고리 선택'}
                    </Text>
                    <Icon name="chevron-forward" size={18} color={Colors.TextMuted} />
                  </TouchableOpacity>
                </View>

                {/* 버튼들 */}
                <View style={{ flexDirection: 'row', gap: 10, marginTop: Spacing.md }}>
                  <TouchableOpacity
                    style={{ flex: 1, paddingVertical: 12, borderRadius: 8, borderWidth: 1, borderColor: Colors.CardBorder, alignItems: 'center' }}
                    onPress={() => setEditingItem(null)}
                  >
                    <Text style={{ fontSize: 14, color: Colors.TextSecondary, fontWeight: '600' }}>취소</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={{ flex: 1, paddingVertical: 12, borderRadius: 8, backgroundColor: Colors.Primary, alignItems: 'center' }}
                    onPress={handleSaveFixedCostEdit}
                  >
                    <Text style={{ fontSize: 14, color: '#FFF', fontWeight: '700' }}>저장</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </Modal>
        )}

        {/* ── 카테고리 선택 서브 바텀 모달 ── */}
        {categoryPickerVisible && (
          <Modal
            visible={categoryPickerVisible}
            transparent
            animationType="fade"
            onRequestClose={() => setCategoryPickerVisible(false)}
          >
            <View style={styles.modalOverlay}>
              <View style={[styles.modalContainer, { maxHeight: '70%' }]}>
                <View style={styles.categoryModalHeader}>
                  <Text style={styles.modalTitle}>카테고리 선택</Text>
                  <TouchableOpacity onPress={() => setCategoryPickerVisible(false)}>
                    <Icon name="close" size={22} color={Colors.TextSecondary} />
                  </TouchableOpacity>
                </View>

                <ScrollView style={{ maxHeight: 350 }}>
                  {categories.filter(c => c.type === 'expense').map((cat: any) => (
                    <TouchableOpacity
                      key={cat.id || `${cat.group}_${cat.name}`}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingVertical: 12,
                        paddingHorizontal: 8,
                        borderBottomWidth: 0.5,
                        borderBottomColor: Colors.Divider,
                      }}
                      onPress={() => {
                        setSelectedEditCategory({
                          group: cat.group || '기타',
                          name: cat.name,
                          icon: cat.icon || 'card',
                        });
                        setCategoryPickerVisible(false);
                      }}
                    >
                      <CategoryIcon icon={cat.icon} categoryName={cat.name} size={20} color={Colors.Primary} style={{ marginRight: 10 }} />
                      <Text style={{ fontSize: 14, fontWeight: '600', color: Colors.Text }}>
                        {cat.group ? `${cat.group} > ` : ''}{cat.name}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            </View>
          </Modal>
        )}
      </Modal>
    );
  };

  // ─── 메인 렌더 ─────────────────────────────────────────────────────────

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor={Colors.Background} />
      <ScrollView
        ref={scrollRef}
        onScroll={(e) => setScrollY(e.nativeEvent.contentOffset.y)}
        scrollEventThrottle={100}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >

        {/* ─── Profile Section ─── */}
        <GlassCard style={styles.profileCard}>
          <View style={styles.profileRow}>
            <View style={styles.profileAvatar}>
              <Text style={styles.profileAvatarText}>{avatarText}</Text>
            </View>
            <View style={styles.profileInfo}>
              <Text style={styles.profileName}>{displayName}</Text>
              <Text style={styles.profileEmail}>{email}</Text>
            </View>
            <TouchableOpacity style={styles.profileEditBtn} onPress={handleOpenProfileModal}>
              <Text style={styles.profileEditText}>편집</Text>
            </TouchableOpacity>
          </View>
        </GlassCard>

        {/* ─── 가계부 관리 ─── */}
        <Text style={styles.sectionHeader}>가계부 관리</Text>
        <GlassCard style={styles.sectionCard}>
          <SettingsRow
            icon="home-outline"
            title="가계부 이름"
            subtitle={householdName || '가계부를 생성해주세요'}
            value={memberCount > 0 ? `${memberCount}명` : undefined}
            badge={
              memberCount >= 2
                ? { text: '연결됨', color: Colors.Secondary }
                : undefined
            }
            onPress={handleOpenHouseholdModal}
          />
          <View style={styles.separator} />
          <SettingsRow
            icon="key-outline"
            title="초대 코드"
            subtitle="탭하여 복사 | 길게 눌러 공유"
            value={inviteCode || '없음'}
            onPress={inviteCode ? handleCopyInviteCode : undefined}
          />
          {inviteCode ? (
            <TouchableOpacity
              style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: Spacing.sm, marginTop: 4}}
              onPress={async () => {
                try {
                  await Share.share({
                    message: `모두의 가계부에서 함께 가계부를 관리해요! 초대코드: ${inviteCode}`,
                  });
                } catch {}
              }}
            >
              <Icon name="share-social-outline" size={16} color={Colors.Primary} />
              <Text style={{marginLeft: 6, fontSize: 13, color: Colors.Primary, fontWeight: '600'}}>초대 코드 공유하기</Text>
            </TouchableOpacity>
          ) : null}
          <View style={styles.separator} />
          <SettingsRow
            icon="grid-outline"
            title="카테고리 관리"
            subtitle="지출/수입 카테고리를 편집합니다"
            onPress={handleOpenCategoryModal}
          />
          <View style={styles.separator} />
          <SettingsRow
            icon="card-outline"
            title="공동 통장 은행"
            subtitle="등록한 은행 알림은 공동 지출로 자동 분류됩니다"
            value={coupleBankCount > 0 ? `${coupleBankCount}개` : '미등록'}
            onPress={handleOpenCoupleBankModal}
          />
          <View style={styles.separator} />
          <SettingsRow
            icon="calculator-outline"
            title="고정비 제외 카테고리"
            subtitle="선택한 카테고리는 고정비 분석에서 제외됩니다"
            onPress={handleOpenFixedCostExcludeModal}
          />
          <View style={styles.separator} />
          <SettingsRow
            icon="card-outline"
            title="고정비 관리"
            subtitle="고정비 목록을 확인하고 이름(별칭)과 카테고리를 관리합니다"
            onPress={handleOpenFixedCostPrefModal}
          />
        </GlassCard>

        {/* ─── 멤버 목록 ─── */}
        <Text style={styles.sectionHeader}>멤버</Text>
        <GlassCard style={styles.sectionCard}>
          {memberProfiles.length > 0 ? memberProfiles.map(member => (
            <View key={member.uid} style={{flexDirection: 'row', alignItems: 'center', paddingVertical: Spacing.sm + 2, paddingHorizontal: Spacing.md}}>
              <View style={{width: 36, height: 36, borderRadius: 18, backgroundColor: Colors.Primary + '20', justifyContent: 'center', alignItems: 'center', marginRight: Spacing.sm}}>
                <Text style={{fontSize: 16}}>{getAvatarDisplay(member.photoURL, member.displayName)}</Text>
              </View>
              <View style={{flex: 1}}>
                <View style={{flexDirection: 'row', alignItems: 'center'}}>
                  <Text style={{fontSize: 15, fontWeight: '600', color: Colors.Text}}>{member.displayName}</Text>
                  {member.uid === user?.uid && (
                    <View style={{marginLeft: 6, backgroundColor: Colors.Primary, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1}}>
                      <Text style={{fontSize: 10, color: '#fff', fontWeight: '700'}}>나</Text>
                    </View>
                  )}
                </View>
              </View>
            </View>
          )) : (
            <View style={{paddingVertical: Spacing.md, alignItems: 'center'}}>
              <Text style={{color: Colors.TextMuted, fontSize: 14}}>멤버 정보를 불러오는 중...</Text>
            </View>
          )}
          <View style={styles.separator} />
          <TouchableOpacity
            style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: Spacing.sm + 2}}
            onPress={() => {
              showAlert({
                title: '가계부 나가기',
                message: '정말 이 가계부를 나가시겠습니까? 내 데이터는 유지됩니다.',
                icon: 'warning',
                buttons: [
                  { text: '취소', style: 'cancel' },
                  {
                    text: '나가기',
                    style: 'destructive',
                    onPress: async () => {
                      try {
                        await leaveHousehold();
                        showAlert({ title: '완료', message: '가계부에서 나갔습니다.', icon: 'success' });
                      } catch (e: any) {
                        showAlert({ title: '오류', message: e.message || '나가기 실패', icon: 'error' });
                      }
                    },
                  },
                ],
              });
            }}
          >
            <Icon name="log-out-outline" size={16} color="#FF3B30" />
            <Text style={{marginLeft: 6, fontSize: 13, color: '#FF3B30', fontWeight: '600'}}>가계부 나가기</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={{flexDirection: 'row', alignItems: 'center', marginTop: 12, paddingVertical: 8}}
            onPress={() => {
              showAlert({
                title: '거래내역 초기화',
                message: '모든 거래내역, 승인 대기 내역, 월별 요약을 삭제합니다.\n\n이 작업은 되돌릴 수 없습니다.',
                icon: 'delete',
                buttons: [
                  { text: '취소', style: 'cancel' },
                  {
                    text: '삭제',
                    style: 'destructive',
                    onPress: async () => {
                      try {
                        await resetTransactions();
                        showAlert({ title: '완료', message: '모든 거래내역이 삭제되었습니다.', icon: 'success' });
                      } catch (error) {
                        showAlert({ title: '오류', message: '거래내역 삭제에 실패했습니다.', icon: 'error' });
                      }
                    },
                  },
                ],
              });
            }}
          >
            <Icon name="trash-outline" size={16} color="#FF9500" />
            <Text style={{marginLeft: 6, fontSize: 13, color: '#FF9500', fontWeight: '600'}}>거래내역 초기화</Text>
          </TouchableOpacity>
        </GlassCard>

        {/* ─── 알림 설정 ─── */}
        <Text style={styles.sectionHeader}>알림 설정</Text>
        <GlassCard style={styles.sectionCard}>
          <SettingsRow
            icon="notifications-outline"
            title="알림 권한"
            subtitle={notificationsEnabled ? '탭하여 알림 설정을 변경합니다' : '거래 감지 시 푸시 알림을 받으려면 허용하세요'}
            onPress={notificationsEnabled
              ? () => Linking.openSettings()
              : handleRequestPostNotification
            }
            badge={
              notificationsEnabled
                ? { text: '허용됨', color: Colors.Secondary }
                : { text: '거부됨', color: Colors.Danger }
            }
          />
          <View style={styles.separator} />
          <SettingsRow
            icon="eye-outline"
            title="알림 접근 허용"
            subtitle="은행/문자 알림을 자동으로 읽으려면 허용이 필요합니다"
            onPress={handleOpenNotificationSettings}
            badge={
              listenerEnabled
                ? { text: '허용됨', color: Colors.Secondary }
                : { text: '미허용', color: Colors.Danger }
            }
          />
        </GlassCard>

        {/* ─── 계정 ─── */}
        <Text style={styles.sectionHeader}>계정</Text>
        <GlassCard style={styles.sectionCard}>
          <SettingsRow
            icon="logo-google"
            title="Google 계정 연동"
            subtitle={isGoogleLinked ? 'Google 계정이 연동되어 있습니다' : 'Google 계정을 연동하면 다양한 방법으로 로그인할 수 있습니다'}
            badge={
              isGoogleLinked
                ? { text: '연동됨', color: Colors.Secondary }
                : undefined
            }
            onPress={isGoogleLinked ? undefined : async () => {
              try {
                await linkWithGoogle();
                showAlert({ title: '완료', message: 'Google 계정이 연동되었습니다.', icon: 'success' });
              } catch (e: any) {
                showAlert({ title: '오류', message: e.message || 'Google 연동 실패', icon: 'error' });
              }
            }}
          />
          <View style={styles.separator} />
          <SettingsRow
            icon="log-out-outline"
            title="로그아웃"
            danger
            showArrow={false}
            onPress={handleLogout}
          />
        </GlassCard>

        {/* ─── App Version ─── */}
        <View style={styles.versionContainer}>
          <Text style={styles.versionText}>모두의 가계부 v{CURRENT_VERSION_NAME}</Text>
          <Text style={styles.versionSubText}>공동 가계부의 시작</Text>
          <TouchableOpacity
            style={{
              marginTop: Spacing.sm,
              paddingHorizontal: 16,
              paddingVertical: 8,
              borderRadius: 20,
              backgroundColor: Colors.Primary + '15',
              borderWidth: 1,
              borderColor: Colors.Primary + '30',
            }}
            onPress={async () => {
              const update = await checkForUpdate();
              if (update) {
                const handleUpdate = () => {
                  Linking.openURL(update.downloadUrl);
                };

                showAlert({
                  title: '업데이트 알림 🎉',
                  message: `새 버전 v${update.latestVersionName}이 출시되었습니다!\n\n${update.releaseNotes || '최신 버전으로 업데이트 해주세요.'}`,
                  icon: 'info',
                  buttons: update.forceUpdate
                    ? [{ text: '업데이트', onPress: handleUpdate }]
                    : [
                        { text: '나중에', style: 'cancel' },
                        { text: '업데이트', onPress: handleUpdate },
                      ],
                });
              } else {
                showAlert({
                  title: '최신 버전',
                  message: '현재 최신 버전을 사용 중입니다 ✅',
                  icon: 'success',
                  buttons: [{ text: '확인' }],
                });
              }
            }}
          >
            <Text style={{ fontSize: 13, color: Colors.Primary, fontWeight: '600' }}>업데이트 확인</Text>
          </TouchableOpacity>
        </View>

        <View style={{ height: Spacing.xxl }} />
      </ScrollView>

      <ScrollToTopButton
        scrollY={scrollY}
        onPress={() => scrollRef.current?.scrollTo({ y: 0, animated: true })}
      />

      {/* ─── 모달들 ─── */}
      {renderProfileModal()}
      {renderHouseholdModal()}
      {renderCategoryModal()}
      {renderAddCategoryModal()}
      {renderCoupleBankModal()}
      {renderFixedCostExcludeModal()}
      {renderFixedCostPrefModal()}
    </View>
  );
};

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.Background,
  },
  scrollContent: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.xxl,
    paddingBottom: Spacing.xl,
  },

  // Header
  headerTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: Colors.Text,
    marginBottom: Spacing.lg,
  },

  // Profile
  profileCard: {
    marginBottom: Spacing.lg,
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  profileAvatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: Colors.Primary,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: Spacing.md,
  },
  profileAvatarText: {
    fontSize: 24,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  profileInfo: {
    flex: 1,
  },
  profileName: {
    fontSize: 20,
    fontWeight: '700',
    color: Colors.Text,
    marginBottom: 2,
  },
  profileEmail: {
    fontSize: 13,
    color: Colors.TextMuted,
  },
  profileEditBtn: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.sm,
    backgroundColor: Colors.Surface,
    borderWidth: 1,
    borderColor: Colors.CardBorder,
  },
  profileEditText: {
    fontSize: 13,
    color: Colors.Primary,
    fontWeight: '600',
  },

  // Section
  sectionHeader: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.TextMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: Spacing.sm,
    marginTop: Spacing.sm,
    paddingLeft: Spacing.xs,
  },
  sectionCard: {
    marginBottom: Spacing.md,
    paddingVertical: Spacing.xs,
    paddingHorizontal: Spacing.md,
  },

  // Settings Row
  settingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: Spacing.md,
  },
  rowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  rowIcon: {
    marginRight: Spacing.md,
    width: 24,
    textAlign: 'center',
  },
  rowTextContainer: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.Text,
    marginBottom: 1,
  },
  rowSubtitle: {
    fontSize: 12,
    color: Colors.TextMuted,
    marginTop: 2,
  },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  rowValue: {
    fontSize: 13,
    color: Colors.TextSecondary,
  },
  rowArrow: {
    marginLeft: 4,
  },

  // Badge
  badge: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: 3,
    borderRadius: BorderRadius.sm,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
  },

  // Separator
  separator: {
    height: 1,
    backgroundColor: Colors.Divider,
    marginLeft: 40,
  },

  // Version
  versionContainer: {
    alignItems: 'center',
    marginTop: Spacing.xl,
    paddingVertical: Spacing.lg,
  },
  versionText: {
    fontSize: 13,
    color: Colors.TextMuted,
    marginBottom: Spacing.xs,
  },
  versionSubText: {
    fontSize: 12,
    color: Colors.TextMuted,
  },

  // ─── 모달 공통 스타일 ──────────────────────────────────────────────────
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
  },
  modalContainer: {
    width: '100%',
    backgroundColor: Colors.Surface,
    borderRadius: 16,
    padding: 20,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.Text,
    marginBottom: Spacing.md,
  },
  modalInput: {
    borderWidth: 1,
    borderColor: Colors.CardBorder,
    borderRadius: 10,
    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
    fontSize: 15,
    color: Colors.Text,
    backgroundColor: Colors.Background,
    marginBottom: Spacing.md,
  },
  modalButtonRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: Spacing.sm,
  },
  modalCancelBtn: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: Colors.Background,
  },
  modalCancelText: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.TextSecondary,
  },
  modalConfirmBtn: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: Colors.Primary,
  },
  modalConfirmText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#FFFFFF',
  },

  // ─── 카테고리 모달 스타일 ──────────────────────────────────────────────
  categoryModalContainer: {
    height: '75%',
    padding: 0,
    paddingTop: 16,
    paddingBottom: 16,
    overflow: 'hidden',
  },
  categoryModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.md,
    paddingHorizontal: 16,
  },
  categoryList: {
    marginBottom: Spacing.md,
  },
  categorySectionTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.TextMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: Spacing.sm,
    paddingLeft: 4,
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: Colors.Divider,
  },
  categoryRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  categoryIcon: {
    marginRight: Spacing.sm,
    width: 24,
    textAlign: 'center',
  },
  categoryName: {
    fontSize: 15,
    color: Colors.Text,
    fontWeight: '500',
  },
  categoryDeleteBtn: {
    padding: Spacing.sm,
  },
  categoryEmpty: {
    fontSize: 13,
    color: Colors.TextMuted,
    textAlign: 'center',
    paddingVertical: Spacing.md,
  },
  addCategoryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.Primary,
    borderRadius: 10,
    paddingVertical: 12,
    gap: Spacing.sm,
  },
  addCategoryBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#FFFFFF',
  },

  // ─── 타입 선택 스타일 ──────────────────────────────────────────────────
  typeSelector: {
    flexDirection: 'row',
    marginBottom: Spacing.md,
    gap: Spacing.sm,
  },
  typeSelectorBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.CardBorder,
    alignItems: 'center',
    backgroundColor: Colors.Background,
  },
  typeSelectorBtnActive: {
    borderColor: Colors.Primary,
    backgroundColor: `${Colors.Primary}15`,
  },
  typeSelectorText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.TextSecondary,
  },
  typeSelectorTextActive: {
    color: Colors.Primary,
  },

  // ─── 아바타 선택 스타일 ────────────────────────────────────────────────
  avatarSectionTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.TextMuted,
    marginBottom: Spacing.sm,
    paddingLeft: 2,
  },
  avatarGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: Spacing.md,
    justifyContent: 'center',
  },
  avatarOption: {
    width: 56,
    height: 56,
    borderRadius: 28,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: Colors.Background,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  avatarOptionSelected: {
    borderColor: Colors.Primary,
    backgroundColor: `${Colors.Primary}15`,
  },
  avatarEmoji: {
    fontSize: 28,
  },

  // ─── 공동 통장 은행 모달 스타일 ─────────────────────────────────────────
  bankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: Colors.Divider,
  },
});

export default SettingsScreen;
