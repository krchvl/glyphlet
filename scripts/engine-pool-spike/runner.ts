import BergamotWorker from '@/engine/worker/bergamot-worker?worker';
import { createEngineHost } from '@/engine/host/engine-host';
import type { EngineHost, EngineModelFile } from '@/engine/host/engine-host';
import { createEngineHostPool } from '@/engine/host/engine-host-pool';
import type { EngineLoadModelPayload } from '@/shared/messaging/messages';
import { MODEL_FILE_ALIGNMENTS } from '@/engine/protocol';
import type { ModelFileRole, WorkerOutboundMessage } from '@/engine/protocol';

type PendingRequest = {
	resolve: (message: Extract<WorkerOutboundMessage, { type: 'response' }>) => void;
	reject: (error: Error) => void;
};

type Instance = {
	index: number;
	worker: Worker;
	pending: Map<string, PendingRequest>;
};

type ModelSpec = {
	modelId: string;
	sourceLanguage: string;
	targetLanguage: string;
	files: Array<[string, ModelFileRole]>;
};

type PhaseResult = {
	phase: string;
	ok: boolean;
	error?: string;
	[key: string]: unknown;
};

const MODELS: Record<string, ModelSpec> = {
	'uk-en': {
		modelId: 'uk-en',
		sourceLanguage: 'uk',
		targetLanguage: 'en',
		files: [
			['model.uken.intgemm.alphas.bin', 'model'],
			['lex.50.50.uken.s2t.bin', 'lex'],
			['vocab.uken.spm', 'vocab'],
		],
	},
	'en-es': {
		modelId: 'en-es',
		sourceLanguage: 'en',
		targetLanguage: 'es',
		files: [
			['model.enes.intgemm.alphas.bin', 'model'],
			['lex.50.50.enes.s2t.bin', 'lex'],
			['vocab.enes.spm', 'vocab'],
		],
	},
};

const ENGLISH_SEGMENTS = [
	'The translation runs entirely inside the browser, so no page text ever leaves the device.',
	'Local models are smaller than cloud services, but they still need careful memory management.',
	'Every segment of the page is translated on its own request and applied back in place.',
	'When a model is missing the extension downloads it once and keeps it for future use.',
	'Restoring the original page must be reliable even if the document changed while translating.',
	'The engine is compiled to WebAssembly and executes inside a dedicated web worker.',
	'A queue keeps the worker from being flooded by the requests of a very long article.',
	'Some language pairs have no direct model and are translated through an intermediate one.',
	'Cancellation has to reach the request that is currently running and drop the queued ones.',
	'The interface shows only what the user needs and hides every engine detail behind it.',
	'Measuring translation throughput requires repeating the same workload several times.',
	'A second worker costs memory because each engine instance reserves its own linear heap.',
	'The first request after startup pays for initialization and for loading the model files.',
	'Warm requests are much faster because the model is already registered inside the runtime.',
	'Parallelism only helps when two independent pieces of work can run at the same time.',
	'The scheduler prefers visible content so that the top of the page reads translated first.',
	'Sentence ranges come back from the engine and let the dictionary layer rewrite single lines.',
	'HTML markers survive the round trip so that links and emphasis keep their position.',
	'A large page can produce more than a thousand segments waiting for the engine.',
	'Throughput and latency move in opposite directions when the queue keeps growing.',
	'The extension keeps state per document and rejects results that arrive too late.',
	'Memory pressure on a small laptop is a real reason to limit how many models stay loaded.',
	'Two sequential legs of a pivot route are dependent, so one request cannot overlap itself.',
	'Different segments of the same page are independent and can be translated in any order.',
];

