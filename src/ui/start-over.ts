import { el } from './dom.ts';

/** Asks whether a player's whole progress should go. `tests` is how much of it there is, in words. True only if they are sure. */
export function sureToDelete(dialog: HTMLDialogElement, tests: string): Promise<boolean> {
  dialog.replaceChildren(
    el('h2', { id: 'start-over-title' }, 'Are you sure you want to delete all your progress data?'),
    el('p', {}, `${tests}, your streaks and what is known about your slow keys will be gone for good.`),
    el('p', { class: 'note' }, 'Your microphone, score style and other settings stay as they are.'),
    el(
      'div',
      { class: 'row end' },
      // This one has the focus, so Enter, the space bar and Escape all keep the data.
      el('button', { class: 'quiet', type: 'button', autofocus: true, click: () => dialog.close() }, 'Keep my data'),
      el('button', { class: 'danger', type: 'button', click: () => dialog.close('delete') }, 'Delete everything'),
    ),
  );
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'delete'), { once: true }));
}
