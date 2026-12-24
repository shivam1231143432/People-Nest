import React, { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertTriangle,
  Archive,
  Cloud,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileSignature,
  FolderArchive,
  FolderLock,
  HardDrive,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { EmployeeDocumentFormValues, employeeDocumentFormSchema } from '../../lib/validation';
import {
  DocumentCategory,
  DocumentFilePayload,
  DocumentStorageType,
  FirestoreEmployeeDocument,
  FirestoreEmployeeDocumentContent,
  FirestoreHrLetterRecord,
  createEmployeeDocument,
  deleteEmployeeDocument,
  deleteHrLetterRecord,
  fetchEmployeeDocumentContent,
  updateEmployeeDocument,
} from '../../services/growthDocsFirestore';
import { DEFAULT_COMPANY_ID } from '../../services/hrmsFirestore';
import type { FirestoreSalaryStructure } from '../../services/payrollFirestore';
import { getTodayIsoDate, resolveSelfEmployeeIdentity } from '../../services/timeAttendanceFirestore';
import { FirestoreDepartment, FirestoreEmployee } from '../../services/workforceFirestore';
import { UserRole } from '../../types/hrms';
import {
  HR_LETTER_TYPES,
  HrLetterType,
  downloadHrLetterPdf,
  formatLetterCurrency,
} from '../../utils/hrLetterPdf';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DataTable, TableColumn } from '../ui/DataTable';
import { StatCard } from '../ui/StatCard';
import { HrLetterGeneratorModal } from './HrLetterGeneratorModal';

interface DocumentsViewProps {
  documents: FirestoreEmployeeDocument[];
  hrLetters?: FirestoreHrLetterRecord[];
  employees: FirestoreEmployee[];
  departments: FirestoreDepartment[];
  salaryStructures?: FirestoreSalaryStructure[];
  loading: boolean;
  effectiveRole: UserRole;
}

const DOC_CATEGORIES: DocumentCategory[] = [
  'Offer Letter',
  'Employment Contract',
  'ID Proof',
  'Tax & Compliance',
  'Certificate',
  'Policy Acknowledgment',
];

const CLOUD_PROVIDERS = [
  'Google Drive',
  'OneDrive',
  'SharePoint',
  'Dropbox',
  'AWS S3 / Cloud URL',
];

const STORAGE_OPTIONS: {
  id: DocumentStorageType;
  label: string;
  caption: string;
}[] = [
  {
    id: 'in_app_vault',
    label: 'In-App Vault',
    caption: 'Store file up to 650 KB directly in PeopleNest',
  },
  {
    id: 'cloud_link',
    label: 'Cloud Storage Link',
    caption: 'Google Drive, OneDrive, Dropbox, or S3 URL',
  },
  {
    id: 'physical_archive',
    label: 'Physical Archive',
    caption: 'Cabinet, drawer, or hardcopy folder location',
  },
];

interface QueuedVaultDocument {
  localId: string;
  title: string;
  category: DocumentCategory;
  payload: DocumentFilePayload;
}

const MAX_VAULT_FILE_BYTES = 650 * 1024;
const MAX_VAULT_DATA_URL_CHARS = 920000;