const UKRAINIAN_SEGMENTS = [
	'Переклад працює повністю в браузері, тому текст сторінки ніколи не покидає пристрій.',
	'Локальні моделі менші за хмарні сервіси, але вони все одно потребують обережного управління пам’яттю.',
	'Кожен фрагмент сторінки перекладається окремим запитом і повертається на своє місце.',
	'Якщо моделі немає, розширення завантажує її один раз і зберігає для подальшого використання.',
	'Відновлення оригінальної сторінки має бути надійним, навіть якщо документ змінився під час перекладу.',
	'Рушій скомпільовано у WebAssembly, і він виконується у виділеному веб-воркері.',
	'Черга не дає воркеру захлинутися від запитів дуже довгої статті.',
	'Для деяких мовних пар немає прямої моделі, і переклад іде через проміжну мову.',
	'Скасування має дістати саме той запит, що виконується, і прибрати ті, що стоять у черзі.',
	'Інтерфейс показує лише те, що потрібне користувачеві, і ховає всі деталі рушія.',
	'Щоб виміряти пропускну здатність, один і той самий набір робіт повторюють кілька разів.',
	'Другий воркер коштує пам’яті, бо кожен екземпляр рушія резервує власну лінійну пам’ять.',
	'Перший запит після запуску платить за ініціалізацію та за завантаження файлів моделі.',
	'Теплі запити значно швидші, бо модель уже зареєстрована всередині середовища виконання.',
	'Паралелізм допомагає лише тоді, коли дві незалежні роботи можуть виконуватися одночасно.',
	'Планувач надає пріоритет видимому вмісту, щоб верхівка сторінки переклалась першою.',
	'Рушій повертає межі речень, і шар словників може переписати окремий рядок.',
	'HTML-позначки проходять весь шлях, тому посилання та наголоси лишаються на місці.',
	'Велика сторінка може дати понад тисячу сегментів, що чекають на рушій.',
	'Пропускна здатність і затримка рухаються в різні боки, коли черга постійно росте.',
	'Розширення зберігає стан кожного документа і відхиляє запізнілі результати.',
	'Тиск на пам’ять на слабкому ноутбуці — реальна причина обмежити кількість моделей.',
	'Дві послідовні ланки поворотного маршруту залежать одна від одної, тому запит не перекриває сам себе.',
	'Різні сегменти тієї ж сторінки незалежні й можуть перекладатися в будь-якому порядку.',
];

const REQUEST_TIMEOUT_MS = 180_000;

const instances: Instance[] = [];
const idle: Instance[] = [];
const waiters: Array<(instance: Instance) => void> = [];

let requestIdCounter = 0;
let modelBaseUrl = '';
const modelCache = new Map<string, ArrayBuffer>();
const logLines: string[] = [];

function nextRequestId(label: string): string {
	requestIdCounter += 1;
	return `${label}-${requestIdCounter}`;
}

function pushLog(message: string): void {
	logLines.push(message);
	if (logLines.length > 400) {
		logLines.shift();
	}
}

function median(values: number[]): number {
	if (values.length === 0) {
		return 0;
	}

	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function percentile(values: number[], fraction: number): number {
	if (values.length === 0) {
		return 0;
	}

	const sorted = [...values].sort((a, b) => a - b);
	const index = Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1);
	return sorted[index]!;
}

function summarize(values: number[]): { median: number; p95: number; min: number; max: number } {
	return {
		median: round(median(values)),
		p95: round(percentile(values, 0.95)),
		min: round(Math.min(...values)),
		max: round(Math.max(...values)),
	};
}

function round(value: number): number {
	return Math.round(value * 100) / 100;
}

function createInstance(index: number): Instance {
	const worker = new BergamotWorker();
	const instance: Instance = { index, worker, pending: new Map() };

	worker.onerror = (event) => {
		pushLog(`worker ${index} error: ${event.message}`);
		for (const [, entry] of instance.pending) {
			entry.reject(new Error(`worker ${index} error: ${event.message}`));
		}
		instance.pending.clear();
	};

	worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
		const message = event.data;
		if (message.type === 'response') {
			instance.pending.get(message.requestId)?.resolve(message);
			instance.pending.delete(message.requestId);
			return;
		}

		if (message.type === 'event' && message.event === 'stateChanged') {
			const detail = message.payload.error ? ` — ${message.payload.error.message}` : '';
			pushLog(`worker ${index} state: ${message.payload.state}${detail}`);
		}
	};

	return instance;
}

