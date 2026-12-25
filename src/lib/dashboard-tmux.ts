/**
 * The words the tmux of the SSH machines shares (requirements.md #98). The Dashboard's tmux section was taken out by
 * requirements.md #129 契約3; what stays is used by the Sessions panel, the remote tmux tabs and File ▸ SSH Machines….
 */

/** 契約13: the line of a machine without tmux (Rust's `REMOTE_TMUX_NOT_INSTALLED_MESSAGE`). */
export const REMOTE_TMUX_NOT_INSTALLED_MESSAGE = 'tmux is not installed on this machine.';
/** 契約11: File ▸ SSH Machines… tells the window in front to open the sheet (Rust's `MENU_SSH_MACHINES_EVENT`). */
export const MENU_SSH_MACHINES_EVENT = 'menu_ssh_machines';
