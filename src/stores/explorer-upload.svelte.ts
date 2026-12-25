/**
 * 要件121: the window's one upload line (progress with Stop, or a notice for a few seconds) and whether Stop was
 * pressed. Like `windowUploadQueue`, it lives outside the Explorer component: hiding the EXPLORER and showing it
 * again (the component is made again) shows the send still running, its Stop, and a notice that came meanwhile.
 */
import { flushSync } from 'svelte';
import { UPLOAD_NOTICE_MS, type UploadStatus } from '$lib/explorer-drop';

class WindowUploadStatus {
	/** What the progress line shows (null = no line). */
	status = $state.raw<UploadStatus | null>(null);
	/** Stop was pressed during the current send. */
	stopRequested = false;
	#noticeTimer: ReturnType<typeof setTimeout> | null = null;

	show(status: UploadStatus | null) {
		if (this.#noticeTimer) clearTimeout(this.#noticeTimer);
		this.#noticeTimer = null;
		this.status = status;
		if (status?.kind === 'notice') {
			this.#noticeTimer = setTimeout(() => {
				this.#noticeTimer = null;
				if (this.status === status) this.status = null;
			}, UPLOAD_NOTICE_MS);
		}
	}

	/** A new drop is put in the queue: a notice still showing is from an earlier send and goes away (a running send's progress stays). */
	queued() {
		if (this.status?.kind !== 'notice') return;
		// Gone from the screen at the drop itself (not at the next render), so the old notice is never read as this drop's.
		flushSync(() => this.show(null));
	}

	/** That drop's turn in the queue: Stop is not pressed yet and the earlier send's notice goes away. */
	begin() {
		this.stopRequested = false;
		this.show(null);
	}

	/** Stop on the progress line. */
	stop() {
		this.stopRequested = true;
		this.show(null);
	}
}

export const windowUploadStatus = new WindowUploadStatus();