function sendRequest<T>(
	instance: Instance,
	type: string,
	payload: unknown,
	transfer: Transferable[] = [],
): Promise<T> {
	const requestId = nextRequestId(type);

	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => {
			instance.pending.delete(requestId);
			reject(new Error(`${type} timed out after ${REQUEST_TIMEOUT_MS} ms`));
		}, REQUEST_TIMEOUT_MS);

		instance.pending.set(requestId, {
			resolve: (message) => {
				clearTimeout(timer);
				if (!message.result.success) {
					reject(
						new Error(
							`${type} failed: ${message.result.error.code} — ${message.result.error.message}`,
						),
					);
					return;
				}

				resolve(message.result.data as T);
			},
			reject: (error) => {
				clearTimeout(timer);
				reject(error);
			},
		});

		instance.worker.postMessage({ type, requestId, payload }, transfer);
	});
}

async function acquireInstance(): Promise<Instance> {
	const free = idle.shift();
	if (free) {
		return free;
	}

	return new Promise<Instance>((resolve) => {
		waiters.push(resolve);
	});
}

function releaseInstance(instance: Instance): void {
	const waiter = waiters.shift();
	if (waiter) {
		waiter(instance);
		return;
	}

	idle.push(instance);
}

type PreparedModelFiles = Array<{
	role: ModelFileRole;
	alignment: number;
	data: ArrayBuffer;
}>;

async function prepareModelFiles(modelKey: string, spec: ModelSpec): Promise<PreparedModelFiles> {
	const files: PreparedModelFiles = [];

	for (const [name, role] of spec.files) {
		const cacheKey = `${modelKey}/${name}`;
		let buffer = modelCache.get(cacheKey);
		if (!buffer) {
			const response = await fetch(`${modelBaseUrl}/${modelKey}/${name}`);
			if (!response.ok) {
				throw new Error(`Failed to fetch ${name}: ${response.status}`);
			}

			buffer = await response.arrayBuffer();
			modelCache.set(cacheKey, buffer);
		}

		// The payload is transferred, which detaches the buffer, so every worker needs its own copy.
		files.push({ role, alignment: MODEL_FILE_ALIGNMENTS[role], data: buffer.slice(0) });
	}

	return files;
}

async function loadModelsInto(instance: Instance): Promise<number[]> {
	const durations: number[] = [];

	for (const [key, spec] of Object.entries(MODELS)) {
		const files = await prepareModelFiles(key, spec);
		const started = performance.now();

		await sendRequest(instance, 'loadModel', {
			modelId: spec.modelId,
			sourceLanguage: spec.sourceLanguage,
			targetLanguage: spec.targetLanguage,
			files,
		});

		durations.push(round(performance.now() - started));
	}

	return durations;
}

async function translateOnce(
	instance: Instance,
	modelId: string,
	segment: string,
): Promise<string> {
	const data = await sendRequest<{ segments: Array<{ text: string }> }>(instance, 'translate', {
		modelIds: [modelId],
		segments: [segment],
		options: { html: false, alignment: false },
	});

	return data.segments[0]?.text ?? '';
}

type LegMeasurement = {
	queueMs: number;
	engineMs: number;
	text: string;
};

async function translateOnFreeInstance(modelId: string, segment: string): Promise<LegMeasurement> {
	const queuedAt = performance.now();
	const instance = await acquireInstance();
	const queueMs = performance.now() - queuedAt;
	const started = performance.now();

	try {
		const text = await translateOnce(instance, modelId, segment);
		return { queueMs, engineMs: performance.now() - started, text };
	} finally {
		releaseInstance(instance);
	}
}

async function warmUp(instance: Instance, modelIds: string[]): Promise<void> {
	for (const modelId of modelIds) {
		const segments = modelId === 'uk-en' ? UKRAINIAN_SEGMENTS : ENGLISH_SEGMENTS;
		for (const segment of segments.slice(0, 3)) {
			await translateOnce(instance, modelId, segment);
		}
	}
}

type BootOptions = {
	poolSize: number;
	modelBaseUrl: string;
	warm?: boolean;
};

