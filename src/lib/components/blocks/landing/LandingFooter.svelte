<script lang="ts">
	import LogoMark from '$lib/components/blocks/navbar/LogoMark.svelte';
	import * as m from '$lib/paraglide/messages.js';
</script>

<footer class="landing-footer" aria-label={m.landing_footer_label()}>
	<!-- The HTML wrapper carries the bob: Chrome animates SVG elements on the main thread. -->
	<span
		class="footer-doodle motion-safe:animate-bob"
		style:animation-duration="5s"
		aria-hidden="true"
	>
		<svg viewBox="0 0 24 24">
			<path
				d="M12 0 C13 7 17 11 24 12 C17 13 13 17 12 24 C11 17 7 13 0 12 C7 11 11 7 12 0 Z"
				fill="currentColor"
			/>
		</svg>
	</span>
	<div
		class="mx-auto flex max-w-[var(--content-max-width)] flex-wrap items-center gap-6 px-4 py-12 md:px-8"
	>
		<LogoMark />
		<p class="footer-tagline">
			{m.landing_footer_author()}
		</p>
	</div>
</footer>

<style>
	.landing-footer {
		position: relative;
		overflow: hidden;
		background: var(--footer-bg);
		color: var(--footer-text);
		border-top: var(--border-w) solid var(--footer-bg);
	}

	/* Mockup footer wordmark: white text, footer-tinted mark border */
	.landing-footer :global(.logo) {
		color: #fff;
	}

	.landing-footer :global(.logo-icon-wrap) {
		border-color: var(--footer-text);
	}

	.footer-tagline {
		font-size: 14.5px;
		line-height: var(--leading-relaxed);
		opacity: 0.85;
	}

	.footer-doodle {
		position: absolute;
		top: 14px;
		right: 8%;
		width: 40px;
		opacity: 0.18;
		color: var(--footer-text);
		pointer-events: none;
	}

	.footer-doodle > svg {
		display: block;
		width: 100%;
	}
</style>
