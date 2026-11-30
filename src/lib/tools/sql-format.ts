import { format } from 'sql-formatter';
import { compactSql, type SqlFormatOptions } from './sql-formatter.ts';

// sql-formatter（約70KB）に依存する整形本体。画面からは最初の整形時に遅延読み込みする（#749）。
// 設定の検証・圧縮（compactSql）・型は sql-formatter.ts に置き、初期表示ではこちらを読み込まない。
export function formatSql(
	sql: string,
	options: SqlFormatOptions,
): { output: string; error?: string } {
	if (!sql.trim()) return { output: '' };

	if (options.compress) {
		if (options.uppercase) {
			// 大文字化はフォーマッタに任せ、その出力をトークン単位で1行化する。
			try {
				const formatted = format(sql, {
					language: options.dialect,
					keywordCase: 'upper',
				});
				return { output: compactSql(formatted, options.dialect) };
			} catch {
				return { output: compactSql(sql, options.dialect) };
			}
		}
		return { output: compactSql(sql, options.dialect) };
	}

	try {
		const useTabs = options.indent === 'tabs';
		const tabWidth = options.indent === '4spaces' ? 4 : 2;

		const formatted = format(sql, {
			language: options.dialect,
			useTabs,
			tabWidth,
			keywordCase: options.uppercase ? 'upper' : 'preserve',
			linesBetweenQueries: 2,
		});
		return { output: formatted };
	} catch (error: unknown) {
		const msg = error instanceof Error ? error.message : String(error);
		return {
			output: sql,
			error: `SQLの構文エラー:\n${msg}`,
		};
	}
}
