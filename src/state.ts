import { normalizeSave } from './progress';
import {
  BodyPartId,
  BodyPartMeta,
  ChapterId,
  ClueEntry,
  GameSaveState,
  RealityPatchId,
  RealityPatchMeta,
} from './types';

export const BODY_PART_ORDER: BodyPartId[] = [
  'eye',
  'flashlight',
  'leg',
  'ear',
  'arm',
];

export const BODY_PARTS: Record<BodyPartId, BodyPartMeta> = {
  ear: {
    id: 'ear',
    nameKo: '귀 (청각)',
    playerPenaltyKo:
      '세상의 소리가 먹먹하게 잠기고 내 심장 소리만 남았다. 내가 낸 소리는 저쪽의 귀를 타고 한 박자 늦게 메아리쳐 돌아온다.',
    entityGainKo:
      '저것이 내 귀로 숨소리와 발소리를 듣고 있다. 조용히 집중하면 저쪽의 청각이 어렴풋이 겹쳐진다.',
    cryAudio: 'cry_ear',
    modelFile: 'ear',
  },
  eye: {
    id: 'eye',
    nameKo: '오른쪽 눈 (시각)',
    playerPenaltyKo:
      '내 오른쪽 시야가 비어 버린 자리에, 저것이 지금 바라보는 어둠이 스며든다.',
    entityGainKo:
      '저것이 내 눈으로 복도를 훑고 있다. 숨을 죽이고 집중할수록 저쪽의 시야가 또렷해지지만… 너무 오래 들여다보면 시선이 맞닿는다.',
    cryAudio: 'cry_eye',
    modelFile: 'eyeball',
  },
  flashlight: {
    id: 'flashlight',
    nameKo: '손전등 (빛)',
    playerPenaltyKo:
      '내 손엔 희미하게 깜빡이는 부서진 손잡이만 남았다.',
    entityGainKo:
      '저것이 내 손전등을 들고 내 자세 그대로 어둠을 비춘다. 평소엔 보이지 않던 벽면의 진실이 그 불빛 아래서만 드러난다.',
    cryAudio: 'light_die',
    modelFile: 'lantern',
  },
  leg: {
    id: 'leg',
    nameKo: '다리 (기동력)',
    playerPenaltyKo:
      '오른쪽 다리에 힘이 빠지며 발걸음이 무겁게 절뚝인다.',
    entityGainKo:
      '저것의 뚝뚝 끊기던 걸음이 사라지고, 원래 내 것이었던 자연스러운 보폭으로 다가온다.',
    cryAudio: 'cry_leg',
    modelFile: 'foot',
  },
  arm: {
    id: 'arm',
    nameKo: '왼팔 (조작력)',
    playerPenaltyKo:
      '왼팔 소매가 텅 비어 오른손 하나로 문과 장치를 버겁게 다뤄야 한다.',
    entityGainKo:
      '저것의 손짓이 차분하고 정교해졌다. 더 먼 거리에서도 문고리와 나를 조용히 붙잡는다.',
    cryAudio: 'cry_arm',
    modelFile: 'arm',
  },
};

export const REALITY_PATCHES: Record<RealityPatchId, RealityPatchMeta> = {
  ch1_bridge_cut: {
    id: 'ch1_bridge_cut',
    chapter: 1,
    titleKo: '끊어진 흔들다리',
    dreamEventKo: '꿈속에서 다리를 건너다 밧줄이 끊어지며 협곡 아래로 추락했다.',
    realityEffectKo:
      '현실의 흔들다리도 안쪽에서 칼로 잘린 채 붕괴되어 있다. 배수로나 지하 연결통로로 우회해야 한다.',
  },
  ch2_hall_flooded: {
    id: 'ch2_hall_flooded',
    chapter: 2,
    titleKo: '침수된 동관 주복도',
    dreamEventKo: '동관 수치료실 악몽에서 검푸른 물과 전류에 휩쓸렸다.',
    realityEffectKo:
      '현실의 동관 주복도가 고압수로 침수되어 막혀 있다. 옆 격리실을 돌아 차단기 3개를 내려야 한다.',
  },
  ch3_elevator_wrecked: {
    id: 'ch3_elevator_wrecked',
    chapter: 3,
    titleKo: '추락한 화물 승강기',
    dreamEventKo: '지하에서 승강기를 타려다 케이블이 끊어져 추락했다.',
    realityEffectKo:
      '현실의 승강기가 박살 나 통로가 막히고, 대신 냉동 영안실과 거울 복도가 열렸다.',
  },
  ch4_gate_sealed: {
    id: 'ch4_gate_sealed',
    chapter: 4,
    titleKo: '봉쇄된 병원 정문',
    dreamEventKo: '폭풍우 속 정문으로 도망치려다 철문이 무너져 짓눌렸다.',
    realityEffectKo:
      '현실의 정문이 녹슨 쇠사슬로 영구 봉쇄되었다. 안개 낀 정원에서 내 정체성의 파편 3개를 모아야 한다.',
  },
  ch5_bridge_fractured: {
    id: 'ch5_bridge_fractured',
    chapter: 5,
    titleKo: '어젯밤의 경계 붕괴',
    dreamEventKo: '꿈과 현실, 그리고 나와 존재의 경계가 마침내 무너졌다.',
    realityEffectKo:
      '지금까지 빼앗긴 감각을 모두 품은 존재가 폭풍 속 다리 위에서 기다리고 있다.',
  },
};

