/**
 * Minimal typed surface of the pinned Bergamot WASM build.
 *
 * The shapes follow the official bindings of the pinned engine
 * (`mozilla/translations@1de4a085d3a7afb625c51a60aabb5ad298e4059f`,
 * `inference/wasm/bindings/bergamot-translator.d.ts`) and were verified against the
 * actual build at runtime; see `engine-artifacts.lock.json` and `docs/bergamot.md`.
 * Embind classes also expose `delete()` at runtime even though the official
 * declaration omits it; cleanup helpers rely on it being present.
 */

export const BERGAMOT_GLUE_PATH = '/engine/bergamot-translator.js';

export const BERGAMOT_WASM_PATH = '/engine/bergamot-translator.wasm';

export const BERGAMOT_FACTORY_NAME = 'loadBergamot';

export const BERGAMOT_INITIAL_MEMORY = 234_291_200;

export type BergamotModuleConfig = {
	wasmBinary?: ArrayBuffer;
	INITIAL_MEMORY?: number;
	print?: (text: string) => void;
	printErr?: (text: string) => void;
	onAbort?: (what: unknown) => void;
	onRuntimeInitialized?: () => void;
};

export type BergamotAlignedMemory = {
	size(): number;
	getByteArrayView(): Uint8Array;
	delete(): void;
};

export type BergamotAlignedMemoryList = {
	push_back(memory: BergamotAlignedMemory): void;
	size(): number;
	get(index: number): BergamotAlignedMemory;
	delete(): void;
};

export type BergamotTranslationModel = {
	delete(): void;
};

export type BergamotBlockingService = {
	translate(
		model: BergamotTranslationModel,
		messages: BergamotVectorString,
		options: BergamotVectorResponseOptions,
	): BergamotVectorResponse;
	translateViaPivoting(
		first: BergamotTranslationModel,
		second: BergamotTranslationModel,
		messages: BergamotVectorString,
		options: BergamotVectorResponseOptions,
	): BergamotVectorResponse;
	delete(): void;
};

export type BergamotVectorString = {
	push_back(value: string): void;
	size(): number;
	get(index: number): string;
	delete(): void;
};

export type BergamotResponseOptions = {
	qualityScores: boolean;
	alignment: boolean;
	html: boolean;
};

export type BergamotVectorResponseOptions = {
	push_back(options: BergamotResponseOptions): void;
	size(): number;
	get(index: number): BergamotResponseOptions;
	delete(): void;
};

export type BergamotSentenceRange = {
	begin: number;
	end: number;
};

export type BergamotResponse = {
	size(): number;
	getOriginalText(): string;
	getTranslatedText(): string;
	getSourceSentence(index: number): BergamotSentenceRange;
	getTranslatedSentence(index: number): BergamotSentenceRange;
};

export type BergamotVectorResponse = {
	size(): number;
	get(index: number): BergamotResponse;
	delete(): void;
};

export type BergamotModule = {
	AlignedMemory: {
		new (size: number, alignment: number): BergamotAlignedMemory;
	};
	AlignedMemoryList: {
		new (): BergamotAlignedMemoryList;
	};
	TranslationModel: {
		new (
			sourceLanguage: string,
			targetLanguage: string,
			config: string,
			model: BergamotAlignedMemory,
			shortlist: BergamotAlignedMemory,
			vocabs: BergamotAlignedMemoryList,
			qualityEstimator: BergamotAlignedMemory | null,
		): BergamotTranslationModel;
	};
	BlockingService: {
		new (config: { cacheSize: number }): BergamotBlockingService;
	};
	VectorString: {
		new (): BergamotVectorString;
	};
	VectorResponseOptions: {
		new (): BergamotVectorResponseOptions;
	};
	VectorResponse: {
		new (): BergamotVectorResponse;
	};
	count_emval_handles?(): number;
};

export type BergamotModuleFactory = (config: BergamotModuleConfig) => BergamotModule;

export function createModelConfigString(overrides: Record<string, string> = {}): string {
	const baseConfig = {
		'beam-size': '1',
		normalize: '1.0',
		'word-penalty': '0',
		'max-length-break': '128',
		'mini-batch-words': '1024',
		workspace: '128',
		'max-length-factor': '2.0',
		'skip-cost': 'true',
		'cpu-threads': '0',
		quiet: 'true',
		'quiet-translation': 'true',
		'gemm-precision': 'int8shiftAlphaAll',
		alignment: 'soft',
	};

	const entries = { ...baseConfig, ...overrides };
	const indent = '            ';
	const lines = Object.entries(entries)
		.map(([key, value]) => `${indent}${key}: ${value}\n`)
		.join('');

	return `\n${lines}${indent}`;
}
