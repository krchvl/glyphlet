import { describe, expect, it, vi } from 'vitest';
import { createTransport } from '@/shared/transport';
import { createMemoryBus } from '@/shared/transport/channels/memory';
import { createBackgroundController } from '@/background/background-controller';
import { createBackgroundSenderPolicy } from '@/background/sender-policy';
import { createEngineHandlerRegistration } from './register-engine-handlers';
import type { EngineHostAdapter } from './engine-host-adapter';
import { createProtocolError } from '@/shared/messaging/errors';
import type { EngineStatusResult } from '@/shared/messaging/messages';
import type { RequestSender } from '@/shared/transport';

function internalTestSender(): RequestSender {
	const extensionOrigin = new URL(browser.runtime.getURL('/offscreen.html')).origin;

	return {
		extensionId: browser.runtime.id,
		url: `${extensionOrigin}/background.js`,
	};
}

function createFakeAdapter(): EngineHostAdapter {
	return {
		initialize: vi.fn(async () => ({ initialized: true, loadedModelIds: [] })),
		dispose: vi.fn(async () => ({ disposed: true })),
		loadModel: vi.fn(async (payload: { modelId: string }) => ({
			modelId: payload.modelId,
			reused: false,
		})),
		unloadModel: vi.fn(async () => ({ unloaded: true })),
		translate: vi.fn(async (payload: { segments: string[] }) => ({
			segments: payload.segments.map((text, index) => ({ index, text, sentences: [] })),
		})),
		cancelTranslation: vi.fn(async () => ({ cancelled: true })),
		getStatus: vi.fn(async (): Promise<EngineStatusResult> => ({
			status: 'ready',
			loadedModelIds: [],
		})),
		destroy: vi.fn(async () => {}),
	};
}

function createConnectedClient(adapter: EngineHostAdapter) {
	const bus = createMemoryBus();
	const controller = createBackgroundController({
		channel: bus.connect(),
		registerHandlers: createEngineHandlerRegistration(adapter),
		senderPolicy: createBackgroundSenderPolicy(),
	});
	controller.start();

	const client = createTransport(bus.connect({ sender: internalTestSender() }));

	return { controller, client };
}

describe('createEngineHandlerRegistration', () => {
	it('routes engine requests to the adapter', async () => {
		const adapter = createFakeAdapter();
		const { client, controller } = createConnectedClient(adapter);

		await expect(client.send('engine.initialize', {})).resolves.toEqual({
			initialized: true,
			loadedModelIds: [],
		});
		await expect(client.send('engine.dispose', { reason: 'idle' })).resolves.toEqual({
			disposed: true,
		});
		await expect(client.send('engine.status', {})).resolves.toEqual({
			status: 'ready',
			loadedModelIds: [],
		});

		expect(adapter.initialize).toHaveBeenCalledTimes(1);
		expect(adapter.dispose).toHaveBeenCalledWith({ reason: 'idle' });
		expect(adapter.getStatus).toHaveBeenCalledTimes(1);

		client.destroy();
		await controller.destroy();
	});

	it('propagates adapter failures with their original error codes', async () => {
		const adapter = createFakeAdapter();
		adapter.initialize = vi.fn(() =>
			Promise.reject(
				createProtocolError('ENGINE_INITIALIZATION_FAILED', 'The worker failed to start.'),
			),
		);
		const { client, controller } = createConnectedClient(adapter);

		await expect(client.send('engine.initialize', {})).rejects.toMatchObject({
			code: 'ENGINE_INITIALIZATION_FAILED',
		});

		client.destroy();
		await controller.destroy();
	});

	it('invokes and awaits the onDestroy hook once per lifecycle', async () => {
		const bus = createMemoryBus();
		let destroyCalls = 0;
		let releaseDestroy: (() => void) | null = null;
		const destroyGate = new Promise<void>((resolve) => {
			releaseDestroy = resolve;
		});

		const adapter = createFakeAdapter();
		const controller = createBackgroundController({
			channel: bus.connect(),
			registerHandlers: createEngineHandlerRegistration(adapter),
			senderPolicy: createBackgroundSenderPolicy(),
			onDestroy: () => {
				destroyCalls += 1;
				return destroyGate;
			},
		});

		controller.start();

		let destroyed = false;
		const destroyPromise = controller.destroy().then(() => {
			destroyed = true;
		});

		await Promise.resolve();
		await Promise.resolve();
		expect(destroyCalls).toBe(1);
		expect(destroyed).toBe(false);

		releaseDestroy!();
		await destroyPromise;

		await controller.destroy();
		expect(destroyCalls).toBe(1);
	});

	it('does not invoke onDestroy when the controller was never started', async () => {
		let destroyCalls = 0;
		const controller = createBackgroundController({
			senderPolicy: createBackgroundSenderPolicy(),
			onDestroy: () => {
				destroyCalls += 1;
			},
		});

		await controller.destroy();
		expect(destroyCalls).toBe(0);

		controller.start();
		await controller.destroy();
		expect(destroyCalls).toBe(1);
	});

	it('awaits a single cleanup for concurrent destroy calls', async () => {
		let destroyCalls = 0;
		let releaseDestroy: (() => void) | null = null;
		const destroyGate = new Promise<void>((resolve) => {
			releaseDestroy = resolve;
		});

		const controller = createBackgroundController({
			channel: createMemoryBus().connect(),
			senderPolicy: createBackgroundSenderPolicy(),
			onDestroy: () => {
				destroyCalls += 1;
				return destroyGate;
			},
		});
		controller.start();

		const first = controller.destroy();
		const second = controller.destroy();

		await Promise.resolve();
		await Promise.resolve();
		expect(destroyCalls).toBe(1);

		releaseDestroy!();
		await Promise.all([first, second]);

		await controller.destroy();
		expect(destroyCalls).toBe(1);
	});

	it('re-arms the onDestroy hook after a restart', async () => {
		let destroyCalls = 0;
		const controller = createBackgroundController({
			channel: createMemoryBus().connect(),
			senderPolicy: createBackgroundSenderPolicy(),
			onDestroy: () => {
				destroyCalls += 1;
			},
		});

		controller.start();
		await controller.destroy();

		controller.start();
		await controller.destroy();

		expect(destroyCalls).toBe(2);
	});
});
