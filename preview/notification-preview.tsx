import '@fontsource-variable/inter';

import { Check, CircleX, Info, LoaderCircle, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactElement } from 'react';
import React from 'react';
import ReactDOM from 'react-dom/client';

import '@/shared/styles/tokens.css';
import '@/shared/styles/base.css';
import { cx } from '@/shared/ui';

import './preview.css';
import './notification-preview.css';

type NotificationKind = 'progress' | 'success' | 'warning' | 'error' | 'info';

interface NotificationAction {
	label: string;
	onClick: () => void;
}

function KindIcon({ kind }: { kind: NotificationKind }): ReactElement {
	switch (kind) {
		case 'progress':
			return <LoaderCircle className="gl-demo-spin" size={16} aria-hidden="true" />;
		case 'success':
			return <Check size={16} aria-hidden="true" />;
		case 'warning':
			return <TriangleAlert size={16} aria-hidden="true" />;
		case 'error':
			return <CircleX size={16} aria-hidden="true" />;
		case 'info':
			return <Info size={16} aria-hidden="true" />;
	}
}

interface DemoControl {
	label: string;
	onClick: () => void;
}

function DemoControls({ actions }: { actions: DemoControl[] }) {
	return (
		<div className="preview-controls">
			{actions.map((action) => (
				<button key={action.label} type="button" onClick={action.onClick}>
					{action.label}
				</button>
			))}
		</div>
	);
}

function DemoSection(props: {
	tag: string;
	title: string;
	note: ReactElement;
	controls: DemoControl[];
}) {
	return (
		<section className="gl-demo-section">
			<span className="gl-demo-section__tag">{props.tag}</span>

			<h2>{props.title}</h2>

			<p className="gl-demo-section__note">{props.note}</p>

			<DemoControls actions={props.controls} />
		</section>
	);
}

/* Variants 1 + 2: stacked morphing pills */

interface StackToast {
	id: number;
	kind: NotificationKind;
	message: string;
	action: NotificationAction | null;
	remainingMs: number | null;
	lifetimeMs: number;
}

const STACK_TICK_MS = 100;
const STACK_GAP_PX = 8;
const STACK_COLLAPSED_STEP_PX = 12;
const STACK_TRANSLATED_LIFETIME_MS = 5200;
const STACK_PARTIAL_LIFETIME_MS = 6500;
const STACK_UNDO_LIFETIME_MS = 6500;
const STACK_MAX_KEPT = 3;
const STACK_SWIPE_DISTANCE_PX = 90;
const STACK_SWIPE_VELOCITY = 0.6;
const STACK_DISMISS_MS = 220;
const STACK_FALLBACK_HEIGHT_PX = 44;

const STACK_ENTRY_DURATION_MS = 560;
const STACK_ENTRY_APPEAR_POINT = 0.42;
const STACK_ENTRY_COMPACT_HEIGHT_PX = 30;
const STACK_MORPH_DURATION_MS = 340;
const NOTIFY_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';