function readFileAsVaultPayload(file: File): Promise<DocumentFilePayload> {
  return new Promise((resolve, reject) => {
    if (file.size > MAX_VAULT_FILE_BYTES) {
      reject(new Error(`"${file.name}" exceeds the 650 KB In-App Vault limit.`));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl || dataUrl.length > MAX_VAULT_DATA_URL_CHARS) {
        reject(new Error(`"${file.name}" is too large after encoding.`));
        return;
      }
      resolve({
        fileName: file.name.slice(0, 160),
        fileMimeType: (file.type || 'application/octet-stream').slice(0, 100),
        fileSizeKb: Math.max(1, Math.round(file.size / 1024)),
        dataUrl,
      });
    };
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function resolveEffectiveStorageType(d: FirestoreEmployeeDocument): DocumentStorageType {
  if (d.storageType) return d.storageType;
  if (d.hasStoredFile) return 'in_app_vault';
  if (d.documentUrl) return 'cloud_link';
  return 'physical_archive';
}

function dataUrlToBlobUrl(dataUrl: string, mimeType: string): string | null {
  try {
    const parts = dataUrl.split(',');
    if (parts.length < 2) return null;
    const base64 = parts[1];
    const binary = window.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mimeType || 'application/octet-stream' });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

function triggerFileDownload(dataUrl: string, fileName: string, mimeType: string) {
  const blobUrl = dataUrlToBlobUrl(dataUrl, mimeType);
  const a = document.createElement('a');
  a.href = blobUrl || dataUrl;
  a.download = fileName || 'document';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  if (blobUrl) {
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
  }
}

function computeExpiryState(
  expiryDate: string | undefined,
  todayIso: string,
  warnDays: number
): { label: string; className: string; isExpiringSoon: boolean; isExpired: boolean } {
  if (!expiryDate) {
    return {
      label: 'Permanent / No Expiry',
      className: 'text-slate-500 dark:text-slate-400',
      isExpiringSoon: false,
      isExpired: false,
    };
  }
  const diffDays = Math.round(
    (new Date(`${expiryDate}T00:00:00Z`).getTime() -
      new Date(`${todayIso}T00:00:00Z`).getTime()) /
      86400000
  );
  if (diffDays < 0) {
    return {
      label: `Expired (${Math.abs(diffDays)}d ago)`,
      className: 'font-semibold text-red-600 dark:text-red-400',
      isExpiringSoon: false,
      isExpired: true,
    };
  }
  if (diffDays <= warnDays) {
    return {
      label: diffDays === 0 ? 'Expires Today' : `Expiring in ${diffDays}d`,
      className: 'font-semibold text-amber-700 dark:text-amber-400',
      isExpiringSoon: true,
      isExpired: false,
    };
  }
  return {
    label: `Valid (${expiryDate})`,
    className: 'font-medium text-emerald-700 dark:text-emerald-400',
    isExpiringSoon: false,
    isExpired: false,
  };
}

export function DocumentsView({
  documents,
  hrLetters = [],
  employees,
  departments,
  salaryStructures = [],
  loading,
  effectiveRole,
}: DocumentsViewProps) {
  const { userProfile, company, companySettings } = useAuth();
  const { showToast } = useToast();

  const companyId = userProfile?.companyId || DEFAULT_COMPANY_ID;
  const isRealHR =
    userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN;
  const canManageVault =
    isRealHR &&
    (effectiveRole === UserRole.SUPER_ADMIN || effectiveRole === UserRole.HR_ADMIN);

  const todayIso = getTodayIsoDate();
  const warnDays = companySettings?.notifyDocumentExpiryDaysBefore ?? 30;

  const selfIdentity = useMemo(
    () =>
      userProfile ? resolveSelfEmployeeIdentity(userProfile, employees, departments) : null,
    [userProfile, employees, departments]
  );

  const [activeTab, setActiveTab] = useState<'vault' | 'letters'>('vault');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [storageFilter, setStorageFilter] = useState<'all' | DocumentStorageType>('all');
  const [letterTypeFilter, setLetterTypeFilter] = useState<'all' | HrLetterType>('all');
  const [showArchived, setShowArchived] = useState(false);
  const [busy, setBusy] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState<FirestoreEmployeeDocument | null>(null);
  const [pendingFilePayload, setPendingFilePayload] = useState<DocumentFilePayload | null>(null);
  const [queuedVaultFiles, setQueuedVaultFiles] = useState<QueuedVaultDocument[]>([]);

  // HR Letter Generator & History state
  const [letterGeneratorOpen, setLetterGeneratorOpen] = useState(false);
  const [editingHrLetter, setEditingHrLetter] = useState<FirestoreHrLetterRecord | null>(null);
  const [deleteLetterTarget, setDeleteLetterTarget] = useState<FirestoreHrLetterRecord | null>(null);

  // Preview & Download state
  const [previewDoc, setPreviewDoc] = useState<FirestoreEmployeeDocument | null>(null);
  const [previewContent, setPreviewContent] = useState<FirestoreEmployeeDocumentContent | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<FirestoreEmployeeDocument | null>(null);

  useEffect(() => {
    return () => {
      if (previewBlobUrl) {
        URL.revokeObjectURL(previewBlobUrl);
      }
    };
  }, [previewBlobUrl]);

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.employmentStatus === 'active'),
    [employees]
  );

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return documents.filter((d) => {
      if (!canManageVault && userProfile && d.employeeUid !== userProfile.uid) {
        return false;
      }
      if (!showArchived && d.status === 'archived') return false;
      if (categoryFilter !== 'all' && d.category !== categoryFilter) return false;
      if (storageFilter !== 'all' && resolveEffectiveStorageType(d) !== storageFilter) {
        return false;
      }
      if (q) {
        return (
          d.title.toLowerCase().includes(q) ||
          d.fileName.toLowerCase().includes(q) ||
          d.employeeName.toLowerCase().includes(q) ||
          d.category.toLowerCase().includes(q) ||
          (d.storageProvider || '').toLowerCase().includes(q) ||
          (d.storageLocation || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [documents, canManageVault, userProfile, showArchived, categoryFilter, storageFilter, search]);

  const filteredLetters = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hrLetters.filter((l) => {
      if (!canManageVault && userProfile && l.employeeUid !== userProfile.uid) {
        return false;
      }
      if (letterTypeFilter !== 'all' && l.letterType !== letterTypeFilter) {
        return false;
      }
      if (q) {
        return (
          l.employeeName.toLowerCase().includes(q) ||
          l.employeeCode.toLowerCase().includes(q) ||
          l.letterType.toLowerCase().includes(q) ||
          l.referenceNumber.toLowerCase().includes(q) ||
          l.subject.toLowerCase().includes(q) ||
          l.issuedByName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [hrLetters, canManageVault, userProfile, letterTypeFilter, search]);

  const metrics = useMemo(() => {
    let expiringSoon = 0;
    let expired = 0;
    let vaultStoredCount = 0;
    let cloudLinkedCount = 0;
    const catSet = new Set<string>();
    for (const d of filteredDocs) {
      catSet.add(d.category);
      const st = resolveEffectiveStorageType(d);
      if (st === 'in_app_vault' && d.hasStoredFile) vaultStoredCount += 1;
      else if (st === 'cloud_link') cloudLinkedCount += 1;
      if (d.status === 'active') {
        const exp = computeExpiryState(d.expiryDate, todayIso, warnDays);
        if (exp.isExpired) expired += 1;
        else if (exp.isExpiringSoon) expiringSoon += 1;
      }
    }
    return {
      total: filteredDocs.length,
      expiringSoon,
      expired,
      categoriesCovered: catSet.size,
      vaultStoredCount,
      cloudLinkedCount,
    };
  }, [filteredDocs, todayIso, warnDays]);

  const docForm = useForm<EmployeeDocumentFormValues>({
    resolver: zodResolver(employeeDocumentFormSchema),
    defaultValues: {
      employeeId: selfIdentity?.id || '',
      title: '',
      category: 'Offer Letter',
      storageType: 'in_app_vault',
      storageProvider: 'PeopleNest Vault',
      storageLocation: '',
      fileName: '',
      fileMimeType: 'application/pdf',
      fileSizeKb: 250,
      documentUrl: '',
      issueDate: todayIso,
      expiryDate: '',
      notes: '',
      status: 'active',
    },
  });

  const watchedStorageType = docForm.watch('storageType');

  const openCreateModal = () => {
    setEditingDoc(null);
    setPendingFilePayload(null);
    setQueuedVaultFiles([]);
    docForm.reset({
      employeeId: activeEmployees[0]?.id || selfIdentity?.id || '',
      title: '',
      category: 'Offer Letter',
      storageType: 'in_app_vault',
      storageProvider: 'Google Drive',
      storageLocation: '',
      fileName: '',
      fileMimeType: 'application/pdf',
      fileSizeKb: 100,
      documentUrl: '',
      issueDate: todayIso,
      expiryDate: '',
      notes: '',
      status: 'active',
    });
    setModalOpen(true);
  };

  const openEditModal = (docItem: FirestoreEmployeeDocument) => {
    setEditingDoc(docItem);
    setPendingFilePayload(null);
    setQueuedVaultFiles([]);
    const effectiveType = resolveEffectiveStorageType(docItem);
    docForm.reset({
      employeeId: docItem.employeeId,
      title: docItem.title,
      category: docItem.category,
      storageType: effectiveType,
      storageProvider:
        effectiveType === 'cloud_link'
          ? docItem.storageProvider || 'Google Drive'
          : 'Google Drive',
      storageLocation: docItem.storageLocation || '',
      fileName: docItem.fileName,
      fileMimeType: docItem.fileMimeType || 'application/pdf',
      fileSizeKb: docItem.fileSizeKb,
      documentUrl: docItem.documentUrl || '',
      issueDate: docItem.issueDate,
      expiryDate: docItem.expiryDate || '',
      notes: docItem.notes || '',
      status: docItem.status,
    });
    setModalOpen(true);
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (selectedFiles.length === 0) return;

    const filesToProcess = editingDoc ? selectedFiles.slice(0, 1) : selectedFiles.slice(0, 10);
    const loaded: DocumentFilePayload[] = [];
    const skipped: string[] = [];

    for (const file of filesToProcess) {
      try {
        const payload = await readFileAsVaultPayload(file);
        loaded.push(payload);
      } catch (err) {
        skipped.push(err instanceof Error ? err.message : file.name);
      }
    }

    if (skipped.length > 0) {
      showToast({
        variant: 'warning',
        title: `${skipped.length} file${skipped.length > 1 ? 's' : ''} skipped`,
        description: `${skipped[0]} Use Cloud Storage Link for files larger than 650 KB.`,
      });
    }

    if (loaded.length === 0) return;

    if (editingDoc) {
      const single = loaded[0];
      docForm.setValue('fileName', single.fileName, { shouldValidate: true });
      docForm.setValue('fileMimeType', single.fileMimeType);
      docForm.setValue('fileSizeKb', single.fileSizeKb, { shouldValidate: true });
      setPendingFilePayload(single);
      return;
    }

    const defaultCategory = docForm.getValues('category');
    const isMultiMode =
      loaded.length > 1 || queuedVaultFiles.length > 0 || pendingFilePayload !== null;

    if (!isMultiMode) {
      const single = loaded[0];
      docForm.setValue('fileName', single.fileName, { shouldValidate: true });
      docForm.setValue('fileMimeType', single.fileMimeType);
      docForm.setValue('fileSizeKb', single.fileSizeKb, { shouldValidate: true });
      if (!docForm.getValues('title').trim()) {
        docForm.setValue('title', single.fileName.replace(/\.[^/.]+$/, '').slice(0, 120), {
          shouldValidate: true,
        });
      }
      setPendingFilePayload(single);
      return;
    }

    const nextItems: QueuedVaultDocument[] = [];
    if (queuedVaultFiles.length > 0) {
      nextItems.push(...queuedVaultFiles);
    } else if (pendingFilePayload) {
      nextItems.push({
        localId: `q-${Date.now()}-0`,
        title:
          docForm.getValues('title').trim() ||
          pendingFilePayload.fileName.replace(/\.[^/.]+$/, '').slice(0, 120),
        category: defaultCategory,
        payload: pendingFilePayload,
      });
    }

    loaded.forEach((payload, idx) => {
      if (nextItems.length >= 10) return;
      nextItems.push({
        localId: `q-${Date.now()}-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`,
        title: payload.fileName.replace(/\.[^/.]+$/, '').slice(0, 120) || 'Employee Document',
        category: defaultCategory,
        payload,
      });
    });

    setPendingFilePayload(null);
    setQueuedVaultFiles(nextItems);
    if (nextItems[0]) {
      docForm.setValue('title', nextItems[0].title, { shouldValidate: true });
      docForm.setValue('fileName', nextItems[0].payload.fileName, { shouldValidate: true });
      docForm.setValue('fileMimeType', nextItems[0].payload.fileMimeType);
      docForm.setValue('fileSizeKb', nextItems[0].payload.fileSizeKb, { shouldValidate: true });
    }
  };

  const handleRemoveQueuedFile = (localId: string) => {
    const remaining = queuedVaultFiles.filter((q) => q.localId !== localId);
    setQueuedVaultFiles(remaining);
    if (remaining.length === 1) {
      const only = remaining[0];
      docForm.setValue('title', only.title, { shouldValidate: true });
      docForm.setValue('category', only.category);
      docForm.setValue('fileName', only.payload.fileName, { shouldValidate: true });
      docForm.setValue('fileMimeType', only.payload.fileMimeType);
      docForm.setValue('fileSizeKb', only.payload.fileSizeKb, { shouldValidate: true });
      setPendingFilePayload(only.payload);
      setQueuedVaultFiles([]);
    }
  };

  const handleSaveDocument = docForm.handleSubmit(async (values) => {
    if (!userProfile) return;

    const keepingExistingVaultFile =
      Boolean(editingDoc?.hasStoredFile) &&
      values.storageType === 'in_app_vault' &&
      !pendingFilePayload;

    const hasQueuedBatch =
      !editingDoc && values.storageType === 'in_app_vault' && queuedVaultFiles.length > 0;

    if (
      values.storageType === 'in_app_vault' &&
      !pendingFilePayload &&
      !keepingExistingVaultFile &&
      !hasQueuedBatch
    ) {
      showToast({
        variant: 'warning',
        title: 'Select 1 or more files to store in In-App Vault',
        description: 'Choose files (max 650 KB each), or select Cloud Storage Link / Physical Archive.',
      });
      return;
    }

    setBusy(true);
    try {
      if (editingDoc) {
        await updateEmployeeDocument({
          companyId,
          document: editingDoc,
          values,
          filePayload: pendingFilePayload,
          actor: userProfile,
        });
        showToast({
          variant: 'success',
          title: 'Document updated',
          description: `${values.title} storage & metadata saved.`,
        });
      } else {
        const emp = activeEmployees.find((e) => e.id === values.employeeId);
        const target = emp
          ? {
              id: emp.id,
              employeeCode: emp.employeeCode,
              fullName: emp.fullName,
              employeeUid: emp.linkedUid || userProfile.uid,
              managerUid: emp.managerUid ?? '',
              departmentId: emp.departmentId,
              departmentName: emp.departmentName,
            }
          : selfIdentity;
        if (!target) return;

        if (hasQueuedBatch) {
          for (const item of queuedVaultFiles) {
            await createEmployeeDocument({
              companyId,
              values: {
                ...values,
                title: item.title.trim().slice(0, 120) || item.payload.fileName.slice(0, 120),
                category: item.category,
                fileName: item.payload.fileName,
                fileMimeType: item.payload.fileMimeType,
                fileSizeKb: item.payload.fileSizeKb,
              },
              target,
              filePayload: item.payload,
              actor: userProfile,
            });
          }
          showToast({
            variant: 'success',
            title: `${queuedVaultFiles.length} documents stored in vault`,
            description: `Saved ${queuedVaultFiles.length} files for ${target.fullName}.`,
          });
        } else {
          await createEmployeeDocument({
            companyId,
            values,
            target,
            filePayload: pendingFilePayload,
            actor: userProfile,
          });
          showToast({
            variant: 'success',
            title: 'Document stored in vault',
            description: `${values.title} saved for ${target.fullName}.`,
          });
        }
      }
      setModalOpen(false);
      setPendingFilePayload(null);
      setQueuedVaultFiles([]);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Document operation blocked',
        description: err instanceof Error ? err.message : 'Insufficient permissions.',
      });
    } finally {
      setBusy(false);
    }
  });

  const handleOpenPreview = async (docItem: FirestoreEmployeeDocument) => {
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }
    setPreviewDoc(docItem);
    setPreviewContent(null);
    setPreviewLoading(true);
    try {
      const content = await fetchEmployeeDocumentContent(companyId, docItem.id);
      if (!content) {
        showToast({
          variant: 'warning',
          title: 'No stored file payload found',
          description: 'Re-upload the file via Edit to store it in the In-App Vault.',
        });
        setPreviewDoc(null);
        return;
      }
      setPreviewContent(content);
      const blobUrl = dataUrlToBlobUrl(content.dataUrl, content.fileMimeType);
      setPreviewBlobUrl(blobUrl);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Unable to open document',
        description: err instanceof Error ? err.message : 'Access denied.',
      });
      setPreviewDoc(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleDownloadStoredFile = async (docItem: FirestoreEmployeeDocument) => {
    setDownloadingId(docItem.id);
    try {
      const content = await fetchEmployeeDocumentContent(companyId, docItem.id);
      if (!content) {
        showToast({
          variant: 'warning',
          title: 'File payload missing',
          description: 'No file binary is attached to this record.',
        });
        return;
      }
      triggerFileDownload(content.dataUrl, content.fileName, content.fileMimeType);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Download failed',
        description: err instanceof Error ? err.message : 'Access denied.',
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !userProfile) return;
    setBusy(true);
    try {
      await deleteEmployeeDocument(companyId, deleteTarget, userProfile);
      showToast({
        variant: 'info',
        title: 'Document deleted',
        description: `${deleteTarget.title} removed from the vault.`,
      });
      setDeleteTarget(null);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Delete failed',
        description: err instanceof Error ? err.message : 'Unable to delete document.',
      });
    } finally {
      setBusy(false);
    }
  };

  const openNewLetterGenerator = () => {
    setEditingHrLetter(null);
    setLetterGeneratorOpen(true);
  };

  const openExistingLetter = (letter: FirestoreHrLetterRecord) => {
    setEditingHrLetter(letter);
    setLetterGeneratorOpen(true);
  };

  const handleConfirmDeleteLetter = async () => {
    if (!deleteLetterTarget || !userProfile) return;
    setBusy(true);
    try {
      await deleteHrLetterRecord(companyId, deleteLetterTarget, userProfile);
      showToast({
        variant: 'info',
        title: 'Issued letter deleted',
        description: `${deleteLetterTarget.letterType} (${deleteLetterTarget.referenceNumber}) removed from history.`,
      });
      setDeleteLetterTarget(null);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Delete failed',
        description: err instanceof Error ? err.message : 'Unable to delete letter.',
      });
    } finally {
      setBusy(false);
    }
  };

  const columns: TableColumn<FirestoreEmployeeDocument>[] = [
    {
      key: 'title',
      header: 'Document & File',
      sortable: true,
      sortValue: (d) => d.title,
      render: (d) => (
        <div className="max-w-xs">
          <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{d.title}</p>
          <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 truncate">
            {d.fileName} · {d.fileSizeKb} KB
          </p>
        </div>
      ),
    },
    {
      key: 'employee',
      header: 'Employee',
      sortable: true,
      sortValue: (d) => d.employeeName,
      render: (d) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{d.employeeName}</p>
          <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {d.employeeCode} · {d.departmentName}
          </p>
        </div>
      ),
    },
    {
      key: 'storage',
      header: 'Storage Option',
      sortable: true,
      sortValue: (d) => resolveEffectiveStorageType(d),
      render: (d) => {
        const st = resolveEffectiveStorageType(d);
        if (st === 'in_app_vault') {
          return (
            <div className="flex items-center gap-1.5 text-xs">
              <HardDrive className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div>
                <p className="font-medium text-slate-800 dark:text-slate-200">In-App Vault</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {d.hasStoredFile ? 'Stored in PeopleNest' : 'Metadata only'}
                </p>
              </div>
            </div>
          );
        }
        if (st === 'cloud_link') {
          return (
            <div className="flex items-center gap-1.5 text-xs">
              <Cloud className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <div>
                <p className="font-medium text-slate-800 dark:text-slate-200">
                  {d.storageProvider || 'Cloud Storage'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">External URL</p>
              </div>
            </div>
          );
        }
        return (
          <div className="flex items-center gap-1.5 text-xs max-w-[180px]">
            <FolderArchive className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            <div className="min-w-0">
              <p className="font-medium text-slate-800 dark:text-slate-200">Physical Archive</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {d.storageLocation || 'Offline Folder'}
              </p>
            </div>
          </div>
        );
      },
    },
    {
      key: 'category',
      header: 'Category',
      sortable: true,
      sortValue: (d) => d.category,
      render: (d) => (
        <span className="text-xs font-medium text-slate-800 dark:text-slate-200">{d.category}</span>
      ),
    },
    {
      key: 'expiry',
      header: 'Compliance Status',
      render: (d) => {
        if (d.status === 'archived') {
          return <span className="text-xs text-slate-400">Archived</span>;
        }
        const exp = computeExpiryState(d.expiryDate, todayIso, warnDays);
        return (
          <div>
            <span className={`block text-xs font-mono tabular-nums ${exp.className}`}>
              {exp.label}
            </span>
            <span className="block font-mono text-[10px] tabular-nums text-slate-400">
              Issued {d.issueDate}
            </span>
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (d) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          {d.hasStoredFile && (
            <>
              <button
                type="button"
                onClick={() => void handleOpenPreview(d)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-navy-700 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Eye className="h-3 w-3" />
                <span>Preview</span>
              </button>
              <button
                type="button"
                disabled={downloadingId === d.id}
                onClick={() => void handleDownloadStoredFile(d)}
                aria-label={`Download ${d.title}`}
                title="Download stored file"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="h-3 w-3" />
              </button>
            </>
          )}
          {d.documentUrl && (
            <a
              href={d.documentUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-navy-700 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <ExternalLink className="h-3 w-3" />
              <span>Open</span>
            </a>
          )}
          {canManageVault && (
            <>
              <button
                type="button"
                onClick={() => openEditModal(d)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Pencil className="h-3 w-3" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                onClick={() => setDeleteTarget(d)}
                aria-label={`Delete ${d.title}`}
                title="Delete document"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  const letterColumns: TableColumn<FirestoreHrLetterRecord>[] = [
    {
      key: 'letter',
      header: 'Letter Type & Reference',
      sortable: true,
      sortValue: (l) => `${l.letterType}-${l.referenceNumber}`,
      render: (l) => (
        <div className="max-w-xs">
          <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
            {l.letterType}
          </p>
          <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {l.referenceNumber} · {l.subject}
          </p>
        </div>
      ),
    },
    {
      key: 'employee',
      header: 'Employee',
      sortable: true,
      sortValue: (l) => l.employeeName,
      render: (l) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{l.employeeName}</p>
          <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {l.employeeCode} · {l.designationTitle} ({l.departmentName})
          </p>
        </div>
      ),
    },
    {
      key: 'compensation',
      header: 'Salary Structure / CTC',
      render: (l) =>
        l.includeSalaryTable ? (
          <div>
            <p className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {formatLetterCurrency(l.annualCtc, l.currency)} / yr
            </p>
            <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              Gross {formatLetterCurrency(l.grossMonthly, l.currency)}/mo · {l.salaryStructureName || 'Standard'}
            </p>
          </div>
        ) : (
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Non-CTC Official Correspondence
          </span>
        ),
    },
    {
      key: 'issued',
      header: 'Issued Date & By',
      sortable: true,
      sortValue: (l) => l.issueDate,
      render: (l) => (
        <div>
          <p className="font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200">
            {l.issueDate}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
            By {l.issuedByName}
          </p>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (l) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => openExistingLetter(l)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-navy-700 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {canManageVault ? <Pencil className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
            <span>{canManageVault ? 'Re-open / Edit' : 'View'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              downloadHrLetterPdf(l);
              showToast({
                variant: 'success',
                title: 'PDF downloaded',
                description: `${l.letterType} for ${l.employeeName} saved.`,
              });
            }}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Download className="h-3 w-3" />
            <span>PDF</span>
          </button>
          {canManageVault && (
            <button
              type="button"
              onClick={() => setDeleteLetterTarget(l)}
              aria-label={`Delete ${l.letterType} for ${l.employeeName}`}
              title="Delete issued letter"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Vault Documents"
          value={metrics.total}
          secondaryLabel={`${metrics.vaultStoredCount} stored in-app · ${metrics.cloudLinkedCount} cloud links`}
          icon={<FolderLock className="h-4 w-4" />}
        />
        <StatCard
          label="Issued HR Letters"
          value={filteredLetters.length}
          secondaryLabel="Offers, Appointments, Increments & Relieving"
          icon={<FileSignature className="h-4 w-4" />}
        />
        <StatCard
          label={`Expiring Within ${warnDays}d`}
          value={metrics.expiringSoon}
          trend={metrics.expiringSoon > 0 ? 'Renewal alert' : 'All clear'}
          trendTone={metrics.expiringSoon > 0 ? 'negative' : 'positive'}
          secondaryLabel={`${metrics.expired} expired · Synced with radar`}
          icon={<AlertTriangle className="h-4 w-4" />}
        />
        <StatCard
          label="Verified Active Files"
          value={filteredDocs.filter((d) => d.status === 'active').length}
          secondaryLabel={`${metrics.categoriesCovered} categories covered`}
          icon={<FileCheck2 className="h-4 w-4" />}
        />
      </div>

      {/* Section Tab Bar + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
          <button
            type="button"
            onClick={() => setActiveTab('vault')}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'vault'
                ? 'bg-navy-900 text-white dark:bg-blue-600'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <FolderLock className="h-3.5 w-3.5" />
            <span>Document Vault ({filteredDocs.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('letters')}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'letters'
                ? 'bg-navy-900 text-white dark:bg-blue-600'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <FileSignature className="h-3.5 w-3.5" />
            <span>Issued HR Letters ({filteredLetters.length})</span>
          </button>
        </div>

        {canManageVault && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<FileSignature className="h-3.5 w-3.5" />}
              onClick={openNewLetterGenerator}
            >
              Generate HR Letter
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="h-3.5 w-3.5" />}
              onClick={openCreateModal}
            >
              Add Document
            </Button>
          </div>
        )}
      </div>

      {activeTab === 'vault' ? (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Access-Controlled Document Vault
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Store files directly in PeopleNest Vault, link Cloud Drive URLs, or track physical archive folders
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search document or employee..."
                  className="h-9 w-52 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <select
                aria-label="Filter by document category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <option value="all">All Categories</option>
                {DOC_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by storage option"
                value={storageFilter}
                onChange={(e) => setStorageFilter(e.target.value as 'all' | DocumentStorageType)}
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <option value="all">All Storage Options</option>
                <option value="in_app_vault">In-App Vault</option>
                <option value="cloud_link">Cloud Storage Link</option>
                <option value="physical_archive">Physical Archive</option>
              </select>

              <button
                type="button"
                onClick={() => setShowArchived((prev) => !prev)}
                className={`h-9 rounded-lg border px-3 text-xs font-medium cursor-pointer ${
                  showArchived
                    ? 'border-navy-800 bg-navy-900 text-white dark:border-blue-500 dark:bg-blue-600'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                }`}
              >
                Include Archived
              </button>
            </div>
          </div>

          <DataTable
            columns={columns}
            data={filteredDocs}
            rowKey={(d) => d.id}
            loading={loading}
            emptyTitle="No documents in vault"
            emptyDescription={
              canManageVault
                ? 'Upload files directly into the In-App Vault, link cloud storage, or log physical folder locations.'
                : 'Documents stored or issued for your employee profile will appear here.'
            }
            emptyActionLabel={canManageVault ? 'Add Document' : undefined}
            onEmptyAction={canManageVault ? openCreateModal : undefined}
          />
        </section>
      ) : (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Issued Official HR Letters History
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Re-open, customize, or re-download A4 PDFs of generated Offer, Appointment, Increment, Relieving, and Warning letters
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search employee or ref no..."
                  className="h-9 w-52 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <select
                aria-label="Filter by letter template type"
                value={letterTypeFilter}
                onChange={(e) => setLetterTypeFilter(e.target.value as 'all' | HrLetterType)}
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <option value="all">All Letter Templates</option>
                {HR_LETTER_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>

              {canManageVault && (
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<FileSignature className="h-3.5 w-3.5" />}
                  onClick={openNewLetterGenerator}
                >
                  Generate HR Letter
                </Button>
              )}
            </div>
          </div>

          <DataTable
            columns={letterColumns}
            data={filteredLetters}
            rowKey={(l) => l.id}
            loading={loading}
            emptyTitle="No HR letters issued yet"
            emptyDescription={
              canManageVault
                ? 'Generate official Offer, Appointment, Increment, Experience/Relieving, or Warning letters using live employee and salary structure data.'
                : 'Official HR letters issued to your profile will appear here for viewing and PDF download.'
            }
            emptyActionLabel={canManageVault ? 'Generate HR Letter' : undefined}
            onEmptyAction={canManageVault ? openNewLetterGenerator : undefined}
          />
        </section>
      )}

      {/* Register / Edit Document Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingDoc ? 'Edit Vault Document' : 'Add Employee Document'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form className="mt-4 space-y-4" onSubmit={handleSaveDocument}>
              {!editingDoc && activeEmployees.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Employee Owner
                  </label>
                  <select
                    {...docForm.register('employeeId')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {activeEmployees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.fullName} ({emp.employeeCode}) · {emp.departmentName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Storage Option Selector */}
              <div>
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Document Storage Option
                </span>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {STORAGE_OPTIONS.map((opt) => {
                    const selected = watchedStorageType === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          docForm.setValue('storageType', opt.id, { shouldValidate: true });
                          if (opt.id === 'physical_archive' && !docForm.getValues('fileName')) {
                            docForm.setValue('fileName', 'Hardcopy-Original.pdf');
                            docForm.setValue('fileSizeKb', 1);
                          }
                        }}
                        className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                          selected
                            ? 'border-navy-700 bg-navy-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {opt.id === 'in_app_vault' && (
                            <HardDrive className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          )}
                          {opt.id === 'cloud_link' && (
                            <Cloud className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                          )}
                          {opt.id === 'physical_archive' && (
                            <FolderArchive className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                          )}
                          <span>{opt.label}</span>
                        </div>
                        <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                          {opt.caption}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {queuedVaultFiles.length === 0 && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Document Title
                    </label>
                    <input
                      type="text"
                      {...docForm.register('title')}
                      placeholder="e.g. Signed Employment Agreement"
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                    />
                    {docForm.formState.errors.title && (
                      <p className="mt-1 text-[11px] text-red-600">
                        {docForm.formState.errors.title.message}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Category
                    </label>
                    <select
                      {...docForm.register('category')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                    >
                      {DOC_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* Conditional Storage Inputs */}
              {watchedStorageType === 'in_app_vault' && (
                <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-xs font-medium text-slate-800 dark:text-slate-200">
                      <Upload className="h-3.5 w-3.5 text-navy-700 dark:text-blue-400" />
                      <span>
                        {editingDoc
                          ? 'Upload Replacement File (Max 650 KB)'
                          : 'Upload 1 or More Document Files (Max 650 KB each)'}
                      </span>
                    </label>
                    {queuedVaultFiles.length > 0 ? (
                      <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                        {queuedVaultFiles.length} files queued
                      </span>
                    ) : pendingFilePayload ? (
                      <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                        Ready: {pendingFilePayload.fileName} ({pendingFilePayload.fileSizeKb} KB)
                      </span>
                    ) : editingDoc?.hasStoredFile ? (
                      <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                        Stored file attached ({editingDoc.fileSizeKb} KB)
                      </span>
                    ) : null}
                  </div>
                  <input
                    type="file"
                    multiple={!editingDoc}
                    accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.webp,.txt"
                    onChange={(e) => void handleFileSelect(e)}
                    className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-2.5 file:rounded-md file:border file:border-slate-200 dark:file:border-slate-700 file:bg-white dark:file:bg-slate-800 file:px-3 file:py-1.5 file:text-xs file:font-medium file:cursor-pointer"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {editingDoc
                      ? 'Supports PDF, PNG, JPG, WebP, DOC/DOCX, and TXT.'
                      : 'Select 1 or up to 10 files at once (PDF, PNG, JPG, WebP, DOC/DOCX, TXT). You can also add more files below.'}
                  </p>

                  {queuedVaultFiles.length > 0 && (
                    <div className="mt-2 space-y-2 max-h-48 overflow-y-auto pr-1">
                      {queuedVaultFiles.map((qItem) => (
                        <div
                          key={qItem.localId}
                          className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-center rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2"
                        >
                          <div className="sm:col-span-6">
                            <input
                              type="text"
                              value={qItem.title}
                              onChange={(e) =>
                                setQueuedVaultFiles((prev) =>
                                  prev.map((item) =>
                                    item.localId === qItem.localId
                                      ? { ...item, title: e.target.value }
                                      : item
                                  )
                                )
                              }
                              placeholder="Document Title"
                              className="h-8 w-full rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 text-xs text-slate-900 dark:text-slate-100"
                            />
                            <p className="mt-0.5 font-mono text-[10px] text-slate-500 truncate">
                              {qItem.payload.fileName} · {qItem.payload.fileSizeKb} KB
                            </p>
                          </div>
                          <div className="sm:col-span-5">
                            <select
                              value={qItem.category}
                              onChange={(e) =>
                                setQueuedVaultFiles((prev) =>
                                  prev.map((item) =>
                                    item.localId === qItem.localId
                                      ? { ...item, category: e.target.value as DocumentCategory }
                                      : item
                                  )
                                )
                              }
                              className="h-8 w-full rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 text-xs text-slate-900 dark:text-slate-100"
                            >
                              {DOC_CATEGORIES.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-1 flex justify-end">
                            <button
                              type="button"
                              onClick={() => handleRemoveQueuedFile(qItem.localId)}
                              aria-label={`Remove ${qItem.payload.fileName}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {watchedStorageType === 'cloud_link' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Cloud Provider
                    </label>
                    <select
                      {...docForm.register('storageProvider')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs text-slate-900 dark:text-slate-100"
                    >
                      {CLOUD_PROVIDERS.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Cloud Document URL
                    </label>
                    <input
                      type="url"
                      {...docForm.register('documentUrl')}
                      placeholder="https://drive.google.com/file/d/..."
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                    />
                    {docForm.formState.errors.documentUrl && (
                      <p className="mt-1 text-[11px] text-red-600">
                        {docForm.formState.errors.documentUrl.message}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {watchedStorageType === 'physical_archive' && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Physical Storage Location / Locker Reference
                  </label>
                  <input
                    type="text"
                    {...docForm.register('storageLocation')}
                    placeholder="e.g. HR Cabinet B · Drawer 3 · Employee Folder PN-1005"
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                  />
                  {docForm.formState.errors.storageLocation && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {docForm.formState.errors.storageLocation.message}
                    </p>
                  )}
                </div>
              )}

              {queuedVaultFiles.length === 0 && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      File Name / Reference Label
                    </label>
                    <input
                      type="text"
                      {...docForm.register('fileName')}
                      placeholder="contract.pdf"
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                    />
                    {docForm.formState.errors.fileName && (
                      <p className="mt-1 text-[11px] text-red-600">
                        {docForm.formState.errors.fileName.message}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      File Size (KB)
                    </label>
                    <input
                      type="number"
                      {...docForm.register('fileSizeKb', { valueAsNumber: true })}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Issue Date
                  </label>
                  <input
                    type="date"
                    {...docForm.register('issueDate')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Expiry Date (Optional)
                  </label>
                  <input
                    type="date"
                    {...docForm.register('expiryDate')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Vault Status
                  </label>
                  <select
                    {...docForm.register('status')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="active">Active</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Compliance Notes
                </label>
                <textarea
                  rows={2}
                  {...docForm.register('notes')}
                  placeholder="Verification details or renewal instructions..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button variant="secondary" size="sm" onClick={() => setModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  {busy
                    ? 'Saving...'
                    : editingDoc
                    ? 'Update Document'
                    : queuedVaultFiles.length > 1
                    ? `Save ${queuedVaultFiles.length} Documents`
                    : 'Save to Vault'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* In-App Document Preview Modal */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex w-full max-w-3xl max-h-[90vh] flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-5 py-3.5">
              <div className="min-w-0 pr-4">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {previewDoc.title}
                </h3>
                <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {previewDoc.employeeName} ({previewDoc.employeeCode}) · {previewDoc.fileName} (
                  {previewDoc.fileSizeKb} KB)
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (previewBlobUrl) {
                    URL.revokeObjectURL(previewBlobUrl);
                    setPreviewBlobUrl(null);
                  }
                  setPreviewDoc(null);
                  setPreviewContent(null);
                }}
                aria-label="Close document preview"
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-auto bg-slate-50 dark:bg-slate-950 p-4 flex items-center justify-center min-h-[340px]">
              {previewLoading ? (
                <div className="text-center space-y-2">
                  <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-slate-200 border-t-navy-800 dark:border-slate-800 dark:border-t-blue-400" />
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Loading document from In-App Vault...
                  </p>
                </div>
              ) : previewContent && previewBlobUrl ? (
                previewContent.fileMimeType.startsWith('image/') ? (
                  <img
                    src={previewBlobUrl}
                    alt={previewDoc.title}
                    className="max-h-[68vh] max-w-full rounded-lg border border-slate-200 dark:border-slate-800 object-contain shadow-sm"
                  />
                ) : previewContent.fileMimeType === 'application/pdf' ? (
                  <iframe
                    title={previewDoc.title}
                    src={previewBlobUrl}
                    className="h-[68vh] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white"
                  />
                ) : (
                  <div className="text-center space-y-3 py-8">
                    <FolderLock className="mx-auto h-10 w-10 text-navy-700 dark:text-blue-400" />
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {previewContent.fileName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {previewContent.fileMimeType} · {previewContent.fileSizeKb} KB
                      </p>
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      leftIcon={<Download className="h-3.5 w-3.5" />}
                      onClick={() =>
                        triggerFileDownload(
                          previewContent.dataUrl,
                          previewContent.fileName,
                          previewContent.fileMimeType
                        )
                      }
                    >
                      Download File
                    </Button>
                  </div>
                )
              ) : null}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800 px-5 py-3">
              {previewContent && (
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                  onClick={() =>
                    triggerFileDownload(
                      previewContent.dataUrl,
                      previewContent.fileName,
                      previewContent.fileMimeType
                    )
                  }
                >
                  Download
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  if (previewBlobUrl) {
                    URL.revokeObjectURL(previewBlobUrl);
                    setPreviewBlobUrl(null);
                  }
                  setPreviewDoc(null);
                  setPreviewContent(null);
                }}
              >
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Document Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Vault Document?"
        description={
          deleteTarget
            ? `Permanently delete "${deleteTarget.title}" for ${deleteTarget.employeeName}? Any stored file will also be removed.`
            : ''
        }
        confirmLabel="Delete Document"
        variant="danger"
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Delete Issued HR Letter Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteLetterTarget)}
        title="Delete Issued HR Letter?"
        description={
          deleteLetterTarget
            ? `Remove "${deleteLetterTarget.letterType}" (${deleteLetterTarget.referenceNumber}) for ${deleteLetterTarget.employeeName} from issued letters history?`
            : ''
        }
        confirmLabel="Delete Letter"
        variant="danger"
        onConfirm={() => void handleConfirmDeleteLetter()}
        onCancel={() => setDeleteLetterTarget(null)}
      />

      {/* Official HR Letter Generator Modal */}
      <HrLetterGeneratorModal
        open={letterGeneratorOpen}
        editingLetter={editingHrLetter}
        employees={employees}
        salaryStructures={salaryStructures}
        company={company}
        userProfile={userProfile}
        onClose={() => {
          setLetterGeneratorOpen(false);
          setEditingHrLetter(null);
        }}
        onSaved={() => {
          setActiveTab('letters');
        }}
      />
    </div>
  );
}