async function boot(options: BootOptions): Promise<PhaseResult> {
	modelBaseUrl = options.modelBaseUrl.replace(/\/$/, '');
	await teardown();

	const started = performance.now();
	for (let index = 0; index < options.poolSize; index += 1) {
		const instance = createInstance(index);
		instances.push(instance);
		idle.push(instance);
	}

	const workerStarted = performance.now();
	const initDurations = await Promise.all(
		instances.map((instance) =>
			sendRequest(instance, 'init', {}).then(() => round(performance.now() - workerStarted)),
		),
	);

	const loadDurations = await Promise.all(instances.map((instance) => loadModelsInto(instance)));
	const totalMs = round(performance.now() - started);

	if (options.warm !== false) {
		await Promise.all(instances.map((instance) => warmUp(instance, ['uk-en', 'en-es'])));
	}

	return {
		phase: 'boot',
		ok: true,
		poolSize: options.poolSize,
		initMs: initDurations,
		loadMs: loadDurations,
		totalMs,
		workersCreateMs: round(workerStarted - started),
	};
}

async function teardown(): Promise<PhaseResult> {
	const victims = instances.splice(0, instances.length);
	idle.length = 0;
	waiters.length = 0;

	for (const instance of victims) {
		instance.worker.terminate();
	}

	return { phase: 'teardown', ok: true, terminated: victims.length };
}

type DirectOptions = {
	requests: number;
	concurrency: number;
	repeats: number;
};

async function runDirect(options: DirectOptions): Promise<PhaseResult> {
	const segments: string[] = [];
	for (let index = 0; index < options.requests; index += 1) {
		segments.push(ENGLISH_SEGMENTS[index % ENGLISH_SEGMENTS.length]!);
	}

	const runs = [];
	const latencies: number[] = [];

	for (let repeat = 0; repeat < options.repeats; repeat += 1) {
		let cursor = 0;
		const started = performance.now();

		const lanes = Array.from({ length: options.concurrency }, async () => {
			while (cursor < segments.length) {
				const segmentIndex = cursor;
				cursor += 1;
				const requestStarted = performance.now();
				const instance = await acquireInstance();
				try {
					await translateOnce(instance, 'en-es', segments[segmentIndex]!);
					latencies.push(performance.now() - requestStarted);
				} finally {
					releaseInstance(instance);
				}
			}
		});

		await Promise.all(lanes);
		runs.push({ totalMs: round(performance.now() - started) });
	}

	const totalMs = median(runs.map((run) => run.totalMs));
	return {
		phase: 'direct',
		ok: true,
		poolSize: instances.length,
		requests: options.requests,
		concurrency: options.concurrency,
		repeats: options.repeats,
		runs,
		medianTotalMs: round(totalMs),
		msPerSegment: round(totalMs / options.requests),
		throughputPerSecond: round((options.requests / totalMs) * 1000),
		requestLatency: summarize(latencies),
	};
}

type PivotOptions = {
	ops: number;
	opConcurrency: number;
	repeats: number;
	binding?: 'free' | 'per-leg';
};

async function runPivot(options: PivotOptions): Promise<PhaseResult> {
	const sources: string[] = [];
	for (let index = 0; index < options.ops; index += 1) {
		sources.push(UKRAINIAN_SEGMENTS[index % UKRAINIAN_SEGMENTS.length]!);
	}

	const perLeg = options.binding === 'per-leg';
	const runs = [];
	const latencies: number[] = [];
	const legs = {
		leg1Wait: [] as number[],
		leg1Engine: [] as number[],
		leg2Wait: [] as number[],
		leg2Engine: [] as number[],
	};

	async function leg(modelId: string, segment: string, fixed?: Instance): Promise<LegMeasurement> {
		if (!fixed) {
			return translateOnFreeInstance(modelId, segment);
		}

		// A leg bound to one worker waits inside that worker's own queue, which the
		// measurement cannot separate from the WASM call.
		const started = performance.now();
		const text = await translateOnce(fixed, modelId, segment);
		return { queueMs: 0, engineMs: performance.now() - started, text };
	}

	const runOp = async (source: string): Promise<number> => {
		const opStarted = performance.now();

		const first = await leg('uk-en', source, perLeg ? instances[0] : undefined);
		legs.leg1Wait.push(first.queueMs);
		legs.leg1Engine.push(first.engineMs);

		const second = await leg('en-es', first.text, perLeg ? instances[1] : undefined);
		legs.leg2Wait.push(second.queueMs);
		legs.leg2Engine.push(second.engineMs);

		if (second.text.length === 0) {
			pushLog('pivot produced an empty result');
		}

		const opMs = performance.now() - opStarted;
		latencies.push(opMs);
		return opMs;
	};

	for (let repeat = 0; repeat < options.repeats; repeat += 1) {
		let cursor = 0;
		const started = performance.now();

		const lanes = Array.from({ length: options.opConcurrency }, async () => {
			while (cursor < sources.length) {
				const sourceIndex = cursor;
				cursor += 1;
				await runOp(sources[sourceIndex]!);
			}
		});

		await Promise.all(lanes);
		runs.push({ totalMs: round(performance.now() - started) });
	}

	const totalMs = median(runs.map((run) => run.totalMs));
	return {
		phase: 'pivot',
		ok: true,
		poolSize: instances.length,
		binding: options.binding ?? 'free',
		ops: options.ops,
		opConcurrency: options.opConcurrency,
		repeats: options.repeats,
		runs,
		medianTotalMs: round(totalMs),
		msPerOp: round(totalMs / options.ops),
		throughputPerSecond: round((options.ops / totalMs) * 1000),
		opLatency: summarize(latencies),
		leg1Wait: summarize(legs.leg1Wait),
		leg1Engine: summarize(legs.leg1Engine),
		leg2Wait: summarize(legs.leg2Wait),
		leg2Engine: summarize(legs.leg2Engine),
	};
}