export const CLUE_CATALOG: Record<string, ClueEntry> = {
  nurse_log: {
    id: 'nurse_log',
    chapter: 1,
    title: '간호 일지 — 308호 단독 입원 기록',
    body: '308호 병실에는 침대가 두 개 놓여 있지만, 실제 입원 환자는 308호 한 명뿐이다.\n\n환자는 밤마다 옆 빈 침대를 바라보며 “그 사람이 다리를 건너지 말라고 했다”고 중얼거린다.\n\n하지만 307호 차트는 존재하지 않는다.',
  },
  blood_code: {
    id: 'blood_code',
    chapter: 1,
    title: '기록실 벽의 핏빛 날짜',
    body: '꿈속 기록실 벽에 피로 적혀 있던 4자리 날짜. 현실에서는 누군가 손톱으로 긁어 지워놓았다. 긁어낸 손톱 자국의 크기가… 내 손과 똑같다.',
  },
  corpse_note: {
    id: 'corpse_note',
    chapter: 1,
    title: '배수로 속 빈 환자복과 내 필체의 쪽지',
    body: '배수로에 웅크리고 있던 노란 환자복은 안이 텅 비어 있었다.\n\n주머니 속 젖은 쪽지에는 틀림없는 내 글씨체로 이렇게 적혀 있다.\n“거울을 보지 마. 저건 괴물이 아니야. 네가 돌아가기 싫어서 버려둔 쪽이야.”',
  },
  newspaper: {
    id: 'newspaper',
    chapter: 1,
    title: '찢겨진 신문 조각 — 다리 추락 사고',
    body: '요양병원 뒤편 흔들다리에서 308호 환자가 추락해 중태에 빠졌다.\n\n구조 당시 환자는 의식 불명 상태로 “아직 깨어나기 싫어요… 꿈에서 다리가 끊어졌어요”라고 중얼거렸다고 한다.',
  },
  echo_memo: {
    id: 'echo_memo',
    chapter: 2,
    title: '304호 거울 앞 메모 — 메아리',
    body: '“귀를 빼앗겼을 때 알았다. 내가 낸 발소리가 저쪽의 귀를 통해 늦게 들려온다.\n\n그런데 소리가 겹쳐질수록 무서운 게 아니라… 이상하게 익숙하다. 저 걸음걸이는 원래 내 것이었다.”',
  },
  mirror_chart: {
    id: 'mirror_chart',
    chapter: 2,
    title: '의무 기록 — 해리성 혼수(Coma) 소견',
    body: '308호 환자는 추락 직후 깊은 혼수상태에 빠졌다. 뇌파는 깨어나려는 의지(현실 자아)와, 죄책감 속에 숨으려는 방어 기억(꿈의 껍질)으로 완전히 분열되어 있다.\n\n감각이 하나씩 돌아올 때마다, 깨어나려는 쪽이 점점 완전한 인간의 형태를 되찾는다.',
  },
  morgue_evidence: {
    id: 'morgue_evidence',
    chapter: 3,
    title: '영안실 냉동고 기록 — 비어 있는 보관함',
    body: '보관함 안에는 시신이 없다. 대신 깨진 손거울과 308호 팔찌, 그리고 얼어붙은 메모 한 장뿐.\n\n“네 눈으로 나를 봐. 지금 떨고 있는 건 내가 아니라, 껍질에 매달린 너야.”',
  },
  vault_truth: {
    id: 'vault_truth',
    chapter: 3,
    title: '증거보관실 거울 뒤 메모 — 0307',
    body: '03:07은 다리에서 떨어진 시각이다.\n\n308호 침대에서 몇 번이고 깨어났지만, 사실 그 침대는 아직 한 번도 깨어난 적 없는 혼수 병상이다. 저쪽이 내 감각을 빼앗는 게 아니라… 되찾아가고 있다.',
  },
  relic_tag: {
    id: 'relic_tag',
    chapter: 4,
    title: '정체성 파편 I — 308호 환자 팔찌',
    body: '경비초소 책상 위에서 발견한 젖은 환자 팔찌. 이름은 지워졌지만, 손목 둘레와 긁힌 자국이 내 손목과 완벽히 일치한다.',
  },
  relic_confession: {
    id: 'relic_confession',
    chapter: 4,
    title: '정체성 파편 II — 내 필체로 적힌 유서',
    body: '온실 상자 안에 접혀 있던 종이. 내 필체로 적혀 있다.\n\n“현실로 돌아가면 혼자 남겨진다. 차라리 어젯밤 다리 위에 영원히 남아 있고 싶다. 나를 깨우러 오는 나 자신을 막아야 한다.”',
  },
  relic_map: {
    id: 'relic_map',
    chapter: 4,
    title: '정체성 파편 III — 부서진 거울 조각',
    body: '종탑 꼭대기에서 찾은 거울 조각. 안쪽을 들여다보자 내 얼굴 대신, 내 손전등을 들고 차분히 다리 쪽으로 걸어가는 ‘완전한 나’의 뒷모습이 비친다.',
  },
};

