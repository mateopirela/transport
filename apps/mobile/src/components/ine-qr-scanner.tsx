import { appIneQrCopy, csfQrCopy, ineQrCopy, type DocumentQrKind } from '@transport/shared';
import { Camera, CameraView } from 'expo-camera';
import * as Device from 'expo-device';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Modal, Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { attachIneQr, ineQrErrorMessage } from '../lib/ine-qr-api';
import { readCode, type OtherCodes } from '../lib/ine-qr-scan';
import type { Supabase } from '../lib/supabase';
import { spacing, useTheme } from '../theme';
import { Button, Empty, LargeTitle, Loading, Notice } from './ui';

/** The iOS simulator is the one device without a camera (Android's emulator brings one). */
const NO_CAMERA = Platform.OS === 'ios' && !Device.isDevice;

type Access = 'checking' | 'granted' | 'denied' | 'no_camera';

/** What changes between the QR of the INE and the one of the constancia (X1). */
const KIND_COPY = {
  ine: { title: appIneQrCopy.title, aim: appIneQrCopy.aim, notMatching: ineQrCopy.notIne },
  csf: { title: csfQrCopy.title, aim: csfQrCopy.aim, notMatching: csfQrCopy.notMatching },
} satisfies Record<DocumentQrKind, Record<string, string>>;
const copy = appIneQrCopy;

/**
 * "QR de la INE" (D16-E4): the camera over the whole screen until it reads
 * the small QR on the back, which is saved at once on the document. Any other
 * code (the two big encrypted ones, another QR) is left alone, and after a
 * moment the person is told which one to aim at. Without a camera or its
 * permission it says so: the QR is optional. With `kind` = 'csf' it reads the
 * QR of a constancia instead (X1), which must open a page of the SAT.
 */
export function IneQrScanner({
  client,
  documentId,
  kind = 'ine',
  onClose,
  onSaved,
}: {
  client: Supabase;
  kind?: DocumentQrKind;
  /** The official id the QR goes to; null keeps the scanner closed. */
  documentId: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { box } = useTheme();
  // Read out here: inside a Modal, SafeAreaView finds no insets on iOS.
  const insets = useSafeAreaInsets();
  const edges = {
    paddingTop: insets.top + spacing.md,
    paddingBottom: insets.bottom + spacing.sm,
  };
  return (
    <Modal visible={documentId !== null} animationType="slide" onRequestClose={onClose}>
      <View style={[box.page, styles.page, edges]}>
        {documentId !== null ? (
          <Scanner
            client={client}
            documentId={documentId}
            kind={kind}
            onClose={onClose}
            onSaved={onSaved}
          />
        ) : null}
      </View>
    </Modal>
  );
}

function Scanner({
  client,
  documentId,
  kind,
  onClose,
  onSaved,
}: {
  client: Supabase;
  documentId: string;
  kind: DocumentQrKind;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { box } = useTheme();
  const [access, setAccess] = useState<Access>(NO_CAMERA ? 'no_camera' : 'checking');
  const [hint, setHint] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const other = useRef<OtherCodes | null>(null);
  // The camera reports the same code many times a second: only the first one counts.
  const done = useRef(false);

  useEffect(() => {
    if (NO_CAMERA) return undefined;
    let active = true;
    const apply = (granted: boolean) => {
      if (active) setAccess((now) => (now === 'no_camera' ? now : granted ? 'granted' : 'denied'));
    };
    Camera.requestCameraPermissionsAsync().then(
      ({ granted }) => apply(granted),
      () => apply(false),
    );
    // Back from the phone's settings with the permission on.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      Camera.getCameraPermissionsAsync().then(
        ({ granted }) => apply(granted),
        () => undefined,
      );
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  async function onCode(data: string) {
    if (done.current) return;
    const read = readCode(other.current, data, Date.now(), kind);
    other.current = read.other;
    if (read.url === null) {
      if (read.hint) setHint(true);
      return;
    }
    done.current = true;
    setHint(false);
    setError(null);
    setSaving(true);
    try {
      await attachIneQr(client, documentId, read.url, kind);
      onSaved();
    } catch (e) {
      setError(ineQrErrorMessage(e, kind));
    } finally {
      setSaving(false);
    }
  }

  function retry() {
    other.current = null;
    done.current = false;
    setError(null);
  }

  return (
    <>
      <LargeTitle
        title={KIND_COPY[kind].title}
        subtitle={access === 'granted' ? KIND_COPY[kind].aim : undefined}
      />
      {access === 'no_camera' ? (
        <Empty title={copy.noCamera} body={copy.noCameraHint} />
      ) : access === 'denied' ? (
        <Empty title={copy.denied} body={copy.deniedHint} />
      ) : access === 'checking' ? (
        <Loading />
      ) : (
        <View style={[box.group, styles.camera]}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => void onCode(data)}
            onMountError={() => setAccess('no_camera')}
          />
        </View>
      )}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {saving ? <Notice tone="info">{copy.saving}</Notice> : null}
      {hint && !saving && !error ? (
        <Notice tone="warning">{KIND_COPY[kind].notMatching}</Notice>
      ) : null}
      <View style={styles.actions}>
        {access === 'denied' ? (
          <Button label={copy.openSettings} onPress={() => void Linking.openSettings()} />
        ) : null}
        {error ? <Button label={copy.retry} onPress={retry} /> : null}
        <Button label={copy.close} variant="secondary" disabled={saving} onPress={onClose} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: spacing.md, gap: spacing.md },
  camera: { flex: 1 },
  // The way out stays at the bottom, under the camera or the explanation.
  actions: { marginTop: 'auto', gap: spacing.sm },
});
