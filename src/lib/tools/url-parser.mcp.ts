import { defineMcpTool } from '../webmcp/define-tool.ts';
import {
	describeLocalTool,
	limitOutput,
	shortenError,
} from '../webmcp/text-tool.ts';
import { MAX_URL_LENGTH, parseUrl } from './url-parser.ts';

interface UrlParserInput {
	url: string;
}

interface UrlParserOutput {
	protocol: string;
	host: string;
	hostname: string;
	port: string;
	pathname: string;
	hash: string;
	hasCredentials: boolean;
	params: { key: string; value: string; decoded: boolean }[];
	warnings: string[];
}

export const urlParserMcpTool = defineMcpTool<UrlParserInput, UrlParserOutput>({
	toolId: 'url-parser',
	name: 'parse_url',
	description: describeLocalTool(
		'Split an http(s) URL into protocol, host, port, path, hash and decoded query parameters (in order, duplicates kept). The URL is only parsed as text and is never accessed.',
		'http(s) のURLを、プロトコル・ホスト・ポート・パス・ハッシュと、デコードしたクエリパラメータ（順序と重複を保持）に分解する。URLは文字列として解析するだけで、アクセスはしない。',
	),
	params: {
		url: {
			type: 'string',
			maxLength: MAX_URL_LENGTH,
			description:
				'Absolute URL starting with http:// or https:// / http:// または https:// で始まる絶対URL',
		},
	},
	returns: {
		protocol: { type: 'string', description: 'e.g. "https:" / プロトコル' },
		host: {
			type: 'string',
			description: 'Host with port / ホスト（ポート付き）',
		},
		hostname: { type: 'string', description: 'Host name / ホスト名' },
		port: {
			type: 'string',
			description: 'Port ("" when default) / ポート（既定のときは空文字）',
		},
		pathname: { type: 'string', description: 'Path / パス' },
		hash: {
			type: 'string',
			description: 'Fragment including "#" / ハッシュ（# を含む）',
		},
		hasCredentials: {
			type: 'boolean',
			description:
				'True when the URL contains a user name or password / URLにユーザー名・パスワードが含まれる場合は true',
		},
		params: {
			type: 'array',
			description:
				'Query parameters as {key, value, decoded}. decoded is false when the key or value has invalid percent-encoding and is returned as written / クエリパラメータ（key・value・decoded）。不正なパーセント表記でデコードできないものは decoded が false で、元の表記のまま返す',
		},
		warnings: { type: 'array', description: 'Warnings / 注意書き' },
	},
	annotations: { readOnlyHint: true, untrustedContentHint: true },
	handler(input) {
		const result = parseUrl(input.url);
		// 対象外のスキームではエラー文にスキーム（入力のほぼ全体になりうる）が入る
		if (!result.ok) throw new Error(shortenError(result.error));
		const { value } = result;
		return limitOutput({
			protocol: value.protocol,
			host: value.host,
			hostname: value.hostname,
			port: value.port,
			pathname: value.pathname,
			hash: value.hash,
			hasCredentials: value.hasCredentials,
			params: value.params.map((row) => ({
				key: row.key,
				value: row.value,
				decoded: row.rawKey === undefined && row.rawValue === undefined,
			})),
			warnings: value.warnings,
		});
	},
});
