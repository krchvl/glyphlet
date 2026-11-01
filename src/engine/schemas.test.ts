import { describe, expect, it } from 'vitest';
import {
	MAX_MODEL_FILE_BYTES,
	resolveWorkerEngineConfig,
	WORKER_ENGINE_CONFIG_LIMITS,
} from './protocol';
import {
	validateWorkerCancelPayload,
	validateWorkerDisposePayload,
	validateWorkerEngineConfig,
	validateWorkerInitPayload,
	validateWorkerModelLoadPayload,
	validateWorkerModelUnloadPayload,
	validateWorkerRequest,
	validateWorkerTranslatePayload,
} from './schemas';

const defaultConfig = resolveWorkerEngineConfig();

function makeFile(role: string, alignment = 256) {
	return { role, data: new ArrayBuffer(8), alignment };
}

function makeValidFiles() {
	return [makeFile('model'), makeFile('lex', 64), makeFile('vocab', 64)];
}

describe('validateWorkerEngineConfig', () => {
	it('accepts undefined config', () => {
		expect(validateWorkerEngineConfig(undefined)).toEqual({ success: true, data: undefined });
	});

	it('accepts a partial config with positive integers', () => {
		const result = validateWorkerEngineConfig({ queueCapacity: 5, batchSize: 2 });
		expect(result).toEqual({
			success: true,
			data: { queueCapacity: 5, batchSize: 2 },
		});
	});

	it('rejects non-object config', () => {
		expect(validateWorkerEngineConfig('fast').success).toBe(false);
	});

	it('rejects values above the configured upper limits', () => {
		expect(
			validateWorkerEngineConfig({ queueCapacity: WORKER_ENGINE_CONFIG_LIMITS.queueCapacity + 1 })
				.success,
		).toBe(false);
		expect(
			validateWorkerEngineConfig({ batchSize: WORKER_ENGINE_CONFIG_LIMITS.batchSize + 1 }).success,
		).toBe(false);
		expect(
			validateWorkerEngineConfig({
				maxSegmentsPerRequest: WORKER_ENGINE_CONFIG_LIMITS.maxSegmentsPerRequest + 1,
			}).success,
		).toBe(false);
		expect(
			validateWorkerEngineConfig({
				maxTotalTextLength: WORKER_ENGINE_CONFIG_LIMITS.maxTotalTextLength + 1,
			}).success,
		).toBe(false);
		expect(
			validateWorkerEngineConfig({ queueCapacity: WORKER_ENGINE_CONFIG_LIMITS.queueCapacity })
				.success,
		).toBe(true);
	});

	it('rejects non-positive integers', () => {
		expect(validateWorkerEngineConfig({ queueCapacity: 0 }).success).toBe(false);
		expect(validateWorkerEngineConfig({ batchSize: -1 }).success).toBe(false);
		expect(validateWorkerEngineConfig({ batchSize: 1.5 }).success).toBe(false);
		expect(validateWorkerEngineConfig({ maxTotalTextLength: 'many' }).success).toBe(false);
	});
});

