import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WEBMCP_ORIGIN_TRIAL_TOKEN } from '../../src/lib/webmcp/origin-trial.ts';

// Origin Trial トークンは「署名(64バイト) + バージョン等 + JSONペイロード」を base64 にしたもの。
// 末尾の JSON を取り出して、本番オリジン・WebMCP 用であることを確かめる（期限切れはここでは落とさない）。
function decodePayload(token: string): Record<string, unknown> {
	const raw = Buffer.from(token, 'base64').toString('latin1');
	const start = raw.indexOf('{');
	assert.ok(start >= 0, 'トークンにJSONペイロードがない');
	return JSON.parse(raw.slice(start)) as Record<string, unknown>;
}

test('WebMCP Origin Trialトークンが本番オリジン・WebMCP機能・サブドメインなしで発行されている', () => {
	const payload = decodePayload(WEBMCP_ORIGIN_TRIAL_TOKEN);
	assert.equal(payload.origin, 'https://tools.codelife.cafe:443');
	assert.equal(payload.feature, 'WebMCP');
	assert.equal(payload.isSubdomain, undefined);
	assert.equal(payload.isThirdParty, undefined);
	assert.equal(typeof payload.expiry, 'number');
});