function prefersReducedMotion(): boolean {
	return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function animateToastEntry(card: HTMLElement, size: { width: number; height: number }): void {
	if (prefersReducedMotion()) {
		return;
	}

	card.animate(
		[
			{
				opacity: 0,
				transform: 'translateY(12px)',
				height: `${STACK_ENTRY_COMPACT_HEIGHT_PX}px`,
			},
			{
				opacity: 1,
				transform: 'translateY(0)',
				height: `${STACK_ENTRY_COMPACT_HEIGHT_PX}px`,
				offset: STACK_ENTRY_APPEAR_POINT,
			},
			{
				opacity: 1,
				transform: 'translateY(0)',
				height: `${size.height}px`,
			},
		],
		{ duration: STACK_ENTRY_DURATION_MS, easing: NOTIFY_EASE },
	);
}

function animateToastMorph(
	card: HTMLElement,
	previous: { width: number; height: number },
	next: { width: number; height: number },
): void {
	if (prefersReducedMotion()) {
		return;
	}

	card.animate(
		[
			{ width: `${previous.width}px`, height: `${previous.height}px` },
			{ width: `${next.width}px`, height: `${next.height}px` },
		],
		{ duration: STACK_MORPH_DURATION_MS, easing: NOTIFY_EASE },
	);
}

function StackDemo() {
	const [toasts, setToasts] = useState<StackToast[]>([]);
	const [hovered, setHovered] = useState(false);
	const [heights, setHeights] = useState<Record<number, number>>({});
	const [drag, setDrag] = useState<{ id: number; dx: number } | null>(null);

	const nextIdRef = useRef(1);
	const zoneRef = useRef<HTMLDivElement | null>(null);
	const cardSizesRef = useRef<Map<number, { width: number; height: number }>>(new Map());
	const hoveredRef = useRef(false);
	const heightsKeyRef = useRef('');
	const dragRef = useRef<{
		id: number;
		startX: number;
		dx: number;
		prevDx: number;
		prevTime: number;
		velocity: number;
	} | null>(null);
	const timersRef = useRef<number[]>([]);

	useEffect(() => {
		hoveredRef.current = hovered;
	}, [hovered]);

	const clearTimers = useCallback(() => {
		for (const timerId of timersRef.current) {
			window.clearTimeout(timerId);
		}

		timersRef.current = [];
	}, []);

	useEffect(() => clearTimers, [clearTimers]);

	const pushToast = useCallback(
		(
			kind: NotificationKind,
			message: string,
			options: {
				lifetimeMs?: number;
				action?: (id: number) => NotificationAction;
			} = {},
		) => {
			const id = nextIdRef.current;
			nextIdRef.current += 1;

			setToasts((current) => [
				...current.slice(-(STACK_MAX_KEPT - 1)),
				{
					id,
					kind,
					message,
					action: options.action?.(id) ?? null,
					remainingMs: options.lifetimeMs ?? null,
					lifetimeMs: options.lifetimeMs ?? 0,
				},
			]);

			return id;
		},
		[],
	);

	const updateToast = useCallback((id: number, patch: Partial<Omit<StackToast, 'id'>>) => {
		setToasts((current) =>
			current.map((toast) => (toast.id === id ? { ...toast, ...patch } : toast)),
		);
	}, []);

	const dismissToast = useCallback((id: number) => {
		setToasts((current) => current.filter((toast) => toast.id !== id));
	}, []);

	const hasToasts = toasts.length > 0;

	useEffect(() => {
		if (!hasToasts) {
			return;
		}

		const interval = window.setInterval(() => {
			if (hoveredRef.current) {
				return;
			}

			setToasts((current) => {
				let changed = false;
				const next: StackToast[] = [];

				for (const toast of current) {
					if (toast.remainingMs === null) {
						next.push(toast);
						continue;
					}

					const remaining = toast.remainingMs - STACK_TICK_MS;

					if (remaining <= 0) {
						changed = true;
						continue;
					}

					next.push({ ...toast, remainingMs: remaining });
					changed = true;
				}

				return changed ? next : current;
			});
		}, STACK_TICK_MS);

		return () => window.clearInterval(interval);
	}, [hasToasts]);

	useLayoutEffect(() => {
		const zone = zoneRef.current;

		if (zone === null) {
			return;
		}

		const nextHeights: Record<number, number> = {};

		for (const element of zone.querySelectorAll<HTMLElement>('[data-toast-id]')) {
			const id = Number(element.dataset.toastId);
			const card = element.querySelector<HTMLElement>('.gl-stack-pill');

			if (Number.isNaN(id) || card === null) {
				continue;
			}

			const size = { width: card.offsetWidth, height: card.offsetHeight };
			const previous = cardSizesRef.current.get(id);
			cardSizesRef.current.set(id, size);
			nextHeights[id] = size.height;

			if (previous === undefined) {
				animateToastEntry(card, size);
			} else if (previous.width !== size.width || previous.height !== size.height) {
				animateToastMorph(card, previous, size);
			}
		}

		const key = JSON.stringify(nextHeights);

		if (key === heightsKeyRef.current) {
			return;
		}

		heightsKeyRef.current = key;
		setHeights(nextHeights);
	}, [toasts]);

	const onFrontPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
		const frontToast = toasts.at(-1);

		if (frontToast === undefined || event.button !== 0) {
			return;
		}

		event.currentTarget.setPointerCapture(event.pointerId);

		dragRef.current = {
			id: frontToast.id,
			startX: event.clientX,
			dx: 0,
			prevDx: 0,
			prevTime: event.timeStamp,
			velocity: 0,
		};
		setDrag({ id: frontToast.id, dx: 0 });
	};

	const onFrontPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
		const state = dragRef.current;

		if (state === null) {
			return;
		}

		const dx = event.clientX - state.startX;
		const elapsed = event.timeStamp - state.prevTime;

		if (elapsed > 0) {
			state.velocity = (dx - state.prevDx) / elapsed;
			state.prevDx = dx;
			state.prevTime = event.timeStamp;
		}

		state.dx = dx;
		setDrag({ id: state.id, dx });
	};

	const onFrontPointerCancel = () => {
		dragRef.current = null;
		setDrag(null);
	};

	const onFrontPointerUp = () => {
		const state = dragRef.current;
		dragRef.current = null;

		if (state === null) {
			setDrag(null);
			return;
		}

		const shouldDismiss =
			Math.abs(state.dx) > STACK_SWIPE_DISTANCE_PX ||
			Math.abs(state.velocity) > STACK_SWIPE_VELOCITY;

		setDrag(null);

		if (!shouldDismiss) {
			return;
		}

		const element =
			zoneRef.current?.querySelector<HTMLElement>(`[data-toast-id="${state.id}"]`) ?? null;
		const direction = Math.sign(state.dx) || 1;

		element?.animate(
			[
				{ opacity: 1, transform: element.style.transform },
				{
					opacity: 0,
					transform: `translate(calc(-50% + ${direction * 360}px), 0) rotate(${direction * 12}deg)`,
				},
			],
			{ duration: STACK_DISMISS_MS, easing: 'cubic-bezier(0.4, 0, 1, 1)' },
		);

		const timerId = window.setTimeout(() => {
			dismissToast(state.id);
		}, STACK_DISMISS_MS);
		timersRef.current.push(timerId);
	};

	const runScenario = useCallback(() => {
		clearTimers();
		setToasts([]);

		const id = pushToast('progress', 'Downloading the translation model…');

		timersRef.current.push(
			window.setTimeout(() => {
				updateToast(id, { kind: 'progress', message: 'Translating…' });
			}, 1900),
		);

		timersRef.current.push(
			window.setTimeout(() => {
				updateToast(id, {
					kind: 'success',
					message: 'Page translated.',
					remainingMs: STACK_TRANSLATED_LIFETIME_MS,
					lifetimeMs: STACK_TRANSLATED_LIFETIME_MS,
				});
			}, 3600),
		);
	}, [clearTimers, pushToast, updateToast]);

	const expanded = hovered && toasts.length > 1;
	const ordered = [...toasts].reverse();

	const layouts: { toast: StackToast; position: number; offset: number; isFront: boolean }[] = [];
	let accumulatedOffset = 0;

	for (let position = 0; position < ordered.length; position += 1) {
		const toast = ordered[position];

		if (toast === undefined) {
			continue;
		}

		const height = heights[toast.id] ?? STACK_FALLBACK_HEIGHT_PX;

		layouts.push({ toast, position, offset: accumulatedOffset, isFront: position === 0 });
		accumulatedOffset += expanded ? height + STACK_GAP_PX : STACK_COLLAPSED_STEP_PX;
	}

	const frontToast = toasts.at(-1);
	const frontHeight =
		frontToast !== undefined ? (heights[frontToast.id] ?? STACK_FALLBACK_HEIGHT_PX) : 0;
	const containerHeight = expanded
		? layouts.reduce(
				(total, layout) => total + (heights[layout.toast.id] ?? STACK_FALLBACK_HEIGHT_PX),
				0,
			) +
			STACK_GAP_PX * Math.max(0, toasts.length - 1)
		: frontHeight;

	const stackToasts = layouts.map((layout) => {
		const { toast, position, offset, isFront } = layout;
		const scale = expanded ? 1 : Math.max(0.82, 1 - position * 0.06);
		const blur = expanded ? 0 : Math.min(6, position * 1.4);
		const opacity = expanded ? 1 : Math.max(0.35, 1 - position * 0.28);
		const isDragging = drag !== null && drag.id === toast.id;
		const dragDx = isDragging ? (drag?.dx ?? 0) : 0;

		const transform = isDragging
			? `translate(calc(-50% + ${dragDx}px), ${-offset}px) rotate(${dragDx * 0.04}deg)`
			: `translate(-50%, ${-offset}px) scale(${scale})`;

		return (
			<div
				key={toast.id}
				data-toast-id={toast.id}
				className={cx('gl-stack-toast', isDragging && 'gl-stack-toast--dragging')}
				style={{
					transform,
					filter: blur > 0 ? `blur(${blur}px)` : undefined,
					opacity,
					zIndex: layouts.length - position,
				}}
				onPointerDown={isFront ? onFrontPointerDown : undefined}
				onPointerMove={isFront ? onFrontPointerMove : undefined}
				onPointerUp={isFront ? onFrontPointerUp : undefined}
				onPointerCancel={isFront ? onFrontPointerCancel : undefined}
			>
				<div className="gl-stack-pill" role={toast.kind === 'error' ? 'alert' : 'status'}>
					<span className={cx('gl-stack-pill__icon', `gl-stack-pill__icon--${toast.kind}`)}>
						<KindIcon kind={toast.kind} />
					</span>

					<span>{toast.message}</span>

					{toast.action !== null && (
						<button type="button" className="gl-stack-pill__action" onClick={toast.action.onClick}>
							{toast.action.label}
						</button>
					)}
				</div>
			</div>
		);
	});

	return (
		<>
			<DemoSection
				tag="Variants 1 + 2"
				title="Stacked morphing pills"
				note={
					<>
						The status pill from variant 2, placed into the receding pile of variant 1: pills stack
						in the bottom-center, the newest in front while older ones scale down, blur, and fade.
						Each pill enters in two stages — it appears compact, then unfolds into its full size —
						and smoothly reshapes whenever its content changes. Hovering the pile expands it and
						pauses the timers; the front pill swipes away. Errors carry a Retry action.
					</>
				}
				controls={[
					{ label: 'Full scenario', onClick: runScenario },
					{
						label: 'Downloading the model…',
						onClick: () => pushToast('progress', 'Downloading the translation model…'),
					},
					{ label: 'Translating…', onClick: () => pushToast('progress', 'Translating…') },
					{
						label: 'Page translated',
						onClick: () =>
							pushToast('success', 'Page translated.', {
								lifetimeMs: STACK_TRANSLATED_LIFETIME_MS,
							}),
					},
					{
						label: 'Partial result',
						onClick: () =>
							pushToast('warning', 'Some parts of the page could not be translated.', {
								lifetimeMs: STACK_PARTIAL_LIFETIME_MS,
							}),
					},
					{
						label: 'Failed + Retry',
						onClick: () => {
							const id = pushToast('error', 'Translation failed. Try again.');

							updateToast(id, {
								action: {
									label: 'Retry',
									onClick: () => {
										dismissToast(id);
										pushToast('progress', 'Translating…');
									},
								},
							});
						},
					},
					{
						label: 'Never translate + Undo',
						onClick: () =>
							pushToast('info', 'Never translate English.', {
								lifetimeMs: STACK_UNDO_LIFETIME_MS,
								action: (toastId) => ({
									label: 'Undo',
									onClick: () => dismissToast(toastId),
								}),
							}),
					},
					{
						label: 'Clear',
						onClick: () => {
							clearTimers();
							setToasts([]);
						},
					},
				]}
			/>

			<div
				ref={zoneRef}
				className="gl-stack-zone"
				style={{ height: containerHeight }}
				onPointerOver={() => setHovered(true)}
				onPointerOut={(event) => {
					if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
						setHovered(false);
					}
				}}
			>
				{stackToasts}
			</div>
		</>
	);
}

