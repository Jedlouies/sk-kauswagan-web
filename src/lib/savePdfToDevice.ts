export interface WritablePdfFile {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

export interface PdfFileHandle {
  createWritable(): Promise<WritablePdfFile>;
}

export type PdfSaveDestination =
  | { kind: 'picker'; handle: PdfFileHandle }
  | { kind: 'browser-download' }
  | { kind: 'cancelled' };

interface SavePickerOptions {
  suggestedName: string;
  types?: Array<{
    description: string;
    accept: Record<string, string[]>;
  }>;
}

interface WindowWithSavePicker extends Window {
  showSaveFilePicker?: (options?: SavePickerOptions) => Promise<PdfFileHandle>;
}

/**
 * Opens the browser's Save As picker during the user's click when supported.
 * Unsupported browsers use their configured default Downloads location.
 */
export async function requestPdfSaveDestination(
  fileName: string
): Promise<PdfSaveDestination> {
  const pickerWindow = window as WindowWithSavePicker;
  if (typeof pickerWindow.showSaveFilePicker !== 'function') {
    return { kind: 'browser-download' };
  }

  try {
    const handle = await pickerWindow.showSaveFilePicker({
      suggestedName: fileName,
      types: [
        {
          description: 'PDF document',
          accept: { 'application/pdf': ['.pdf'] },
        },
      ],
    });
    return { kind: 'picker', handle };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { kind: 'cancelled' };
    }
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      // Some browser contexts reject the picker because it is unavailable or
      // cannot be invoked from the current activation. Fall back to Downloads.
      return { kind: 'browser-download' };
    }
    throw error;
  }
}

/**
 * Writes to the selected location, or initiates a direct browser download.
 * False means the user cancelled the Save As picker; that is not an error.
 */
export async function saveBlobToDevice(
  blob: Blob,
  fileName: string,
  destination: PdfSaveDestination
): Promise<boolean> {
  if (destination.kind === 'cancelled') return false;

  if (destination.kind === 'picker') {
    const writable = await destination.handle.createWritable();
    try {
      await writable.write(blob);
      await writable.close();
      return true;
    } catch (error) {
      await writable.abort?.().catch(() => undefined);
      throw error;
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);

  try {
    anchor.click();
  } finally {
    anchor.remove();
    // Keep the URL alive long enough for desktop/mobile download managers.
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  }
  return true;
}
