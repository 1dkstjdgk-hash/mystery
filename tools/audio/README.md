# 효과음 만들기

게임의 녹음 효과음(`public/assets/audio/*.mp3`)과 목록(`src/soundBank.ts`)은 이 폴더의 스크립트가 만든다. `.wav`는 예전부터 있던 소리다.

```bash
pip install numpy scipy soundfile
python tools/audio/fetch_sources.py SOURCE_DIR
python tools/audio/build_sounds.py SOURCE_DIR public/assets/audio src/soundBank.ts
```

- 소리마다 자르기, 음색, 섞기, 음량이 `build_sounds.py`에 한 줄씩 있다. `shot`은 한 번 나는 소리(여러 벌이면 게임이 번갈아 재생), `loop`은 이어지는 소리다.
- 언제 어떤 배경음과 음악이 나는지는 `src/soundscape.ts`, 방향과 벽 너머 먹먹함은 `src/audio.ts`에 있다.

## 출처

파일별 주소는 `sources.txt`에 있다.

| 폴더 | 출처 | 라이선스 |
|---|---|---|
| `meta/` | "Oculus Audio Pack 01" by Oculus VR, LLC ([facebookincubator/Meta-open-sound](https://github.com/facebookincubator/Meta-open-sound)) | CC BY 4.0, 출처 표기 필요 |
| `cc0/` | Kenney, rubberduck, Red Eclipse 등 ([Robj1925/free-sfx-library](https://github.com/Robj1925/free-sfx-library)) | CC0 |