const SAVE_KEY = 'last_night_bridge_3d_save_v2';

function preserveCorruptSave(raw: string): void {
  const backup = SAVE_KEY + '_corrupt';
  for (let index = 0; ; index++) {
    const key = index === 0 ? backup : backup + '_' + index;
    const previous = localStorage.getItem(key);
    if (previous === raw) return;
    if (previous === null) {
      localStorage.setItem(key, raw);
      return;
    }
  }
}

export class GameStateManager {
  public data: GameSaveState;
  private backupPending = false;

  constructor() {
    this.data = this.createFresh();
  }

  public createFresh(): GameSaveState {
    const mm = 10 + Math.floor(Math.random() * 3);
    const dd = 11 + Math.floor(Math.random() * 18);
    const code = `${String(mm).padStart(2, '0')}${String(dd).padStart(2, '0')}`;
    return {
      version: 3,
      layer: 'dream',
      code,
      morgueCode: '0307',
      chapter: 1,
      maxChapterUnlocked: 1,
      wakes: 0,
      stolenParts: [],
      reclaimedParts: [],
      realityPatches: [],
      clues: [],
      zoneFlags: {},
      openDoors: [],
      chapter1Route: '',
      endingReached: [],
    };
  }

  public hasSave(): boolean {
    try {
      return localStorage.getItem(SAVE_KEY) !== null;
    } catch {
      return false;
    }
  }

  public save(): boolean {
    if (this.backupPending) return false;
    try {
      const save = normalizeSave(this.data);
      if (!save) return false;
      localStorage.setItem(SAVE_KEY, JSON.stringify(save));
      return true;
    } catch {
      return false;
    }
  }

  public load(): boolean {
    this.backupPending = true;
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw === null) {
        this.backupPending = false;
        return false;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }
      const save = normalizeSave(parsed);
      if (!save) preserveCorruptSave(raw);
      this.backupPending = false;
      if (!save) return false;
      this.data = save;
      return true;
    } catch {
      return false;
    }
  }

  public resetNew(startChapter: ChapterId = 1): void {
    this.data = this.createFresh();
    this.data.chapter = startChapter;
    this.data.layer = startChapter === 5 ? 'reality' : 'dream';
    this.data.maxChapterUnlocked = Math.max(startChapter, 1) as ChapterId;
    this.save();
  }

  public dateString(): string {
    const mm = parseInt(this.data.code.slice(0, 2), 10);
    const dd = parseInt(this.data.code.slice(2, 4), 10);
    return `${mm}월 ${dd}일`;
  }

  public hasLost(part: BodyPartId): boolean {
    return this.data.stolenParts.includes(part);
  }

  public erosionStage(): number {
    return this.data.stolenParts.length;
  }

  public stealSpecificOrNext(preferred?: BodyPartId): BodyPartId | null {
    if (preferred && !this.data.stolenParts.includes(preferred)) {
      this.data.stolenParts.push(preferred);
      this.save();
      return preferred;
    }
    return this.stealNextBodyPart();
  }

  public stealNextBodyPart(): BodyPartId | null {
    for (const part of BODY_PART_ORDER) {
      if (!this.data.stolenParts.includes(part)) {
        this.data.stolenParts.push(part);
        this.save();
        return part;
      }
    }
    return null;
  }

  public reclaimOneBodyPart(): BodyPartId | null {
    if (this.data.stolenParts.length === 0) return null;
    const part = this.data.stolenParts.pop()!;
    if (!this.data.reclaimedParts.includes(part)) {
      this.data.reclaimedParts.push(part);
    }
    this.save();
    return part;
  }

  public applyRealityPatch(patch: RealityPatchId): boolean {
    if (this.data.realityPatches.includes(patch)) return false;
    this.data.realityPatches.push(patch);
    this.save();
    return true;
  }

  public hasPatch(patch: RealityPatchId): boolean {
    return this.data.realityPatches.includes(patch);
  }

  public addClue(clueId: string): boolean {
    if (this.data.clues.includes(clueId)) return false;
    this.data.clues.push(clueId);
    this.save();
    return true;
  }

  public hasClue(clueId: string): boolean {
    return this.data.clues.includes(clueId);
  }

  public truthScore(): number {
    const keyClues = [
      'nurse_log',
      'corpse_note',
      'newspaper',
      'mirror_chart',
      'morgue_evidence',
      'vault_truth',
      'relic_tag',
      'relic_confession',
      'relic_map',
    ];
    return keyClues.filter((c) => this.data.clues.includes(c)).length;
  }
}
