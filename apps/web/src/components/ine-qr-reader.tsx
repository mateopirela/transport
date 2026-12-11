'use client';

import { ineQrCopy, waveWWebCopy } from '@transport/shared';
import { useId, useState } from 'react';

import { ErrorText, Field, fieldHelpId } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { IneQrScan } from '@/lib/ine-qr/scan';
import { attachIneQr } from '@/lib/verification/ine-qr-action';

const c = ineQrCopy;
const w = waveWWebCopy.ineQr;

const ERRORS: Record<Exclude<IneQrScan['status'], 'found'> | 'invalid_image', string> = {
  not_ine: c.notIne,
  not_found: c.notFound,
  invalid_image: w.invalidImage,
};

/**
 * Reads the small QR on the back of the INE from a photo (W3, D16-E4), for
 * who does not use the app. The photo is read in the browser and never
 * uploaded; only the address of the INE it holds goes on, and Postgres checks
 * it again.
 */
export function IneQrReader({
  label,
  onRead,
  onReading,
  disabled,
}: {
  label: string;
  /** The page of the INE, or null when another photo starts to be read. Returns what to say. */
  onRead: (url: string | null) => Promise<{ error?: string; message?: string }>;
  /** Whether a photo is being read, for a form that must wait for it. */
  onReading?: (reading: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function mark(next: boolean) {
    setReading(next);
    onReading?.(next);
  }

  async function read(file: File) {
    setError(null);
    setMessage(null);
    await onRead(null);
    // The decoder loads only when somebody reads a QR.
    const { readIneQrPhoto } = await import('@/lib/ine-qr/photo');
    const scan = await readIneQrPhoto(file);
    if (scan.status !== 'found') {
      setError(ERRORS[scan.status]);
      return;
    }
    const result = await onRead(scan.url);
    if (result.error) setError(result.error);
    else setMessage(result.message ?? null);
  }

  return (
    <div className="space-y-1">
      <Field label={label} htmlFor={id} hint={`${c.hint} ${w.private}`}>
        <Input
          id={id}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={disabled === true || reading}
          aria-describedby={fieldHelpId(id)}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (!file) return;
            mark(true);
            read(file)
              .catch(() => setError(c.notFound))
              .finally(() => mark(false));
          }}
          className="py-2.5 file:mr-3 file:border-0 file:bg-transparent file:font-semibold file:text-accent-text"
        />
      </Field>
      <div aria-live="polite" className="text-footnote text-text">
        {reading ? <p>{c.reading}</p> : message && <p className="font-semibold">{message}</p>}
        {error && <ErrorText>{error}</ErrorText>}
      </div>
    </div>
  );
}

/**
 * The QR of an official id that is already uploaded and waits for the admin:
 * reading it saves it on the document. Once reviewed it cannot change.
 */
export function PendingIneQr({ documentId, scanned }: { documentId: string; scanned: boolean }) {
  return (
    <div className="space-y-2 border-t pt-3" data-testid="ine-qr-pending">
      {scanned && <p className="text-subhead text-text">{c.saved}</p>}
      <IneQrReader
        label={scanned ? c.scanAgain : c.photo}
        onRead={async (url) => {
          if (url === null) return {};
          const { error } = await attachIneQr(documentId, url);
          // Saved: the page comes back with the document's QR and says it above.
          return error ? { error } : {};
        }}
      />
    </div>
  );
}
