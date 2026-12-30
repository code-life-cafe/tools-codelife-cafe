import { execRegexSync, REGEX_WORKER_READY } from './regex-tester';

type WorkerInput = {
	pattern: string;
	flags: string;
	text: string;
	replacement?: string;
};

self.onmessage = (event: MessageEvent<WorkerInput>) => {
	const { pattern, flags, text, replacement } = event.data;
	const result = execRegexSync(pattern, flags, text, replacement);
	self.postMessage(result);
};

// 画面側は、この合図を受けてから入力を渡し、時間を数え始める
self.postMessage(REGEX_WORKER_READY);
