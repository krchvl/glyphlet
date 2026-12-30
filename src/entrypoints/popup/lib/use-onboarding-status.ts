import { useEffect, useState } from 'react';

import { clearOnboardingPending, readOnboardingPending } from './onboarding';

// `null` means the stored flag has not been read yet: the popup holds its splash
// until then, so the flow never flashes in front of a returning user.
export type OnboardingStatus = {
	pending: boolean | null;
	complete: () => void;
};

export function useOnboardingStatus(): OnboardingStatus {
	const [pending, setPending] = useState<boolean | null>(null);

	useEffect(() => {
		let cancelled = false;

		void readOnboardingPending()
			.then((stored) => {
				if (!cancelled) {
					setPending(stored);
				}
			})
			// An unreadable flag must not trap the popup behind the flow: a failed
			// read is treated as a returning user.
			.catch(() => {
				if (!cancelled) {
					setPending(false);
				}
			});

		return () => {
			cancelled = true;
		};
	}, []);

	return {
		pending,
		complete: () => {
			setPending(false);
			void clearOnboardingPending().catch(() => undefined);
		},
	};
}
