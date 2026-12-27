import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '@/App';

describe('App (browser fallback API)', () => {
  beforeEach(() => { localStorage.clear(); window.location.hash = '#/tasks'; });
  it('adds and completes a task', async () => {
    await act(async () => { render(<App />); });
    const input = await screen.findByLabelText('New task');
    fireEvent.change(input, { target: { value: 'Water plants' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add' })); });
    expect(await screen.findByText('Water plants')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: /Complete “Water plants”/ })); });
    expect(screen.getByRole('checkbox', { name: /Mark “Water plants” as not done/ })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem('myzone:data')!).tasks[0].completed).toBe(true);
  });
});
