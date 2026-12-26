# 어젯밤의 다리 — LAST NIGHT'S BRIDGE

3D 1인칭 심리 공포·미스터리 게임.

> **플레이 링크 (GitHub Pages):** https://1dkstjdgk-hash.github.io/mystery/

## 주요 특징
- **꿈 → 현실 패치**: 악몽에서 당한 죽음과 붕괴가 현실 세계에 영구적으로 덧씌워집니다.
- **신체 부위 강탈 & 감각 하이재킹**: 귀·오른쪽 눈·손전등·다리·팔을 빼앗길수록 내 감각은 결손되고, 빼앗긴 감각은 미지의 존재에게 흡수됩니다.
- **시야 잭 (`Q` 감각 동조) & 쌍방향 역감지**: `Q`를 길게 눌러 눈을 깜빡이며 존재의 시야·청각을 엿볼 수 있지만, 너무 오래 동조하면 저쪽이 내 시선을 역감지합니다.
- **심리스 진행 & 자동 저장**: 챕터 구분 없이 하나의 긴 호흡으로 이어지며, 구역과 사건마다 자동으로 진행 상태가 저장됩니다.

## 조작법
- `WASD` 이동 · `Shift` 달리기 · `C` 웅크리기 켜기/끄기(은신)
- `E` 상호작용 / 사물함 숨기 · `F` 손전등
- `Q` (길게 누르기) 빼앗긴 감각 동조 (시야 잭)
- `Tab` / `J` 수사 수첩 · `Esc` 일시정지 및 설정

## 로컬 실행
```bash
npm install
npm run dev
```

## 에셋 출처
- 캐릭터 기본 인체: Blender Studio [Human Base Meshes](https://download.blender.org/demo/asset-bundles/human-base-meshes/) (CC0). 제작 방법은 `tools/characters/README.md`.
- 효과음 일부: ["Oculus Audio Pack 01"](https://developers.meta.com/vr/downloads/package/oculus-audio-pack-1/) by Oculus VR, LLC, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). 자르고, 섞고, 음색을 바꿔 사용했습니다.
- 그 밖의 녹음 효과음: Kenney, rubberduck, Red Eclipse 등 CC0 음원 모음. 파일별 출처와 제작 방법은 `tools/audio/README.md`.
