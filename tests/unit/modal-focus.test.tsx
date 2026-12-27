import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Modal } from '@/components/ui';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

// Goals, Home, Countdown and Calendar re-render every second and hand the dialog a new onClose each time.
it('keeps the cursor where the user is typing when the page behind re-renders', () => {
  const page = (onClose: () => void) => <Modal open onClose={onClose} title="New goal"><input aria-label="Name" /><textarea aria-label="Description" /></Modal>;
  const { rerender } = render(page(() => undefined));
  act(() => { vi.advanceTimersByTime(50); });
  expect(document.activeElement).toBe(screen.getByLabelText('Name'));

  const description = screen.getByLabelText('Description');
  description.focus();
  const blurred = vi.fn();
  description.addEventListener('blur', blurred);
  const latest = vi.fn();
  for (let second = 0; second < 3; second++) {
    rerender(page(second === 2 ? latest : () => undefined));
    act(() => { vi.advanceTimersByTime(1000); });
  }
  expect(blurred).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(description);

  // Escape still closes, using the newest handler.
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(latest).toHaveBeenCalledTimes(1);
});
