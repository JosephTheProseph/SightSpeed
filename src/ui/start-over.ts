import { el } from './dom.ts';

/** Says what deleting a player's progress means, and asks if they are sure. `tests` is how much there is, in words, and `everywhere` whether an account has it too. */
export function sureToDelete(dialog: HTMLDialogElement, tests: string, everywhere = false): Promise<boolean> {
  dialog.replaceChildren(
    el('h2', { id: 'start-over-title' }, 'Are you sure you want to delete all your progress data?'),
    el('p', {}, `This lets you start over. ${tests}, your streaks and what is known about your weak keys and intervals will be gone for good${everywhere ? ', here and in your account' : ''}.`),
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
