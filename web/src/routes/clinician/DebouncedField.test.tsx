import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DebouncedField } from './DebouncedField';

describe('DebouncedField', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const field = (): HTMLInputElement => screen.getByLabelText('Nom ou prénom');

  it('commits the trimmed text once, 300 ms after the last keystroke', () => {
    const onCommit = vi.fn();
    render(<DebouncedField label="Nom ou prénom" placeholder="" value="" onCommit={onCommit} />);
    fireEvent.change(field(), { target: { value: 'Tra' } });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    fireEvent.change(field(), { target: { value: ' Trabelsi ' } });
    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(onCommit).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onCommit).toHaveBeenCalledExactlyOnceWith('Trabelsi');
  });

  it('follows the URL when it changes without typing (back / forward)', () => {
    const { rerender } = render(<DebouncedField label="Nom ou prénom" placeholder="" value="Trabelsi" onCommit={vi.fn()} />);
    expect(field()).toHaveValue('Trabelsi');
    rerender(<DebouncedField label="Nom ou prénom" placeholder="" value="" onCommit={vi.fn()} />);
    expect(field()).toHaveValue('');
    rerender(<DebouncedField label="Nom ou prénom" placeholder="" value="Gharbi" onCommit={vi.fn()} />);
    expect(field()).toHaveValue('Gharbi');
  });

  it('keeps what is being typed when the URL catches up with it', () => {
    const { rerender } = render(<DebouncedField label="Nom ou prénom" placeholder="" value="" onCommit={vi.fn()} />);
    fireEvent.change(field(), { target: { value: 'Gharbi ' } });
    rerender(<DebouncedField label="Nom ou prénom" placeholder="" value="Gharbi" onCommit={vi.fn()} />);
    expect(field()).toHaveValue('Gharbi ');
  });

  it('keeps a newer pending keystroke when the URL catches up with the previous commit', () => {
    const onCommit = vi.fn();
    const { rerender } = render(<DebouncedField label="Nom ou prénom" placeholder="" value="" onCommit={onCommit} />);
    fireEvent.change(field(), { target: { value: 'Gha' } });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onCommit).toHaveBeenLastCalledWith('Gha');

    fireEvent.change(field(), { target: { value: 'Gharbi' } });
    // The router applies the first commit only now, while « Gharbi » is still waiting for its pause.
    rerender(<DebouncedField label="Nom ou prénom" placeholder="" value="Gha" onCommit={onCommit} />);
    expect(field()).toHaveValue('Gharbi');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onCommit).toHaveBeenLastCalledWith('Gharbi');
    expect(onCommit).toHaveBeenCalledTimes(2);
  });

  it('treats a later navigation back to an already committed text as a navigation', () => {
    const onCommit = vi.fn();
    const { rerender } = render(<DebouncedField label="Nom ou prénom" placeholder="" value="" onCommit={onCommit} />);
    fireEvent.change(field(), { target: { value: 'Gha' } });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    rerender(<DebouncedField label="Nom ou prénom" placeholder="" value="Gha" onCommit={onCommit} />);
    rerender(<DebouncedField label="Nom ou prénom" placeholder="" value="" onCommit={onCommit} />);
    expect(field()).toHaveValue('');
    fireEvent.change(field(), { target: { value: 'Tra' } });
    rerender(<DebouncedField label="Nom ou prénom" placeholder="" value="Gha" onCommit={onCommit} />);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(field()).toHaveValue('Gha');
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('drops a pending keystroke when the person navigates meanwhile', () => {
    const onCommit = vi.fn();
    const { rerender } = render(<DebouncedField label="Nom ou prénom" placeholder="" value="Trabelsi" onCommit={onCommit} />);
    fireEvent.change(field(), { target: { value: 'Trabelsi x' } });
    rerender(<DebouncedField label="Nom ou prénom" placeholder="" value="" onCommit={onCommit} />);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onCommit).not.toHaveBeenCalled();
    expect(field()).toHaveValue('');
  });
});
