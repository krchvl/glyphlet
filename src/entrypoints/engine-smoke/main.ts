import BergamotWorker from '@/engine/worker/bergamot-worker?worker';
import { MODEL_FILE_ALIGNMENTS } from '@/engine/protocol';
import type { ModelFileRole, WorkerOutboundMessage } from '@/engine/protocol';

// TODO: Remove this page once EngineHost provides the real engine lifecycle management.

type PendingRequest = {
	resolve: (message: Extract<WorkerOutboundMessage, { type: 'response' }>) => void;
	reject: (error: Error) => void;
};

const logElement = document.querySelector<HTMLPreElement>('#log')!;
const initButton = document.querySelector<HTMLButtonElement>('#init')!;
const modelFilesInput = document.querySelector<HTMLInputElement>('#model-files')!;
const sourceText = document.querySelector<HTMLInputElement>('#source-text')!;
const translateButton = document.querySelector<HTMLButtonElement>('#translate')!;
const disposeButton = document.querySelector<HTMLButtonElement>('#dispose')!;

function log(message: string): void {
	logElement.textContent += `${message}\n`;
}

function enable(element: HTMLButtonElement | HTMLInputElement): void {
	element.disabled = false;
}

const REQUEST_TIMEOUT_MS = 120_000;

let worker: Worker | null = null;
const pending = new Map<string, PendingRequest>();

function getWorker(): Worker {
	if (!worker) {
		worker = new BergamotWorker();
		worker.onerror = (event) => {
			log(`worker error: ${event.message}`);
			for (const [, pendingRequest] of pending) {
				pendingRequest.reject(new Error(`worker error: ${event.message}`));
			}
			pending.clear();
		};
		worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
			const message = event.data;
			if (message.type === 'response') {
				pending.get(message.requestId)?.resolve(message);
				pending.delete(message.requestId);
				return;
			}

			if (message.type === 'event') {
				if (message.event === 'progress') {
					log(
						`progress: ${message.payload.completed}/${message.payload.total} (request ${message.payload.requestId})`,
					);
					return;
				}

				log(
					`state changed: ${message.payload.state}${message.payload.error ? ` — ${message.payload.error.message}` : ''}`,
				);
			}
		};
	}

	return worker;
}

window.addEventListener('error', (event) => {
	log(`page error: ${event.message}`);
});

window.addEventListener('unhandledrejection', (event) => {
	log(`page rejection: ${String(event.reason)}`);
});

function sendRequest(
	type: string,
	requestId: string,
	payload: unknown,
	transfer: Transferable[] = [],
): Promise<Extract<WorkerOutboundMessage, { type: 'response' }>> {
	return new Promise((resolve, reject) => {
		const timeout = setTimeout(() => {
			pending.delete(requestId);
			reject(new Error(`${type} timed out after ${REQUEST_TIMEOUT_MS} ms`));
		}, REQUEST_TIMEOUT_MS);
		pending.set(requestId, {
			resolve: (message) => {
				clearTimeout(timeout);
				resolve(message);
			},
			reject: (error) => {
				clearTimeout(timeout);
				reject(error);
			},
		});
		getWorker().postMessage({ type, requestId, payload }, transfer);
	});
}

function expectSuccess(
	message: Extract<WorkerOutboundMessage, { type: 'response' }>,
	label: string,
): unknown {
	if (!message.result.success) {
		log(`${label} failed: [${message.result.error.code}] ${message.result.error.message}`);
		throw new Error(message.result.error.message);
	}

	return message.result.data;
}

initButton.addEventListener('click', async () => {
	initButton.disabled = true;
	try {
		expectSuccess(await sendRequest('init', 'smoke-init', {}), 'init');
		log('engine initialized');
		enable(modelFilesInput);
	} catch (error) {
		log(`init error: ${error instanceof Error ? error.message : String(error)}`);
		enable(initButton);
	}
});

