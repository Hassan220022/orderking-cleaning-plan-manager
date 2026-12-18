import { type BarcodeScanningResult, CameraView, useCameraPermissions } from 'expo-camera';
import jsQR from 'jsqr';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Box, Button, Copy, Glyph, Notice, usePalette } from './ui';

async function readQr(file: File) {
  if (!file.type.startsWith('image/'))
    throw new Error('Choose an image containing the room’s QR code.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('This image could not be opened.'));
      image.src = url;
    });
    const scale = Math.min(1, 1200 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(scale * img.width));
    canvas.height = Math.max(1, Math.floor(scale * img.height));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('This browser cannot decode the image.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pix = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const qr = jsQR(pix.data, pix.width, pix.height, { inversionAttempts: 'attemptBoth' });
    if (!qr?.data) throw new Error('No readable QR code found. Choose a clear, uncropped image.');
    return qr.data;
  } finally {
    URL.revokeObjectURL(url);
  }
}
function WebScanner({ onRead }: { onRead: (raw: string) => void }) {
  const p = usePalette(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <Box style={{ gap: 12 }}>
      <View style={[scan.align, { backgroundColor: p.surface2 }]}>
        <Glyph name="qr-code-outline" size={45} />
        <Copy kind="small" color={p.brand}>
          QR IMAGE TEST
        </Copy>
      </View>
      <Copy kind="section">Decode a room QR</Copy>
      <Copy kind="muted">
        Browser test only. Choose the actual printed QR image. The installed app uses the device
        camera.
      </Copy>
      <Button
        label="Choose QR image"
        icon="image-outline"
        onPress={() => input.current?.click()}
        busy={busy}
      />
      {React.createElement('input', {
        ref: input,
        type: 'file',
        accept: 'image/*',
        'data-testid': 'scan-qr-file',
        'aria-label': 'Room QR image',
        style: { display: 'none' },
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setError('');
          setBusy(true);
          readQr(file)
            .then(onRead)
            .catch((err: unknown) =>
              setError(err instanceof Error ? err.message : 'Unable to read this QR.'),
            )
            .finally(() => setBusy(false));
        },
      })}
      {error ? <Notice message={error} tone="bad" /> : null}
    </Box>
  );
}
function NativeScanner({ onRead, active }: { onRead: (raw: string) => void; active: boolean }) {
  const p = usePalette();
  const [permission, request] = useCameraPermissions();
  const [error, setError] = useState('');
  const accepted = useRef(false);
  useEffect(() => {
    if (!active) accepted.current = false;
  }, [active]);
  if (!permission?.granted)
    return (
      <Box>
        <View style={[scan.align, { backgroundColor: p.surface2 }]}>
          <Glyph name="camera-outline" size={42} />
        </View>
        <Copy kind="section">Allow camera access</Copy>
        <Copy kind="muted">
          The camera checks the QR posted at the room. This is required to confirm a cleaning.
        </Copy>
        <Button
          label="Allow camera"
          onPress={() => {
            void request()
              .then((x) => {
                if (!x.granted && !x.canAskAgain)
                  setError('Camera access is off. Allow it in your phone Settings.');
              })
              .catch(() => setError('Camera permission could not be opened.'));
          }}
        />
        {error ? <Notice message={error} tone="bad" /> : null}
      </Box>
    );
  return (
    <Box style={{ padding: 7 }}>
      <View style={scan.camera}>
        {active ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={(x: BarcodeScanningResult) => {
              if (!accepted.current) {
                accepted.current = true;
                onRead(x.data);
              }
            }}
            onMountError={() =>
              setError('The camera could not start. Close any other camera app and try again.')
            }
          />
        ) : (
          <View style={scan.cameraIdle} />
        )}
        <View pointerEvents="none" style={scan.overlay}>
          <View style={scan.frame} />
        </View>
      </View>
      {error ? (
        <Notice message={error} tone="bad" />
      ) : (
        <Copy kind="muted" style={{ textAlign: 'center' }}>
          Hold the room code inside the frame.
        </Copy>
      )}
    </Box>
  );
}
export function Scanner(props: { onRead: (raw: string) => void; active: boolean }) {
  return Platform.OS === 'web' ? <WebScanner {...props} /> : <NativeScanner {...props} />;
}
const scan = StyleSheet.create({
  align: {
    borderRadius: 13,
    minHeight: 138,
    gap: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  camera: { height: 272, borderRadius: 13, overflow: 'hidden', backgroundColor: '#092723' },
  cameraIdle: { flex: 1 },
  overlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  frame: { width: 175, height: 175, borderWidth: 3, borderColor: '#cbef8e', borderRadius: 22 },
});
