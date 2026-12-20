import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BillsTable } from '../src/features/bills/Bills.jsx';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPatch = vi.fn();
const mockDelete = vi.fn();
const mockToast = { success: vi.fn(), error: vi.fn() };

vi.mock('../src/services/api.js', () => ({
  default: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
    patch: (...args) => mockPatch(...args),
    delete: (...args) => mockDelete(...args),
  },
  unwrap: (p) => p.then((r) => ({ data: r.data.data, meta: r.data.meta })),
  toFormData: (fields = {}, files = {}) => ({ fields, files }),
  errorMessage: (e) => e?.message || 'Error',
  fileUrl: (id, _dl, directUrl) => directUrl || (id ? `/api/v1/files/${id}` : null),
}));

vi.mock('../src/context/ToastContext.jsx', () => ({
  useToast: () => mockToast,
}));

vi.mock('../src/context/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'pm-1', role: 'PROJECT_MANAGER', fullName: 'Rajendra' } }),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Bills sheet table', () => {
  it('opens an inline editable row with Upload & Camera, optional media, custom category, and saves without file', async () => {
    mockGet.mockImplementation((url) => {
      if (url === '/bills/categories') {
        return Promise.resolve({ data: { data: ['Cement', 'Bricks', 'Sand', 'Waterproofing', 'Other'] } });
      }
      return Promise.resolve({ data: { data: [], meta: { page: 1, totalPages: 1, total: 0 } } });
    });
    mockPost.mockResolvedValue({ data: { data: { id: 'bill-new' } } });

    render(
      <BillsTable
        role="PROJECT_MANAGER"
        params={{ projectId: 'proj-1' }}
        projects={[{ id: 'proj-1', name: 'Project 183 sqyds' }]}
        defaultProjectId="proj-1"
        canAdd
      />,
    );

    const addBtn = await screen.findByRole('button', { name: '+ Add' });
    fireEvent.click(addBtn);

    for (const heading of ['Item', 'Amount', 'Date', 'NotePoint', 'Mode of payment', 'Payment details', 'Media', 'Upload image', 'Category', 'Menu']) {
      expect(screen.getByRole('columnheader', { name: heading })).toBeInTheDocument();
    }

    expect(screen.getByText('↑ Upload')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Camera/i })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Item'), { target: { value: 'Sand' } });
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '11600' } });
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-20' } });
    fireEvent.change(screen.getByLabelText('NotePoint'), { target: { value: '6 tonne medium sand' } });
    fireEvent.change(screen.getByLabelText('Mode of payment'), { target: { value: 'CASH' } });
    fireEvent.change(screen.getByLabelText('Payment details'), { target: { value: 'Receipt #4' } });
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: '__CUSTOM__' } });
    fireEvent.change(screen.getByLabelText('Custom category'), { target: { value: 'Scaffolding' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(1));
    expect(mockPost).toHaveBeenCalledWith('/bills', {
      projectId: 'proj-1',
      vendorName: 'Sand',
      amount: '11600',
      billDate: '2026-12-20',
      description: '6 tonne medium sand',
      paymentMode: 'CASH',
      paymentReference: 'Receipt #4',
      category: 'Scaffolding',
    });
    expect(mockToast.success).toHaveBeenCalledWith('Bill row saved');
  });

  it('supports uploading an image file and saving multipart form data', async () => {
    mockGet.mockImplementation((url) => {
      if (url === '/bills/categories') {
        return Promise.resolve({ data: { data: ['Cement', 'Bricks', 'Other'] } });
      }
      return Promise.resolve({ data: { data: [], meta: { page: 1, totalPages: 1, total: 0 } } });
    });
    mockPost.mockResolvedValue({ data: { data: { id: 'bill-img' } } });

    render(
      <BillsTable
        role="PROJECT_MANAGER"
        params={{ projectId: 'proj-1' }}
        projects={[{ id: 'proj-1', name: 'Project 183 sqyds' }]}
        defaultProjectId="proj-1"
        canAdd
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '+ Add' }));
    fireEvent.change(screen.getByLabelText('Item'), { target: { value: 'Cement' } });
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '4500' } });
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-20' } });
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Cement' } });

    const fileInput = document.getElementById('bill-new-file');
    const imgFile = new File(['img-bytes'], 'receipt.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [imgFile] } });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(1));
    expect(mockPost).toHaveBeenCalledWith(
      '/bills',
      expect.objectContaining({
        fields: expect.objectContaining({
          projectId: 'proj-1',
          vendorName: 'Cement',
          amount: '4500',
          category: 'Cement',
        }),
        files: { file: [imgFile] },
      }),
    );
  });

  it('supports editing and deleting via the CRUD menu on pending PM bills', async () => {
    mockGet.mockImplementation((url) => {
      if (url === '/bills/categories') {
        return Promise.resolve({ data: { data: ['Cement', 'Bricks', 'Other'] } });
      }
      return Promise.resolve({
        data: {
          data: [{
            id: 'bill-1',
            projectId: 'proj-1',
            projectName: 'Project 183 sqyds',
            submittedBy: 'pm-1',
            vendorName: 'Bricks',
            invoiceNumber: '01',
            currentVersion: 1,
            amount: 30600,
            billDate: '2026-11-23',
            description: 'Red Bricks',
            paymentMode: 'CASH',
            paymentReference: null,
            category: 'Bricks',
            status: 'PENDING_ADMIN_REVIEW',
            currentFileId: 'file-1',
            currentFileName: 'bricks.jpg',
            currentFileUrl: 'https://res.cloudinary.com/demo/image/upload/bricks.jpg',
            currentFileMimeType: 'image/jpeg',
          }],
          meta: { page: 1, totalPages: 1, total: 1 },
        },
      });
    });
    mockPatch.mockResolvedValue({ data: { data: { id: 'bill-1' } } });

    render(
      <BillsTable
        role="PROJECT_MANAGER"
        params={{ projectId: 'proj-1' }}
        projects={[{ id: 'proj-1', name: 'Project 183 sqyds' }]}
        defaultProjectId="proj-1"
        canAdd
      />,
    );

    const menuBtn = await screen.findByRole('button', { name: 'Actions for Bricks' });
    expect(screen.getByAltText('bricks.jpg')).toHaveAttribute('src', 'https://res.cloudinary.com/demo/image/upload/bricks.jpg');

    fireEvent.click(menuBtn);
    expect(screen.getByRole('menuitem', { name: 'View / History' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Edit row' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit row' }));
    fireEvent.change(screen.getByLabelText('Payment details'), { target: { value: 'Cash receipt #9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
    expect(mockPatch).toHaveBeenCalledWith(
      '/bills/bill-1',
      expect.objectContaining({
        vendorName: 'Bricks',
        paymentMode: 'CASH',
        paymentReference: 'Cash receipt #9',
        category: 'Bricks',
      }),
    );
  });

  it('filters bills by category and triggers Excel export with active filters', async () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-xlsx');
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    mockGet.mockImplementation((url) => {
      if (url === '/bills/categories') {
        return Promise.resolve({ data: { data: ['Cement', 'Bricks', 'Sand', 'Other'] } });
      }
      if (url.startsWith('/bills/export')) {
        return Promise.resolve({
          data: new Blob(['xlsx-bytes'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
          headers: { 'content-disposition': 'attachment; filename="brightlook-bills-cement.xlsx"' },
        });
      }
      return Promise.resolve({ data: { data: [], meta: { page: 1, totalPages: 1, total: 0 } } });
    });

    try {
      render(
        <BillsTable
          role="PROJECT_MANAGER"
          params={{ projectId: 'proj-1' }}
          projects={[{ id: 'proj-1', name: 'Project 183 sqyds' }]}
          defaultProjectId="proj-1"
          canAdd
        />,
      );

      const catFilter = await screen.findByLabelText('Filter by category');
      expect(screen.queryByLabelText('Filter by status')).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('option', { name: 'Cement' })).toBeInTheDocument());

      fireEvent.change(catFilter, { target: { value: 'Cement' } });
      await waitFor(() => expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('category=Cement')));

      fireEvent.click(screen.getByRole('button', { name: /Export Excel/i }));
      await waitFor(() => expect(mockGet).toHaveBeenCalledWith(
        '/bills/export?projectId=proj-1&category=Cement',
        { responseType: 'blob' },
      ));
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(mockToast.success).toHaveBeenCalledWith('Bills exported to Excel');
    } finally {
      clickSpy.mockRestore();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});
