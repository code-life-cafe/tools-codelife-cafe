import { ChevronDown, Info } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from '@/components/ui/collapsible';
import type { CipherAlgorithm } from '@/lib/cipher';

interface AlgorithmInfoProps {
	algorithm: CipherAlgorithm;
}

const infoContent: Record<CipherAlgorithm, string> = {
	caesar:
		'文字を指定した数だけずらす古典暗号。紀元前1世紀のジュリアス・シーザーが使用したことに由来。英字は大文字・小文字それぞれの26文字、かなは「あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん」の46文字を循環します。カタカナも同じ順序です。濁音・半濁音は基字と濁点・半濁点に分解し、基字をずらした後、結合できる場合は再結合します。小書きかな・長音・漢字・半角カナ・数字・記号はシフトしません。Unicodeの分解・再結合を行うため、表現が正規化される場合があります。',
	rot13:
		'シーザー暗号のシフト数を13に固定した方式。英字のみ対応。2回適用すると元に戻る特性がある。ネタバレ防止などに利用される。',
	reverse:
		'テキストの文字順を逆にする変換です。絵文字やサロゲートペアにも対応。秘密情報の保護には使えません。',
	morse:
		'文字を短点（・）と長点（−）の組み合わせで表現する符号化方式。欧文は国際モールス符号（英字・数字・主要記号）、和文は日本の和文モールス符号（イロハ48字、濁点・半濁点、長音、区切点、段落、括弧、数字）に対応します。和文の濁音・半濁音は「かな＋濁点／半濁点」の2つの符号で表し、小書きのかなは大きいかなと同じ符号になります。同じ符号が欧文と和文で別の文字を表すため、復号するときは符号の種類を選びます。音の再生は、短点1・長点3・符号の間1・文字の間3・語の間7の長さの比で鳴らします。光の点滅も同じ比で、音よりゆっくり送ります。',
	'kana-grid':
		'かなを五十音表の位置で表す方式です。1桁目が行（あ行=1、か行=2 … ら行=9、わ行=0）、2桁目が段（あ段=1 … お段=5）で、「あ」は11、「こ」は25になります。ポケベルの2タッチ入力のかな部分と同じ並びで、濁点は04、半濁点は05を基字の後ろに置きます（「ご」は25 04）。カタカナはひらがなとして、小書きのかな（ゃ・っ など）は大きいかなとして変換します。漢字・英数字・長音・記号は変換しません。謎解き・学習向けで、秘密を守る暗号ではありません。',
	number:
		'文字を並び順の番号に置き換える方式です。英字は A=1 … Z=26（A1Z26 と呼ばれます）、かなは「あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん」の順で あ=1 … ん=46 です。番号は「-」、単語は空白で区切ります。かなの濁点・半濁点は番号の後ろに「゛」「゜」を付けます（「が」は 6゛）。この表し方は本ツールの決まりで、問題によっては別の表し方が使われます。秘密を守る暗号ではありません。',
};

export function AlgorithmInfo({ algorithm }: AlgorithmInfoProps) {
	const [isOpen, setIsOpen] = useState(false);

	return (
		<Collapsible
			open={isOpen}
			onOpenChange={setIsOpen}
			className="w-full rounded-md border bg-card p-4 shadow-sm"
		>
			<div className="flex items-center justify-between">
				<div className="flex items-center gap-2">
					<Info className="h-5 w-5 text-primary" />
					<h2 className="font-medium">このアルゴリズムについて</h2>
				</div>
				<CollapsibleTrigger asChild>
					<Button variant="ghost" size="sm" className="w-9 p-0">
						<ChevronDown
							className={`h-4 w-4 transition-transform duration-200 ${
								isOpen ? 'rotate-180' : ''
							}`}
						/>
						<span className="sr-only">アルゴリズムの説明を開閉</span>
					</Button>
				</CollapsibleTrigger>
			</div>
			<CollapsibleContent className="mt-4 text-sm text-muted-foreground whitespace-pre-wrap leading-relaxed animate-in slide-in-from-top-2 fade-in-0">
				{infoContent[algorithm]}
			</CollapsibleContent>
		</Collapsible>
	);
}
