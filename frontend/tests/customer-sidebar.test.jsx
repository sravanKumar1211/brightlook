import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { CustomerLayout } from '../src/layouts/Layouts.jsx';
import { CustomerPayments, CustomerDailyUpdates, CustomerDocuments } from '../src/pages/customer/CustomerPages.jsx';
import DocumentsPanel from '../src/features/documents/DocumentsPanel.jsx';

const mockGet = vi.fn();

vi.mock('../src/context/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'c1', role: 'CUSTOMER', fullName: 'Suman' }, logout: vi.fn() }),
}));

vi.mock('../src/context/ToastContext.jsx', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}));

vi.mock('../src/services/api.js', () => ({
  default: { get: (...args) => mockGet(...args), patch: vi.fn() },
  unwrap: (p) => p.then((r) => ({ data: r.data.data, meta: r.data.meta })),
  apiUrl: (p) => p,
  fileUrl: (id, _dl, url) => url || (id ? `/api/v1/files/${id}` : null),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Customer portal side navbar & pages', () => {
  it('renders Dashboard, Payments, Site Updates (with Stages & Daily Updates sub-items), and Documents links', () => {
    mockGet.mockResolvedValue({ data: { data: [], meta: { unreadCount: 0 } } });
    render(
      <MemoryRouter initialEntries={['/customer/dashboard']}>
        <Routes>
          <Route element={<CustomerLayout />}>
            <Route path="/customer/dashboard" element={<div>dashboard body</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const sidebar = screen.getByLabelText('Customer sidebar');
    expect(sidebar).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/customer/dashboard');
    expect(screen.getByRole('link', { name: 'Payments' })).toHaveAttribute('href', '/customer/payments');
    expect(screen.getByRole('link', { name: /Site Updates/i })).toHaveAttribute('href', '/customer/site-updates');
    expect(screen.getByRole('link', { name: 'Stages' })).toHaveAttribute('href', '/customer/site-updates/stages');
    expect(screen.getByRole('link', { name: 'Daily Updates' })).toHaveAttribute('href', '/customer/site-updates/daily-updates');
    expect(screen.getByRole('link', { name: 'Documents' })).toHaveAttribute('href', '/customer/documents');
    expect(screen.queryByRole('link', { name: 'Invoices' })).not.toBeInTheDocument();
    expect(screen.getByText('dashboard body')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    expect(sidebar).toHaveClass('open');

    fireEvent.click(screen.getByRole('button', { name: 'Close navigation menu' }));
    expect(sidebar).not.toHaveClass('open');
  });

  it('hides the Invoice column on Customer Payments page', async () => {
    mockGet.mockImplementation((url) => {
      if (url === '/customer/dashboard') {
        return Promise.resolve({ data: { data: { projects: [{ id: 'p1', name: 'Project Suman' }] } } });
      }
      if (url === '/projects/p1') {
        return Promise.resolve({
          data: {
            data: {
              id: 'p1',
              payment: { paymentProgress: 20, totalAmount: 100000, totalReceived: 20000, outstanding: 80000 },
            },
          },
        });
      }
      if (url.startsWith('/projects/p1/payments')) {
        return Promise.resolve({
          data: {
            data: [{
              id: 'pay-1',
              entryType: 'PAYMENT',
              paymentType: 'ADVANCE',
              paymentMethod: 'UPI',
              referenceNumber: 'REF-1',
              recordedByName: 'Admin',
              paymentDate: '2026-12-01',
              amount: 20000,
              invoiceNumber: 'BLH/2026/1167/001',
            }],
          },
        });
      }
      return Promise.resolve({ data: { data: [] } });
    });

    render(<MemoryRouter><CustomerPayments /></MemoryRouter>);

    expect(await screen.findByText('REF-1')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Invoice' })).not.toBeInTheDocument();
    expect(screen.queryByText('Download (Word)')).not.toBeInTheDocument();
  });

  it('renders Daily Updates in tabular format with Date, Work Remarks, Status, and Media columns', async () => {
    mockGet.mockImplementation((url) => {
      if (url === '/customer/dashboard') {
        return Promise.resolve({ data: { data: { projects: [{ id: 'p1', name: 'Project Suman' }] } } });
      }
      if (url.startsWith('/projects/p1/updates')) {
        return Promise.resolve({
          data: {
            data: [{
              id: 'u1',
              updateType: 'MATERIAL',
              updateDate: '2026-11-24T07:38:00Z',
              createdByName: 'Builder Admin',
              title: 'Material: Sand',
              description: 'Medium-type sand for brickwork',
              materialName: 'Sand',
              quantity: 6,
              unit: 'tonnes',
              deliveryStatus: 'DELIVERED',
              files: [{ id: 'f1', name: 'sand.jpg', mimeType: 'image/jpeg', url: 'https://res.cloudinary.com/demo/image/upload/sand.jpg' }],
            }],
            meta: { page: 1, totalPages: 1, total: 1 },
          },
        });
      }
      return Promise.resolve({ data: { data: [] } });
    });

    render(<MemoryRouter><CustomerDailyUpdates /></MemoryRouter>);

    expect(await screen.findByText('Material: Sand')).toBeInTheDocument();
    expect(screen.queryByText('Medium-type sand for brickwork')).not.toBeInTheDocument();
    for (const heading of ['Date', 'Work Remarks', 'Status', 'Media']) {
      expect(screen.getByRole('columnheader', { name: heading })).toBeInTheDocument();
    }
    expect(screen.getByText('Delivered')).toBeInTheDocument();
    expect(screen.getByAltText('sand.jpg')).toHaveAttribute('src', 'https://res.cloudinary.com/demo/image/upload/sand.jpg');
  });

  it('shows read-only documents to customers and upload/delete controls to admins', async () => {
    mockGet.mockImplementation((url) => {
      if (url === '/customer/dashboard') {
        return Promise.resolve({ data: { data: { projects: [{ id: 'p1', name: 'Project Suman' }] } } });
      }
      if (url.startsWith('/projects/p1/documents')) {
        return Promise.resolve({
          data: {
            data: [{
              id: 'd1',
              projectId: 'p1',
              docType: 'MAIN_QUOTATION',
              title: 'Main Quotation v1',
              notes: 'Base civil & interiors',
              fileId: 'f-doc-1',
              fileName: 'quotation.pdf',
              mimeType: 'application/pdf',
              fileSize: 204800,
              fileUrl: null,
              uploadedByName: 'Builder Admin',
              createdAt: '2026-12-20T10:00:00Z',
            }],
          },
        });
      }
      return Promise.resolve({ data: { data: [] } });
    });

    const { unmount } = render(<MemoryRouter><CustomerDocuments /></MemoryRouter>);
    expect(await screen.findByText('Main Quotation v1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Upload document' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('href', '/api/v1/files/f-doc-1');
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByRole('dialog', { name: 'Main Quotation v1' })).toBeInTheDocument();
    unmount();

    render(<MemoryRouter><DocumentsPanel projectId="p1" role="ADMIN" /></MemoryRouter>);
    expect(await screen.findByText('Main Quotation v1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ Upload document' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });
});
