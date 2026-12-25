/**
 * A key the IME takes: one pressed while composing, or the one that ends the composition (the Escape that cancels
 * it, the Enter that confirms it), which WebKit sends after compositionend with isComposing false and keyCode 229.
 * Such a key is left to the IME (no preventDefault) and does nothing in the receiver. Only isComposing and keyCode
 * are looked at: no state or time window is kept for the keys right after compositionend (#1026, #1033, #1034).
 */
export function isImeKey(event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>): boolean {
	return event.isComposing || event.keyCode === 229;
}