describe('validateWorkerModelLoadPayload', () => {
	it('accepts a payload with a full single-vocab file set', () => {
		const result = validateWorkerModelLoadPayload({
			modelId: 'en-es',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			files: makeValidFiles(),
		});

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.modelId).toBe('en-es');
			expect(result.data.files).toHaveLength(3);
		}
	});

	it('accepts srcvocab and trgvocab instead of a shared vocab', () => {
		const result = validateWorkerModelLoadPayload({
			modelId: 'de-en',
			sourceLanguage: 'de',
			targetLanguage: 'en',
			files: [
				makeFile('model'),
				makeFile('lex', 64),
				makeFile('srcvocab', 64),
				makeFile('trgvocab', 64),
			],
		});

		expect(result.success).toBe(true);
	});

	it('rejects model files above the size limit', () => {
		const oversized = new ArrayBuffer(1);
		Object.defineProperty(oversized, 'byteLength', { value: MAX_MODEL_FILE_BYTES + 1 });

		const result = validateWorkerModelLoadPayload({
			modelId: 'en-es',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			files: [
				{ role: 'model', data: oversized, alignment: 256 },
				makeFile('lex', 64),
				makeFile('vocab', 64),
			],
		});

		expect(result.success).toBe(false);
	});

	it('rejects a payload without model, lex or vocabulary files', () => {
		const base = { modelId: 'en-es', sourceLanguage: 'en', targetLanguage: 'es' };

		expect(validateWorkerModelLoadPayload({ ...base, files: [makeFile('model')] }).success).toBe(
			false,
		);
		expect(
			validateWorkerModelLoadPayload({ ...base, files: [makeFile('model'), makeFile('vocab', 64)] })
				.success,
		).toBe(false);
		expect(
			validateWorkerModelLoadPayload({ ...base, files: [makeFile('model'), makeFile('lex', 64)] })
				.success,
		).toBe(false);
		expect(
			validateWorkerModelLoadPayload({
				...base,
				files: [makeFile('model'), makeFile('lex', 64), makeFile('srcvocab', 64)],
			}).success,
		).toBe(false);
	});

	it('rejects unknown roles and duplicate roles', () => {
		const base = { modelId: 'en-es', sourceLanguage: 'en', targetLanguage: 'es' };

		const unknownRole = validateWorkerModelLoadPayload({
			...base,
			files: [makeFile('model'), makeFile('lex', 64), makeFile('qualityModel', 64)],
		});
		expect(unknownRole.success).toBe(false);

		const duplicateRole = validateWorkerModelLoadPayload({
			...base,
			files: [...makeValidFiles(), makeFile('model')],
		});
		expect(duplicateRole.success).toBe(false);
	});

	it('rejects non-ArrayBuffer file data', () => {
		const result = validateWorkerModelLoadPayload({
			modelId: 'en-es',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			files: [{ role: 'model', data: 'raw-bytes', alignment: 256 }],
		});

		expect(result.success).toBe(false);
	});

	it('rejects empty modelId', () => {
		const result = validateWorkerModelLoadPayload({
			modelId: '',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			files: makeValidFiles(),
		});

		expect(result.success).toBe(false);
	});
});

describe('validateWorkerTranslatePayload', () => {
	it('accepts a valid payload', () => {
		const result = validateWorkerTranslatePayload(
			{ modelIds: ['en-es'], segments: ['Hello'], options: { html: true, alignment: false } },
			defaultConfig,
		);

		expect(result.success).toBe(true);
	});

	it('applies default options as undefined', () => {
		const result = validateWorkerTranslatePayload(
			{ modelIds: ['en-es'], segments: ['Hello'] },
			defaultConfig,
		);

		if (result.success) {
			expect(result.data.options).toBeUndefined();
		} else {
			expect.fail('expected a successful validation');
		}
	});

	it('rejects empty modelIds, more than two models, and empty segments', () => {
		expect(
			validateWorkerTranslatePayload({ modelIds: [], segments: ['Hello'] }, defaultConfig).success,
		).toBe(false);
		expect(
			validateWorkerTranslatePayload(
				{ modelIds: ['a', 'b', 'c'], segments: ['Hello'] },
				defaultConfig,
			).success,
		).toBe(false);
		expect(
			validateWorkerTranslatePayload({ modelIds: ['a'], segments: [] }, defaultConfig).success,
		).toBe(false);
		expect(
			validateWorkerTranslatePayload({ modelIds: ['a'], segments: 'Hello' }, defaultConfig).success,
		).toBe(false);
	});

	it('enforces the segment count and total text limits', () => {
		const strictConfig = resolveWorkerEngineConfig({
			maxSegmentsPerRequest: 2,
			maxTotalTextLength: 10,
		});

		expect(
			validateWorkerTranslatePayload(
				{ modelIds: ['en-es'], segments: ['a', 'b', 'c'] },
				strictConfig,
			).success,
		).toBe(false);
		expect(
			validateWorkerTranslatePayload(
				{ modelIds: ['en-es'], segments: ['1234567890', 'x'] },
				strictConfig,
			).success,
		).toBe(false);
	});

	it('rejects non-boolean options', () => {
		expect(
			validateWorkerTranslatePayload(
				{ modelIds: ['en-es'], segments: ['Hello'], options: { html: 'yes' } },
				defaultConfig,
			).success,
		).toBe(false);
	});
});

