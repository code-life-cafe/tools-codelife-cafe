// 単体実行: node --test tests/unit/image-paste.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	extractPastedImages,
	hasPastedText,
	isTextEntryTarget,
	shouldLeavePasteToTarget,
} from '../../src/lib/image-paste.ts';
import { validateImageFile } from '../../src/lib/tools/image-merge.ts';

// ---------------------------------------------------------------------------
// extractPastedImages / isTextEntryTarget（#790）
// ---------------------------------------------------------------------------

function fakeFile(name: string, type: string): File {
	return new File(['x'], name, { type });
}

function fakeItem(kind: string, type: string, file: File | null) {
	return { kind, type, getAsFile: () => file };
}

test('extractPastedImages: データがなければ空配列', () => {
	assert.deepEqual(extractPastedImages(null), []);
	assert.deepEqual(extractPastedImages(undefined), []);
	assert.deepEqual(extractPastedImages({}), []);
	assert.deepEqual(extractPastedImages({ files: [], items: [] }), []);
});

test('extractPastedImages: files の画像を順序どおりすべて返し、非画像は除く', () => {
	const a = fakeFile('a.png', 'image/png');
	const doc = fakeFile('memo.txt', 'text/plain');
	const b = fakeFile('b.jpg', 'image/jpeg');
	assert.deepEqual(extractPastedImages({ files: [a, doc, b] }), [a, b]);
});

test('extractPastedImages: files に画像があるときは items を重ねて数えない', () => {
	const a = fakeFile('image.png', 'image/png');
	const result = extractPastedImages({
		files: [a],
		items: [fakeItem('file', 'image/png', a)],
	});
	assert.deepEqual(result, [a]);
});

test('extractPastedImages: files が空なら items の画像ファイルを使う', () => {
	const a = fakeFile('image.png', 'image/png');
	const result = extractPastedImages({
		files: [],
		items: [
			fakeItem('string', 'text/plain', null),
			fakeItem('string', 'image/png', null),
			fakeItem('file', 'application/pdf', fakeFile('x.pdf', 'application/pdf')),
			fakeItem('file', 'image/png', a),
			fakeItem('file', 'image/png', null),
		],
	});
	assert.deepEqual(result, [a]);
});

test('extractPastedImages: 文字だけの貼り付けは空配列（既定の貼り付けを邪魔しない）', () => {
	const result = extractPastedImages({
		files: [],
		items: [fakeItem('string', 'text/plain', null)],
	});
	assert.deepEqual(result, []);
});

test('extractPastedImages: 非対応の画像形式も返す（検証は呼び出し側で行いエラー表示する）', () => {
	const bmp = fakeFile('a.bmp', 'image/bmp');
	assert.deepEqual(extractPastedImages({ files: [bmp] }), [bmp]);
	assert.equal(validateImageFile(bmp).ok, false);
});

test('isTextEntryTarget: 文字入力欄だけ true', () => {
	assert.equal(isTextEntryTarget({ tagName: 'TEXTAREA' }), true);
	assert.equal(isTextEntryTarget({ tagName: 'INPUT', type: 'text' }), true);
	assert.equal(isTextEntryTarget({ tagName: 'input', type: 'NUMBER' }), true);
	assert.equal(isTextEntryTarget({ tagName: 'INPUT' }), true);
	assert.equal(
		isTextEntryTarget({ tagName: 'DIV', isContentEditable: true }),
		true,
	);
});

test('isTextEntryTarget: ボタン・スライダー・色・ファイル選択などは false', () => {
	assert.equal(isTextEntryTarget(null), false);
	assert.equal(isTextEntryTarget(undefined), false);
	assert.equal(isTextEntryTarget({}), false);
	assert.equal(isTextEntryTarget({ tagName: 'BUTTON' }), false);
	assert.equal(isTextEntryTarget({ tagName: 'BODY' }), false);
	for (const type of ['range', 'color', 'file', 'checkbox', 'radio']) {
		assert.equal(isTextEntryTarget({ tagName: 'INPUT', type }), false);
	}
});

// ---------------------------------------------------------------------------
// 数値欄での貼り付け（#855）
// ---------------------------------------------------------------------------

function pasteData(text: string | null) {
	return {
		files: [fakeFile('shot.png', 'image/png')],
		getData: (format: string) =>
			format === 'text/plain' && text !== null ? text : '',
	};
}

test('hasPastedText: text/plain が空でなければ true', () => {
	assert.equal(hasPastedText(pasteData('A1')), true);
	assert.equal(hasPastedText(pasteData('')), false);
	assert.equal(hasPastedText(pasteData(null)), false);
	assert.equal(hasPastedText(null), false);
	assert.equal(hasPastedText({}), false);
	assert.equal(
		hasPastedText({
			getData: () => {
				throw new Error('読めない');
			},
		}),
		false,
	);
});

test('shouldLeavePasteToTarget: 入力欄でも、文字のない貼り付けは画像として受ける', () => {
	const number = { tagName: 'INPUT', type: 'number' };
	assert.equal(shouldLeavePasteToTarget(number, pasteData(null)), false);
	assert.equal(shouldLeavePasteToTarget(number, pasteData('')), false);
	assert.equal(
		shouldLeavePasteToTarget({ tagName: 'TEXTAREA' }, pasteData(null)),
		false,
	);
});

test('shouldLeavePasteToTarget: 入力欄への文字を含む貼り付けと contenteditable は既定の動作に任せる', () => {
	assert.equal(
		shouldLeavePasteToTarget(
			{ tagName: 'INPUT', type: 'number' },
			pasteData('12'),
		),
		true,
	);
	assert.equal(
		shouldLeavePasteToTarget({ tagName: 'TEXTAREA' }, pasteData('A1')),
		true,
	);
	assert.equal(
		shouldLeavePasteToTarget(
			{ tagName: 'DIV', isContentEditable: true },
			pasteData(null),
		),
		true,
	);
});

test('shouldLeavePasteToTarget: 入力欄以外は文字があっても任せない（画像として受ける）', () => {
	assert.equal(
		shouldLeavePasteToTarget({ tagName: 'BODY' }, pasteData('A1')),
		false,
	);
	assert.equal(
		shouldLeavePasteToTarget({ tagName: 'BUTTON' }, pasteData('A1')),
		false,
	);
	assert.equal(shouldLeavePasteToTarget(null, pasteData('A1')), false);
});
