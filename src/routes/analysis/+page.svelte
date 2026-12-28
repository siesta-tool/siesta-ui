<script lang="ts">
	import { chevronForward } from 'ionicons/icons';
	import LogTarget from '#lib/components/LogTarget.svelte';
	import { GROUPS, METHODS } from '#lib/features/analysis/methods.js';
</script>

<div class="page">
	<div class="page-head">
		<div>
			<h1>Analysis</h1>
			<p>Measure, compare and model the process recorded in a log.</p>
		</div>
		<LogTarget />
	</div>

	{#each GROUPS as g (g.group)}
		<section>
			<h2>{g.group}</h2>
			<p class="muted">{g.about}</p>
			<div class="methods">
				{#each METHODS.filter((m) => m.group === g.group) as m (m.id)}
					<a class="card method" href="/analysis/{m.id}">
						<span class="icon"><ion-icon icon={m.icon} aria-hidden="true"></ion-icon></span>
						<span class="text">
							<b>{m.title}</b>
							<span class="muted">{m.summary}</span>
						</span>
						<ion-icon class="go" icon={chevronForward} aria-hidden="true"></ion-icon>
					</a>
				{/each}
			</div>
		</section>
	{/each}
</div>

<style>
	section {
		margin-bottom: 28px;
	}
	h2 {
		font-size: 1rem;
		margin: 0;
	}
	section > p {
		margin: 2px 0 12px;
		font-size: 0.88rem;
	}
	.methods {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr));
		gap: 12px;
	}
	.method {
		display: flex;
		align-items: center;
		gap: 14px;
		text-decoration: none;
		color: var(--s-text);
		transition:
			border-color 0.15s,
			transform 0.15s;
	}
	.method:hover {
		border-color: var(--ion-color-primary);
		transform: translateY(-1px);
	}
	.icon {
		display: grid;
		place-items: center;
		flex: none;
		width: 40px;
		height: 40px;
		border-radius: 10px;
		background: rgba(var(--ion-color-primary-rgb), 0.1);
		color: var(--ion-color-primary);
		font-size: 20px;
	}
	.text {
		display: flex;
		flex-direction: column;
		gap: 2px;
		flex: 1;
		font-size: 0.88rem;
	}
	.text b {
		font-size: 0.95rem;
	}
	.go {
		color: var(--s-text-3);
	}
</style>
