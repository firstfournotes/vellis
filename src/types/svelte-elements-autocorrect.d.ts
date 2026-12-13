// Svelte の型(svelte/elements)は `autocorrect` を <input> にしか持たない。
// WebKit(Tauri の WKWebView)は <textarea> の autocorrect="off" も効くので、textarea にも足す
// (Issue #823: InstructionDialog の textarea で自動修正を切る)。
import 'svelte/elements';

declare module 'svelte/elements' {
	interface HTMLTextareaAttributes {
		autocorrect?: 'on' | 'off' | '' | undefined | null;
	}
}
