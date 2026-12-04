<!--
	TabContent.wiring.test.ts のフィクスチャ: `Viewer.svelte` の代わりに置く軽い部品。受け取った文書と focused を DOM に写すだけ
	(本物の Viewer は編集面・検索・mermaid などを抱えるので、TabContent の「どの文書を描くか」の配線だけを見るために差し替える)。
-->
<script lang="ts">
	import type { DocumentPayload } from '../../../stores/window-state.svelte';

	let {
		document,
		focused = true
	}: {
		document: DocumentPayload;
		focused?: boolean;
		[key: string]: unknown;
	} = $props();
</script>

<div class="stub-viewer" data-testid="stub-viewer" data-uri={document.uri} data-focused={focused ? 'true' : 'false'}>{document.content}</div>
