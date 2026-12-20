import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WEBMCP_ORIGIN_TRIAL_TOKEN } from '../../src/lib/webmcp/origin-trial.ts';

// Origin Trial トークンは「バージョン(1バイト) + 署名(64バイト) + ペイロード長(4バイト・big-endian)
// + JSONペイロード」を base64 にしたもの。長さフィールドどおりに JSON を取り出して、
// 本番オリジン・WebMCP 用であることを確かめる（期限切れはここでは落とさない）。
// 署名に '{' が含まれても誤らないよう、'{' の探索ではなく固定オフセットで切り出す。
const VERSION_BYTES = 1;
const SIGNATURE_BYTES = 64;
const LENGTH_BYTES = 4;
const PAYLOAD_OFFSET = VERSION_BYTES + SIGNATURE_BYTES + LENGTH_BYTES;

function decodePayload(token: string): Record<string, unknown> {
	assert.match(
		token,
		/^[A-Za-z0-9+/]+={0,2}$/,
		'トークンがbase64以外の文字を含む',
	);
	assert.equal(token.length % 4, 0, 'トークンのbase64長が4の倍数でない');
	const buf = Buffer.from(token, 'base64');
	assert.ok(buf.length > PAYLOAD_OFFSET, 'トークンが短すぎる');
	assert.ok([2, 3].includes(buf[0]), `未知のトークンバージョン: ${buf[0]}`);
	const length = buf.readUInt32BE(VERSION_BYTES + SIGNATURE_BYTES);
	assert.equal(
		buf.length,
		PAYLOAD_OFFSET + length,
		'ペイロード長フィールドと実際の長さが一致しない',
	);
	return JSON.parse(buf.subarray(PAYLOAD_OFFSET).toString('utf8')) as Record<
		string,
		unknown
	>;
}

test('WebMCP Origin Trialトークンが本番オリジン・WebMCP機能・サブドメインなしで発行されている', () => {
	const payload = decodePayload(WEBMCP_ORIGIN_TRIAL_TOKEN);
	assert.equal(payload.origin, 'https://tools.codelife.cafe:443');
	assert.equal(payload.feature, 'WebMCP');
	assert.equal(payload.isSubdomain, undefined);
	assert.equal(payload.isThirdParty, undefined);
	assert.equal(typeof payload.expiry, 'number');
});