/* Variant 3: glass pill with a countdown ring */

interface GlassToast {
	id: number;
	kind: NotificationKind;
	message: string;
	action: NotificationAction | null;
	lifetimeMs: number | null;
}

const GLASS_LIFETIME_MS = 5000;
const GLASS_SWIPE_DISTANCE_PX = 90;
const GLASS_SWIPE_VELOCITY = 0.6;
const GLASS_FLY_OUT_MS = 240;

function GlassDemo() {
	const [toast, setToast] = useState<GlassToast | null>(null);
	const [exiting, setExiting] = useState(false);
	const [drag, setDrag] = useState<{ dx: number } | null>(null);

	const nextIdRef = useRef(1);
	const glassRef = useRef<HTMLDivElement | null>(null);
	const dragRef = useRef<{
		startX: number;
		dx: number;
		prevDx: number;
		prevTime: number;
		velocity: number;
	} | null>(null);
	const timersRef = useRef<number[]>([]);

	const clearTimers = useCallback(() => {
		for (const timerId of timersRef.current) {
			window.clearTimeout(timerId);
		}

		timersRef.current = [];
	}, []);

	useEffect(() => clearTimers, [clearTimers]);

	const dismiss = useCallback(() => {
		setExiting(true);

		const timerId = window.setTimeout(() => {
			setToast(null);
			setExiting(false);
		}, 220);
		timersRef.current.push(timerId);
	}, []);

	const show = useCallback(
		(
			kind: NotificationKind,
			message: string,
			lifetimeMs: number | null,
			action?: (id: number) => NotificationAction,
		) => {
			clearTimers();
			setExiting(false);

			const id = nextIdRef.current;
			nextIdRef.current += 1;

			setToast({ id, kind, message, action: action?.(id) ?? null, lifetimeMs });
		},
		[clearTimers],
	);

	useEffect(() => {
		if (toast === null || toast.lifetimeMs === null) {
			return;
		}

		if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
			return;
		}

		const timerId = window.setTimeout(() => dismiss(), toast.lifetimeMs);

		return () => window.clearTimeout(timerId);
	}, [toast, dismiss]);

	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.button !== 0 || exiting) {
			return;
		}

		event.currentTarget.setPointerCapture(event.pointerId);

		dragRef.current = {
			startX: event.clientX,
			dx: 0,
			prevDx: 0,
			prevTime: event.timeStamp,
			velocity: 0,
		};
		setDrag({ dx: 0 });
	};

	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const state = dragRef.current;

		if (state === null) {
			return;
		}

		const dx = event.clientX - state.startX;
		const elapsed = event.timeStamp - state.prevTime;

		if (elapsed > 0) {
			state.velocity = (dx - state.prevDx) / elapsed;
			state.prevDx = dx;
			state.prevTime = event.timeStamp;
		}

		state.dx = dx;
		setDrag({ dx });
	};

	const onPointerCancel = () => {
		dragRef.current = null;
		setDrag(null);
	};

	const onPointerUp = () => {
		const state = dragRef.current;
		dragRef.current = null;

		if (state === null) {
			setDrag(null);
			return;
		}

		const shouldDismiss =
			Math.abs(state.dx) > GLASS_SWIPE_DISTANCE_PX ||
			Math.abs(state.velocity) > GLASS_SWIPE_VELOCITY;

		setDrag(null);

		if (!shouldDismiss) {
			return;
		}

		const element = glassRef.current;
		const direction = Math.sign(state.dx) || 1;

		element?.animate(
			[
				{ opacity: 1, transform: element.style.transform },
				{
					opacity: 0,
					transform: `translateX(${direction * 340}px) rotate(${direction * 12}deg)`,
				},
			],
			{ duration: GLASS_FLY_OUT_MS, easing: 'cubic-bezier(0.4, 0, 1, 1)' },
		);

		const timerId = window.setTimeout(() => {
			setToast(null);
			setExiting(false);
		}, GLASS_FLY_OUT_MS);
		timersRef.current.push(timerId);
	};

	const ringLifetime = toast?.lifetimeMs ?? null;

	const ringStyle =
		ringLifetime !== null
			? ({ '--gl-glass-lifetime': `${ringLifetime}ms` } as CSSProperties)
			: undefined;

	return (
		<>
			<DemoSection
				tag="Variant 3"
				title="Glass pill with countdown"
				note={
					<>
						A translucent pill that picks up whatever is behind it (backdrop blur + saturation), so
						it reads on any page. Spring entry, drag-to-dismiss with tilt, and a conic-gradient
						countdown ring (@property) around the icon — hovering pauses it. Suited to one-off
						confirmations such as &quot;Never translate&quot; with Undo.
					</>
				}
				controls={[
					{
						label: 'Original restored',
						onClick: () => show('success', 'Original page restored.', GLASS_LIFETIME_MS),
					},
					{
						label: 'Never translate + Undo',
						onClick: () =>
							show('info', 'Never translate English.', GLASS_LIFETIME_MS, () => ({
								label: 'Undo',
								onClick: () => dismiss(),
							})),
					},
					{
						label: 'Partial result',
						onClick: () =>
							show('warning', 'Some parts of the page could not be translated.', GLASS_LIFETIME_MS),
					},
					{
						label: 'Failed + Retry',
						onClick: () =>
							show('error', 'Translation failed. Try again.', null, () => ({
								label: 'Retry',
								onClick: () => dismiss(),
							})),
					},
				]}
			/>

			<div className="gl-glass-zone">
				{toast !== null && (
					<div
						ref={glassRef}
						className={cx(
							'gl-glass',
							'gl-glass--enter',
							exiting && 'gl-glass--exit',
							drag !== null && 'gl-glass--dragging',
						)}
						style={
							drag !== null
								? { transform: `translateX(${drag.dx}px) rotate(${drag.dx * 0.045}deg)` }
								: undefined
						}
						onAnimationEnd={(event) => {
							if (event.animationName === 'gl-glass-countdown') {
								dismiss();
							}
						}}
						onPointerDown={onPointerDown}
						onPointerMove={onPointerMove}
						onPointerUp={onPointerUp}
						onPointerCancel={onPointerCancel}
					>
						{ringLifetime !== null ? (
							<span
								className={cx('gl-glass__ring', `gl-glass__ring--${toast.kind}`)}
								style={ringStyle}
							>
								<span className={cx('gl-demo-toast__icon', `gl-demo-toast__icon--${toast.kind}`)}>
									<KindIcon kind={toast.kind} />
								</span>
							</span>
						) : (
							<span className={cx('gl-demo-toast__icon', `gl-demo-toast__icon--${toast.kind}`)}>
								<KindIcon kind={toast.kind} />
							</span>
						)}

						<div className="gl-glass__body">
							<span className="gl-glass__message">{toast.message}</span>

							{toast.action !== null && (
								<button
									type="button"
									className="gl-demo-toast__action"
									onClick={toast.action.onClick}
								>
									{toast.action.label}
								</button>
							)}
						</div>
					</div>
				)}
			</div>
		</>
	);
}

/* Preview page */

export function Preview() {
	const [theme, setTheme] = useState<'light' | 'dark'>('light');

	useEffect(() => {
		document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : '';
	}, [theme]);

	return (
		<div className="preview-page">
			<header className="preview-header">
				<div className="preview-header__brand">Aurora Notes</div>

				<nav className="preview-header__nav" aria-label="Preview navigation">
					<button type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
						{theme === 'dark' ? 'Light page' : 'Dark page'}
					</button>
				</nav>
			</header>

			<main className="preview-article">
				<p className="preview-kicker">Glyphlet · notification system preview</p>

				<h1>Notifications for page translation</h1>

				<p className="preview-lede">
					Three interaction concepts for the messages the product already shows today: model
					download, translating, page translated, partial results, failures with retry, and the
					never-translate confirmation. Each concept is live — fire the scenarios and interact with
					the notifications.
				</p>

				<StackDemo />

				<GlassDemo />
			</main>
		</div>
	);
}

ReactDOM.createRoot(document.getElementById('root')!).render(
	<React.StrictMode>
		<Preview />
	</React.StrictMode>,
);