type BatchedOptions = {
	ops: number;
	opConcurrency: number;
	repeats: number;
	batch: number;
};

async function runBatched(options: BatchedOptions): Promise<PhaseResult> {
	const runs = [];
	const segments: string[] = [];
	for (let index = 0; index < options.ops; index += 1) {
		segments.push(ENGLISH_SEGMENTS[index % ENGLISH_SEGMENTS.length]!);
	}

	for (let repeat = 0; repeat < options.repeats; repeat += 1) {
		let cursor = 0;
		const started = performance.now();

		const lanes = Array.from(
			{ length: Math.min(options.opConcurrency, instances.length) },
			async () => {
				while (cursor < segments.length) {
					const start = cursor;
					const chunk = segments.slice(start, start + options.batch);
					cursor += chunk.length;
					const instance = await acquireInstance();
					try {
						await sendRequest(instance, 'translate', {
							modelIds: ['en-es'],
							segments: chunk,
							options: { html: false, alignment: false },
						});
					} finally {
						releaseInstance(instance);
					}
				}
			},
		);

		await Promise.all(lanes);
		runs.push({ totalMs: round(performance.now() - started) });
	}

	const totalMs = median(runs.map((run) => run.totalMs));
	return {
		phase: 'batched',
		ok: true,
		poolSize: instances.length,
		segments: options.ops,
		batch: options.batch,
		opConcurrency: options.opConcurrency,
		runs,
		medianTotalMs: round(totalMs),
		msPerSegment: round(totalMs / options.ops),
	};
}

type ScaleUpOptions = {
	index: number;
	underLoad: boolean;
};

async function scaleUp(options: ScaleUpOptions): Promise<PhaseResult> {
	const started = performance.now();
	const instance = createInstance(instances.length);
	instances.push(instance);

	const initStarted = performance.now();
	await sendRequest(instance, 'init', {});
	const initMs = round(performance.now() - initStarted);

	const loadStarted = performance.now();
	await loadModelsInto(instance);
	const loadMs = round(performance.now() - loadStarted);

	idle.push(instance);

	return {
		phase: 'scale-up',
		ok: true,
		index: options.index,
		underLoad: options.underLoad,
		initMs,
		loadMs,
		totalMs: round(performance.now() - started),
	};
}

async function holdLoad(options: { seconds: number }): Promise<PhaseResult> {
	const started = performance.now();
	let count = 0;
	while (performance.now() - started < options.seconds * 1000) {
		const instance = await acquireInstance();
		try {
			await translateOnce(instance, 'en-es', ENGLISH_SEGMENTS[count % ENGLISH_SEGMENTS.length]!);
			count += 1;
		} finally {
			releaseInstance(instance);
		}
	}

	return { phase: 'hold-load', ok: true, count, ms: round(performance.now() - started) };
}

