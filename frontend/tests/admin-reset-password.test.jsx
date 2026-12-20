import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import AdminUsers from '../src/pages/admin/AdminUsers.jsx';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockToast = { success: vi.fn(), error: vi.fn() };

vi.mock('../src/services/api.js', () => ({
  default: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
    patch: vi.fn(),
  },
  unwrap: (p) => p.then((r) => ({ data: r.data.data, meta: r.data.meta })),
  errorMessage: (e) => e?.message || 'Error',
}));

vi.mock('../src/context/ToastContext.jsx', () => ({
  useToast: () => mockToast,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mockGet.mockResolvedValue({
    data: {
      data: [{
        id: 'u-pm',
        username: 'rajendra',
        fullName: 'Rajendra',
        email: null,
        role: 'PROJECT_MANAGER',
        projectCount: 2,
        status: 'ACTIVE',
        lastLoginAt: '2026-12-20T12:44:00Z',
      }],
      meta: { page: 1, totalPages: 1, total: 1 },
    },
  });
});

describe('Admin direct password reset', () => {
  it('validates new password & confirm password without old password and posts directly', async () => {
    mockPost.mockResolvedValue({ data: { data: { reset: true } } });

    render(<AdminUsers />);

    fireEvent.click(await screen.findByRole('button', { name: 'Reset password' }));

    expect(screen.queryByLabelText(/old password/i)).not.toBeInTheDocument();
    const newPw = screen.getByLabelText('New password');
    const confirmPw = screen.getByLabelText('Confirm new password');

    fireEvent.change(newPw, { target: { value: 'short' } });
    fireEvent.change(confirmPw, { target: { value: 'other' } });
    const dialog = screen.getByRole('dialog');
    const submitBtn = within(dialog).getByRole('button', { name: 'Reset password' });
    fireEvent.click(submitBtn);

    expect(await screen.findByText('New password must be at least 8 characters')).toBeInTheDocument();
    expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();

    fireEvent.change(newPw, { target: { value: 'NewPass@123' } });
    fireEvent.change(confirmPw, { target: { value: 'NewPass@123' } });
    fireEvent.click(submitBtn);

    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/users/u-pm/reset-password', { newPassword: 'NewPass@123' }));
    expect(mockToast.success).toHaveBeenCalledWith('Password reset for Rajendra');
  });
});
