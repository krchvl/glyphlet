import { describe, expect, it } from 'vitest';
import { ModelRegistry } from './model-registry';
import type { WorkerModelLoadPayload } from '@/engine/protocol';
import type { BergamotAlignedMemory, BergamotModule } from './bergamot-module';

type DeletionLog = string[];

type FakeModuleHarness = {
	module: BergamotModule;
	deletions: DeletionLog;
	creations: string[];
	failNextModelConstruction: () => void;
	failNextModelDeletion: () => void;
};

function createFakeModule(): FakeModuleHarness {
	const deletions: DeletionLog = [];
	const creations: string[] = [];
	let failModelConstruction = false;
	let failModelDeletion = false;

	let memoryCounter = 0;

	class FakeAlignedMemory implements BergamotAlignedMemory {
		id: string;
		#view: Uint8Array;

		constructor(size: number, alignment: number) {
			this.id = `memory-${++memoryCounter}`;
			creations.push(`${this.id}(role=?, size=${size}, alignment=${alignment})`);
			this.#view = new Uint8Array(size);
		}

		size(): number {
			return this.#view.byteLength;
		}

		getByteArrayView(): Uint8Array {
			return this.#view;
		}

		delete(): void {
			deletions.push(this.id);
		}
	}

	class FakeAlignedMemoryList {
		id = `vocab-list`;
		#items: FakeAlignedMemory[] = [];

		constructor() {
			creations.push(this.id);
		}

		push_back(memory: FakeAlignedMemory): void {
			this.#items.push(memory);
		}

		size(): number {
			return this.#items.length;
		}

		get(index: number): FakeAlignedMemory {
			return this.#items[index] as FakeAlignedMemory;
		}

		delete(): void {
			deletions.push(this.id);
		}
	}

	class FakeTranslationModel {
		id: string;

		constructor() {
			if (failModelConstruction) {
				failModelConstruction = false;
				throw new Error('incompatible model format');
			}
			this.id = `model-${creations.length + 1}`;
			creations.push(this.id);
		}

		delete(): void {
			if (failModelDeletion) {
				failModelDeletion = false;
				throw new Error('model delete failed');
			}
			deletions.push(this.id);
		}
	}

	return {
		module: {
			AlignedMemory: FakeAlignedMemory as unknown as BergamotModule['AlignedMemory'],
			AlignedMemoryList: FakeAlignedMemoryList as unknown as BergamotModule['AlignedMemoryList'],
			TranslationModel: FakeTranslationModel as unknown as BergamotModule['TranslationModel'],
		} as unknown as BergamotModule,
		deletions,
		creations,
		failNextModelConstruction: () => {
			failModelConstruction = true;
		},
		failNextModelDeletion: () => {
			failModelDeletion = true;
		},
	};
}

function makePayload(overrides: Partial<WorkerModelLoadPayload> = {}): WorkerModelLoadPayload {
	return {
		modelId: 'en-es',
		sourceLanguage: 'en',
		targetLanguage: 'es',
		files: [
			{ role: 'model', data: new ArrayBuffer(16), alignment: 256 },
			{ role: 'lex', data: new ArrayBuffer(8), alignment: 64 },
			{ role: 'vocab', data: new ArrayBuffer(4), alignment: 64 },
		],
		...overrides,
	};
}