const createdHosts: EngineHost[] = [];

let enginePool: EngineHost | null = null;

async function readPooledModelFiles(ref: EngineLoadModelPayload): Promise<EngineModelFile[]> {
	const spec = MODELS[ref.modelId];
	if (!spec) {
		throw new Error(`no fixture for model ${ref.modelId}`);
	}

	const files = await prepareModelFiles(ref.modelId, spec);

	return files.map((file) => ({ role: file.role, data: file.data }));
}

type PoolBootOptions = {
	maxSize?: number;
	idleReleaseMs?: number;
};

async function bootPool(options: PoolBootOptions): Promise<PhaseResult> {
	await teardownPool();

	const started = performance.now();

	enginePool = createEngineHostPool({
		createHost: () => {
			const host = createEngineHost({
				workerFactory: () => new BergamotWorker(),
				readModelFiles: readPooledModelFiles,
			});
			createdHosts.push(host);

			return host;
		},
		maxSize: options.maxSize ?? 2,
		idleReleaseMs: options.idleReleaseMs ?? 0,
	});

	const initStarted = performance.now();
	await enginePool.initialize();
	const initMs = round(performance.now() - initStarted);

	const loadStarted = performance.now();
	await enginePool.loadModel({
		modelId: 'uk-en',
		revision: 'r1',
		sourceLanguage: 'uk',
		targetLanguage: 'en',
	});
	await enginePool.loadModel({
		modelId: 'en-es',
		revision: 'r1',
		sourceLanguage: 'en',
		targetLanguage: 'es',
	});
	const loadMs = round(performance.now() - loadStarted);

	await warmPool();

	return {
		phase: 'pool-boot',
		ok: true,
		initMs,
		loadMs,
		totalMs: round(performance.now() - started),
		hostsCreated: createdHosts.length,
		status: enginePool.getStatus().status,
		loadedModelIds: enginePool.getStatus().loadedModelIds,
	};
}

async function warmPool(): Promise<void> {
	if (!enginePool) {
		throw new Error('the pool is not booted');
	}

	for (const [modelId, segments] of [
		['uk-en', UKRAINIAN_SEGMENTS],
		['en-es', ENGLISH_SEGMENTS],
	] as const) {
		for (const segment of segments.slice(0, 3)) {
			await translateThroughPool(modelId, segment);
		}
	}
}

async function translateThroughPool(modelId: string, segment: string): Promise<string> {
	if (!enginePool) {
		throw new Error('the pool is not booted');
	}

	const result = await enginePool.translate({
		modelIds: [modelId],
		segments: [segment],
		options: { html: false, alignment: false },
	});

	return result.segments[0]?.text ?? '';
}

async function teardownPool(): Promise<PhaseResult> {
	const host = enginePool;
	enginePool = null;

	if (host) {
		await host.dispose({ reason: 'shutdown' });
	}

	const terminated = createdHosts.length;
	createdHosts.length = 0;

	return { phase: 'pool-teardown', ok: true, hostsDisposed: terminated };
}

type PoolDirectOptions = {
	requests: number;
	concurrency: number;
	repeats: number;
};

async function runPoolDirect(options: PoolDirectOptions): Promise<PhaseResult> {
	if (!enginePool) {
		throw new Error('the pool is not booted');
	}

	const segments: string[] = [];
	for (let index = 0; index < options.requests; index += 1) {
		segments.push(ENGLISH_SEGMENTS[index % ENGLISH_SEGMENTS.length]!);
	}

	const totals: number[] = [];
	const latencies: number[] = [];

	for (let repeat = 0; repeat < options.repeats; repeat += 1) {
		let cursor = 0;
		const started = performance.now();

		const lanes = Array.from({ length: options.concurrency }, async () => {
			while (cursor < segments.length) {
				const segment = segments[cursor]!;
				cursor += 1;

				const requestStarted = performance.now();
				const text = await translateThroughPool('en-es', segment);
				latencies.push(performance.now() - requestStarted);

				if (text.length === 0) {
					pushLog('the pool produced an empty result');
				}
			}
		});

		await Promise.all(lanes);
		totals.push(round(performance.now() - started));
	}

	const totalMs = median(totals);

	return {
		phase: 'pool-direct',
		ok: true,
		requests: options.requests,
		concurrency: options.concurrency,
		repeats: options.repeats,
		medianTotalMs: round(totalMs),
		msPerSegment: round(totalMs / options.requests),
		throughputPerSecond: round((options.requests / totalMs) * 1000),
		requestLatency: summarize(latencies),
		hostsCreated: createdHosts.length,
		status: enginePool.getStatus().status,
	};
}

