export function setButtonLabel(button: HTMLButtonElement, chinese: string, english: string) {
  const label = button.querySelector('.action-label')!;
  label.firstElementChild!.textContent = chinese;
  label.lastElementChild!.textContent = english;
  if (button.hasAttribute('title')) button.title = chinese + ' / ' + english;
}
