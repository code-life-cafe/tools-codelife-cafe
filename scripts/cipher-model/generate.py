"""「まとめて解読」で使う、かな・英字の2文字連接の表を作る（#1184）。

出力: src/lib/tools/cipher-language-model.ts
材料: このサイトの紹介文（src/content/）、同じフォルダの ja.txt（自作の例文）と
      words.txt・words-en.txt（自分で選んだ基本語）、
      en.txt（著作権の切れた英文学の冒頭と自作の例文）。外部の文章データは使わない。
実行: python3 -m venv /tmp/v && /tmp/v/bin/pip install janome==0.6.1
      /tmp/v/bin/python scripts/cipher-model/generate.py
ふだんのビルドでは動かさない。表を作り直すときだけ使う。
"""

import glob
import math
import re
from collections import Counter
from pathlib import Path

from janome.tokenizer import Tokenizer

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent

# 先頭の「|」は文の端。小書きは「っゃゅょ」だけを区別し、ほかは大きいかなにそろえる。
# モールスなどから戻した文には小書きがないので、大きいかなに置きかえた文も学習に入れる
KANA = (
    "|あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん"
    "がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽゔーっゃゅょ"
)
LATIN = "|abcdefghijklmnopqrstuvwxyz"
SMALL = str.maketrans("ぁぃぅぇぉゎゕゖ", "あいうえおわかけ")
FLAT = str.maketrans("っゃゅょ", "つやゆよ")
# サイトの紹介文は道具の説明に偏るので、日常の例文を重くする
OWN_WEIGHT = 12
SMOOTHING = 12
STEP = 0.15
FIRST = 35  # '#'

tokenizer = Tokenizer()


def to_kana_runs(text: str) -> list[str]:
    out = []
    for token in tokenizer.tokenize(text):
        reading = token.surface if token.reading == "*" else token.reading
        out.append(reading if re.fullmatch("[ぁ-ゖァ-ヶー]+", reading) else "|")
    joined = "".join(
        chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in "".join(out)
    )
    runs = [r for r in joined.translate(SMALL).split("|") if len(r) > 1]
    return runs + [r.translate(FLAT) for r in runs]


def table(alphabet: str, sources: list[tuple[list[str], float]]) -> str:
    pairs: Counter = Counter()
    singles: Counter = Counter({c: 0.5 for c in alphabet})
    for runs, weight in sources:
        for run in runs:
            chars = "|" + "".join(c for c in run if c in alphabet) + "|"
            for a, b in zip(chars, chars[1:]):
                pairs[a, b] += weight
                singles[b] += weight
    total = sum(singles.values())
    encoded = ""
    for a in alphabet:
        row = sum(pairs[a, b] for b in alphabet)
        for b in alphabet:
            p = (pairs[a, b] + SMOOTHING * singles[b] / total) / (row + SMOOTHING)
            encoded += chr(FIRST + min(85, round(-math.log(p) / STEP)))
    return encoded


def main() -> None:
    site = "\n".join(
        Path(f).read_text()
        for f in sorted(glob.glob(str(ROOT / "src/content/**/*.md"), recursive=True))
        if "cipher" not in f
    )
    kana = table(
        KANA,
        [
            (to_kana_runs(site), 1),
            (to_kana_runs((HERE / "ja.txt").read_text()), OWN_WEIGHT),
        ],
    )
    # 2文字の語は偶然でも現れやすいので載せない
    basic = sorted(
        {
            w.translate(SMALL).translate(FLAT)
            for w in (HERE / "words.txt").read_text().split()
            if len(w) > 2
        }
    )
    basic_en = sorted(
        {w for w in (HERE / "words-en.txt").read_text().split() if len(w) > 2}
    )
    words = re.findall("[a-z]+", (HERE / "en.txt").read_text().lower())
    latin = table(LATIN, [(words, 1)])
    quote = lambda s: "'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'"
    (ROOT / "src/lib/tools/cipher-language-model.ts").write_text(
        "// scripts/cipher-model/generate.py が作るファイル。手で直さない（#1184）。\n"
        "// 表の (i * 文字数 + j) 文字目が「i 番目の文字の次に j 番目の文字が来る」出にくさ\n"
        "// （自然対数の確率の符号を変えた値 ÷ MODEL_STEP + MODEL_FIRST）を表す。\n\n"
        f"export const MODEL_STEP = {STEP};\n"
        f"export const MODEL_FIRST = {FIRST};\n\n"
        "/** 先頭の「|」は文・語の端。小書きは「っゃゅょ」だけを区別する */\n"
        f"export const KANA_ALPHABET =\n\t'{KANA}';\n"
        f"export const LATIN_ALPHABET = '{LATIN}';\n\n"
        f"export const KANA_TABLE =\n\t{quote(kana)};\n"
        f"export const LATIN_TABLE =\n\t{quote(latin)};\n\n"
        "/** よく使う語（3文字以上。小書きは大きいかな） */\n"
        f"export const KANA_WORDS =\n\t{quote(' '.join(basic))};\n"
        f"export const LATIN_WORDS =\n\t{quote(' '.join(basic_en))};\n"
    )


if __name__ == "__main__":
    main()
