// scripts/generate-hanko-fonts.mjs が作るファイル。手で変えない。
// ファイル名に中身のハッシュが入るので、URL が同じなら中身も同じ。

export const HANKO_FONT_BASE_PATH = '/data/hanko/';

export const HANKO_FONT_FILES = {
	'zen-antique': {
		basic: {
			file: 'zen-antique-basic.53912de1bf.json',
			bytes: 4917085,
			count: 3499,
		},
		extra: {
			file: 'zen-antique-extra.2999aa6fdb.json',
			bytes: 6769639,
			count: 3683,
		},
	},
	'yuji-syuku': {
		basic: {
			file: 'yuji-syuku-basic.138289845b.json',
			bytes: 6327967,
			count: 3468,
		},
		extra: {
			file: 'yuji-syuku-extra.bc29cc5b5f.json',
			bytes: 8670442,
			count: 3812,
		},
	},
	'shippori-antique': {
		basic: {
			file: 'shippori-antique-basic.ba8c2a08bb.json',
			bytes: 3048792,
			count: 3442,
		},
		extra: {
			file: 'shippori-antique-extra.da369f6ae8.json',
			bytes: 4216761,
			count: 3807,
		},
	},
} as const;