type PoolPivotOptions = {
	ops: number;
	opConcurrency: number;
	repeats: number;
};

async function runPoolPivot(options: PoolPivotOptions): Promise<PhaseResult> {
	if (!enginePool) {
		throw new Error('the pool is not booted');
	}

	const sources: string[] = [];
	for (let index = 0; index < options.ops; index += 1) {
		sources.push(UKRAINIAN_SEGMENTS[index % UKRAINIAN_SEGMENTS.length]!);
	}

	const runs: number[] = [];
	const latencies: number[] = [];
	const legLatencies = { leg1: [] as number[], leg2: [] as number[] };

	async function leg(modelId: string, segment: string, bucket: 'leg1' | 'leg2'): Promise<string> {
		const started = performance.now();
		const text = await translateThroughPool(modelId, segment);
		legLatencies[bucket].push(performance.now() - started);

		return text;
	}

	for (let repeat = 0; repeat < options.repeats; repeat += 1) {
		let cursor = 0;
		const started = performance.now();

		const lanes = Array.from({ length: options.opConcurrency }, async () => {
			while (cursor < sources.length) {
				const source = sources[cursor]!;
				cursor += 1;

				const opStarted = performance.now();
				const intermediate = await leg('uk-en', source, 'leg1');
				const target = await leg('en-es', intermediate, 'leg2');

				if (target.length === 0) {
					pushLog('the pool pivot produced an empty result');
				}

				latencies.push(performance.now() - opStarted);
			}
		});

		await Promise.all(lanes);
		runs.push(round(performance.now() - started));
	}

	const totalMs = median(runs);

	return {
		phase: 'pool-pivot',
		ok: true,
		ops: options.ops,
		opConcurrency: options.opConcurrency,
		repeats: options.repeats,
		medianTotalMs: round(totalMs),
		msPerOp: round(totalMs / options.ops),
		throughputPerSecond: round((options.ops / totalMs) * 1000),
		opLatency: summarize(latencies),
		leg1Latency: summarize(legLatencies.leg1),
		leg2Latency: summarize(legLatencies.leg2),
		hostsCreated: createdHosts.length,
		status: enginePool.getStatus().status,
	};
}

async function capture(label: string, run: () => Promise<PhaseResult>): Promise<PhaseResult> {
	try {
		return await run();
	} catch (error) {
		return {
			phase: label,
			ok: false,
			error: error instanceof Error ? error.message : String(error),
			tail: logLines.slice(-8),
		};
	}
}

const api = {
	boot: (options: BootOptions) => capture('boot', () => boot(options)),
	teardown: () => capture('teardown', () => teardown()),
	runDirect: (options: DirectOptions) => capture('direct', () => runDirect(options)),
	runPivot: (options: PivotOptions) => capture('pivot', () => runPivot(options)),
	runBatched: (options: BatchedOptions) => capture('batched', () => runBatched(options)),
	scaleUp: (options: ScaleUpOptions) => capture('scale-up', () => scaleUp(options)),
	bootPool: (options: PoolBootOptions) => capture('pool-boot', () => bootPool(options)),
	poolDirect: (options: PoolDirectOptions) => capture('pool-direct', () => runPoolDirect(options)),
	poolPivot: (options: PoolPivotOptions) => capture('pool-pivot', () => runPoolPivot(options)),
	teardownPool: () => capture('pool-teardown', () => teardownPool()),
	getPoolStatus: () => enginePool?.getStatus() ?? null,
	holdLoad: (options: { seconds: number }) => capture('hold-load', () => holdLoad(options)),
	getLog: (): string[] => [...logLines],
};

declare global {
	interface Window {
		glyphletPoolSpike: typeof api;
	}
}

window.glyphletPoolSpike = api;

export {};