describe('ModelRegistry', () => {
	it('loads a model and registers it', () => {
		const harness = createFakeModule();
		const registry = new ModelRegistry(harness.module);

		const outcome = registry.load(makePayload());

		expect(outcome).toEqual({ modelId: 'en-es', reused: false });
		expect(registry.has('en-es')).toBe(true);
		expect(registry.size).toBe(1);
		expect(registry.loadedModelIds()).toEqual(['en-es']);
	});

	it('reuses an already loaded model without allocating again', () => {
		const harness = createFakeModule();
		const registry = new ModelRegistry(harness.module);

		registry.load(makePayload());
		const creationsAfterFirstLoad = harness.creations.length;

		const outcome = registry.load(makePayload());

		expect(outcome).toEqual({ modelId: 'en-es', reused: true });
		expect(harness.creations.length).toBe(creationsAfterFirstLoad);
		expect(registry.size).toBe(1);
	});

	it('rejects a duplicate load for a different language pair', () => {
		const harness = createFakeModule();
		const registry = new ModelRegistry(harness.module);

		registry.load(makePayload());

		expect(() =>
			registry.load(makePayload({ sourceLanguage: 'de', targetLanguage: 'en' })),
		).toThrowError(/already loaded for en-es/);
		expect(registry.size).toBe(1);
	});

	it('rejects a duplicate load with different file contents', () => {
		const harness = createFakeModule();
		const registry = new ModelRegistry(harness.module);

		registry.load(makePayload());

		expect(() =>
			registry.load(
				makePayload({
					files: [
						{ role: 'model', data: new ArrayBuffer(32), alignment: 256 },
						{ role: 'lex', data: new ArrayBuffer(8), alignment: 64 },
						{ role: 'vocab', data: new ArrayBuffer(4), alignment: 64 },
					],
				}),
			),
		).toThrowError(/different "model" file contents/);
		expect(registry.size).toBe(1);
	});

	it('rejects a duplicate load with a different model configuration', () => {
		const harness = createFakeModule();
		const registry = new ModelRegistry(harness.module);

		registry.load(makePayload());

		expect(() => registry.load(makePayload({ config: 'beam-size: 2' }))).toThrowError(
			/already loaded with a different configuration/,
		);
		expect(registry.size).toBe(1);
	});

	it('unloads a model and releases the translation model before its buffers', () => {
		const harness = createFakeModule();
		const registry = new ModelRegistry(harness.module);

		registry.load(makePayload());
		expect(registry.unload('en-es')).toBe(true);

		expect(registry.has('en-es')).toBe(false);
		expect(harness.deletions.length).toBeGreaterThan(0);

		const modelDeletionIndexes = harness.deletions
			.map((id, index) => (id.startsWith('model-') ? index : -1))
			.filter((index) => index >= 0);
		const vocabListDeletionIndexes = harness.deletions
			.map((id, index) => (id === 'vocab-list' ? index : -1))
			.filter((index) => index >= 0);
		const memoryDeletionIndexes = harness.deletions
			.map((id, index) => (id.startsWith('memory-') ? index : -1))
			.filter((index) => index >= 0);

		expect(modelDeletionIndexes.length).toBe(1);
		expect(vocabListDeletionIndexes.length).toBe(1);
		expect(memoryDeletionIndexes.length).toBe(3);
		expect(Math.max(...modelDeletionIndexes)).toBeLessThan(Math.max(...vocabListDeletionIndexes));
		expect(Math.max(...vocabListDeletionIndexes)).toBeLessThan(Math.min(...memoryDeletionIndexes));
	});

	it('unloading an unknown model returns false', () => {
		const harness = createFakeModule();
		const registry = new ModelRegistry(harness.module);

		expect(registry.unload('missing')).toBe(false);
	});

	it('cleans up allocated memory when model construction fails', () => {
		const harness = createFakeModule();
		harness.failNextModelConstruction();
		const registry = new ModelRegistry(harness.module);

		expect(() => registry.load(makePayload())).toThrowError(/Failed to load model "en-es"/);

		expect(registry.size).toBe(0);
		expect(harness.deletions.filter((id) => id.startsWith('memory-')).length).toBe(3);
		expect(harness.deletions.filter((id) => id === 'vocab-list').length).toBe(1);
	});

	it('rejects files with unexpected alignment for a known role', () => {
		const harness = createFakeModule();
		const registry = new ModelRegistry(harness.module);

		expect(() =>
			registry.load(
				makePayload({
					files: [{ role: 'model', data: new ArrayBuffer(16), alignment: 64 }],
				}),
			),
		).toThrowError(/requires alignment 256/);
		expect(registry.size).toBe(0);
	});

	it('fills the vocab list from srcvocab and trgvocab when no shared vocab exists', () => {
		const harness = createFakeModule();
		const registry = new ModelRegistry(harness.module);

		const outcome = registry.load(
			makePayload({
				modelId: 'de-en',
				sourceLanguage: 'de',
				targetLanguage: 'en',
				files: [
					{ role: 'model', data: new ArrayBuffer(16), alignment: 256 },
					{ role: 'lex', data: new ArrayBuffer(8), alignment: 64 },
					{ role: 'srcvocab', data: new ArrayBuffer(4), alignment: 64 },
					{ role: 'trgvocab', data: new ArrayBuffer(4), alignment: 64 },
				],
			}),
		);

		expect(outcome.reused).toBe(false);
		expect(registry.has('de-en')).toBe(true);
	});

	it('disposeAll releases every model', () => {
		const harness = createFakeModule();
		const registry = new ModelRegistry(harness.module);

		registry.load(makePayload({ modelId: 'en-es' }));
		registry.load(makePayload({ modelId: 'en-fr' }));
		registry.disposeAll();

		expect(registry.size).toBe(0);
		expect(harness.deletions.filter((id) => id.startsWith('model-')).length).toBe(2);
		expect(harness.deletions.filter((id) => id.startsWith('memory-')).length).toBe(6);
	});

	it('disposeAll releases remaining models when one model fails to delete', () => {
		const harness = createFakeModule();
		const registry = new ModelRegistry(harness.module);

		registry.load(makePayload({ modelId: 'en-es' }));
		registry.load(makePayload({ modelId: 'en-fr' }));
		harness.failNextModelDeletion();

		expect(() => registry.disposeAll()).toThrowError(/Model cleanup failed for 1 model/);

		expect(registry.size).toBe(0);
		expect(harness.deletions.filter((id) => id.startsWith('memory-')).length).toBe(6);
	});

	it('releases the remaining resources when the model delete fails', () => {
		const harness = createFakeModule();
		const registry = new ModelRegistry(harness.module);

		registry.load(makePayload());
		harness.failNextModelDeletion();

		expect(() => registry.unload('en-es')).toThrowError(/Incomplete cleanup of model "en-es"/);

		expect(registry.has('en-es')).toBe(false);
		expect(harness.deletions.filter((id) => id === 'vocab-list').length).toBe(1);
		expect(harness.deletions.filter((id) => id.startsWith('memory-')).length).toBe(3);
	});

	it('keeps the buffer ownership contract on duplicate load: incoming buffers stay intact', () => {
		const harness = createFakeModule();
		const registry = new ModelRegistry(harness.module);

		const modelData = new ArrayBuffer(16);
		registry.load(makePayload());

		const duplicatePayload = makePayload({
			files: [
				{ role: 'model', data: modelData, alignment: 256 },
				{ role: 'lex', data: new ArrayBuffer(8), alignment: 64 },
				{ role: 'vocab', data: new ArrayBuffer(4), alignment: 64 },
			],
		});
		registry.load(duplicatePayload);

		expect(modelData.byteLength).toBe(16);
	});
});
