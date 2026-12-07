/** Asks the browser to confirm leaving the page while `shouldGuard` holds; returns the cleanup. */
export function guardPageUnload(shouldGuard: () => boolean): () => void {
	const handleBeforeUnload = (event: BeforeUnloadEvent) => {
		if (!shouldGuard()) {
			return;
		}
		event.preventDefault();
		// Deprecated, but older browsers only show the prompt when returnValue is set.
		event.returnValue = true;
	};
	window.addEventListener('beforeunload', handleBeforeUnload);
	return () => window.removeEventListener('beforeunload', handleBeforeUnload);
}