modelFilesInput.addEventListener('change', async () => {
	const files = [...(modelFilesInput.files ?? [])];
	if (files.length === 0) {
		return;
	}

	const roleByFilename = (filename: string): ModelFileRole | null => {
		if (filename.startsWith('model.')) return 'model';
		if (filename.startsWith('vocab.')) return 'vocab';
		if (filename.startsWith('lex.')) return 'lex';
		return null;
	};

	const modelFiles = [];
	for (const file of files) {
		const role = roleByFilename(file.name);
		if (!role) {
			log(`ignored file ${file.name}: unknown role`);
			continue;
		}

		modelFiles.push({
			role,
			data: await file.arrayBuffer(),
			alignment: MODEL_FILE_ALIGNMENTS[role],
		});
	}

	if (modelFiles.length !== files.length || modelFiles.length === 0) {
		log('not all files were recognized; expected model.*, vocab.*, lex.*');
		return;
	}

	try {
		expectSuccess(
			await sendRequest(
				'loadModel',
				'smoke-load',
				{
					modelId: 'smoke-en-es',
					sourceLanguage: 'en',
					targetLanguage: 'es',
					files: modelFiles,
				},
				modelFiles.map((file) => file.data),
			),
			'loadModel',
		);
		log('model loaded');
		enable(sourceText);
		enable(translateButton);
		enable(disposeButton);
	} catch {
		enable(modelFilesInput);
	}
});

translateButton.addEventListener('click', async () => {
	translateButton.disabled = true;
	const text = sourceText.value.trim();
	if (text.length === 0) {
		translateButton.disabled = false;
		return;
	}

	try {
		const data = expectSuccess(
			await sendRequest('translate', 'smoke-translate', {
				modelIds: ['smoke-en-es'],
				segments: [text],
				options: { html: true, alignment: true },
			}),
			'translate',
		) as { segments: Array<{ index: number; text: string; sentences: unknown[] }> };

		const segment = data.segments[0];
		log(`translated: ${segment?.text ?? '(empty)'}`);
		log(`sentences: ${JSON.stringify(segment?.sentences ?? [])}`);
	} finally {
		translateButton.disabled = false;
	}
});

disposeButton.addEventListener('click', async () => {
	disposeButton.disabled = true;
	try {
		expectSuccess(await sendRequest('dispose', 'smoke-dispose', { reason: 'shutdown' }), 'dispose');
		log('engine disposed');
	} finally {
		enable(initButton);
	}
});

async function runAutostart(modelBaseUrl: string, reportUrl: string | null): Promise<void> {
	try {
		expectSuccess(await sendRequest('init', 'auto-init', {}), 'init');
		log('engine initialized');

		const modelFiles = [];
		for (const [name, role] of [
			['model.enes.intgemm.alphas.bin', 'model'],
			['vocab.enes.spm', 'vocab'],
			['lex.50.50.enes.s2t.bin', 'lex'],
		] as Array<[string, ModelFileRole]>) {
			const response = await fetch(`${modelBaseUrl}/${name}`);
			if (!response.ok) {
				throw new Error(`Failed to fetch ${name}: status ${response.status}`);
			}

			modelFiles.push({
				role,
				alignment: MODEL_FILE_ALIGNMENTS[role],
				data: await response.arrayBuffer(),
			});
		}

		expectSuccess(
			await sendRequest(
				'loadModel',
				'auto-load',
				{
					modelId: 'smoke-en-es',
					sourceLanguage: 'en',
					targetLanguage: 'es',
					files: modelFiles,
				},
				modelFiles.map((file) => file.data),
			),
			'loadModel',
		);
		log('model loaded');

		const autostartText =
			new URLSearchParams(window.location.search).get('text') ?? 'Hello, world!';
		const data = expectSuccess(
			await sendRequest('translate', 'auto-translate', {
				modelIds: ['smoke-en-es'],
				segments: [autostartText],
				options: { html: true, alignment: true },
			}),
			'translate',
		) as { segments: Array<{ index: number; text: string; sentences: unknown[] }> };
		log(`translated: ${data.segments[0]?.text ?? '(empty)'}`);
		log(`sentences: ${JSON.stringify(data.segments[0]?.sentences ?? [])}`);

		expectSuccess(await sendRequest('dispose', 'auto-dispose', { reason: 'shutdown' }), 'dispose');
		log('engine disposed');
	} catch (error) {
		log(`autostart error: ${error instanceof Error ? error.message : String(error)}`);
	} finally {
		if (reportUrl) {
			await fetch(reportUrl, { method: 'POST', body: logElement.textContent }).catch(() => {});
		}
	}
}

enable(initButton);
log('smoke page ready');

const autostartModelUrl = new URLSearchParams(window.location.search).get('autostart');
const autostartReportUrl = new URLSearchParams(window.location.search).get('report');
if (autostartModelUrl) {
	void runAutostart(autostartModelUrl, autostartReportUrl);
}
