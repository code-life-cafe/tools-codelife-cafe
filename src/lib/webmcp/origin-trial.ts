/**
 * Chrome の WebMCP Origin Trial トークン（Issue #918）。
 *
 * Chrome では WebMCP（document.modelContext）は Origin Trial かテスト用フラグでしか公開されない。
 * このトークンを全ページの <meta http-equiv="origin-trial"> で配り、フラグなしの Chrome や
 * ブラウザ内エージェントからもツールを登録できるようにする。
 *
 * - 登録: 2026-12-20 marumo（Chrome Origin Trials、origin https://tools.codelife.cafe:443、
 *   サブドメイン・サードパーティなし）。トークンはページに公開する値で、秘密情報ではない。
 * - 期限: 2027-05-25 00:00 UTC（expiry 1811203200）。期限が来たら再登録して差し替える。
 * - トークンのペイロードは tests/unit/webmcp-origin-trial.test.ts で origin・feature を検査する。
 */
export const WEBMCP_ORIGIN_TRIAL_TOKEN =
	'AmUhchCp/INprifcw/p8+cFyehfnEvCrfJ2IeE0HPvnWhmg7XpnYovYPTtnGvNWma3W41lyQqRs+qK4HSuC5uQ4AAABTeyJvcmlnaW4iOiJodHRwczovL3Rvb2xzLmNvZGVsaWZlLmNhZmU6NDQzIiwiZmVhdHVyZSI6IldlYk1DUCIsImV4cGlyeSI6MTgxMTIwMzIwMH0=';