describe('validateWorkerCancelPayload', () => {
	it('accepts a target request id and an optional supported reason', () => {
		expect(validateWorkerCancelPayload({ targetRequestId: 'req-1' }).success).toBe(true);
		expect(validateWorkerCancelPayload({ targetRequestId: 'req-1', reason: 'user' }).success).toBe(
			true,
		);
	});

	it('rejects empty target request id and unsupported reasons', () => {
		expect(validateWorkerCancelPayload({ targetRequestId: '' }).success).toBe(false);
		expect(
			validateWorkerCancelPayload({ targetRequestId: 'req-1', reason: 'whenever' }).success,
		).toBe(false);
	});
});

describe('validateWorkerDisposePayload', () => {
	it('accepts supported reasons', () => {
		expect(validateWorkerDisposePayload({ reason: 'idle' }).success).toBe(true);
		expect(validateWorkerDisposePayload({ reason: 'shutdown' }).success).toBe(true);
		expect(validateWorkerDisposePayload({ reason: 'reconfiguration' }).success).toBe(true);
	});

	it('rejects unsupported reasons', () => {
		expect(validateWorkerDisposePayload({ reason: 'because' }).success).toBe(false);
		expect(validateWorkerDisposePayload({}).success).toBe(false);
	});
});

describe('validateWorkerInitPayload', () => {
	it('accepts an empty payload and delegates config validation', () => {
		expect(validateWorkerInitPayload({}).success).toBe(true);
		expect(validateWorkerInitPayload({ config: { batchSize: 4 } }).success).toBe(true);
		expect(validateWorkerInitPayload({ config: { batchSize: -4 } }).success).toBe(false);
	});
});

describe('validateWorkerModelUnloadPayload', () => {
	it('accepts a non-empty modelId and rejects empty ones', () => {
		expect(validateWorkerModelUnloadPayload({ modelId: 'en-es' }).success).toBe(true);
		expect(validateWorkerModelUnloadPayload({ modelId: '' }).success).toBe(false);
	});
});

describe('validateWorkerRequest', () => {
	it('validates a complete message and keeps type and requestId', () => {
		const result = validateWorkerRequest(
			{
				type: 'translate',
				requestId: 'req-1',
				payload: { modelIds: ['en-es'], segments: ['Hello'] },
			},
			defaultConfig,
		);

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data).toEqual({
				type: 'translate',
				requestId: 'req-1',
				payload: { modelIds: ['en-es'], segments: ['Hello'] },
			});
		}
	});

	it('rejects malformed envelopes with INVALID_MESSAGE', () => {
		const result = validateWorkerRequest({ type: 'translate' }, defaultConfig);

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.code).toBe('INVALID_MESSAGE');
		}
	});

	it('rejects unknown message types with UNKNOWN_MESSAGE_TYPE', () => {
		const result = validateWorkerRequest(
			{ type: 'translateAll', requestId: 'req-1', payload: {} },
			defaultConfig,
		);

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.code).toBe('UNKNOWN_MESSAGE_TYPE');
		}
	});

	it('propagates payload validation errors', () => {
		const result = validateWorkerRequest(
			{ type: 'translate', requestId: 'req-1', payload: { modelIds: [], segments: [] } },
			defaultConfig,
		);

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});
});
