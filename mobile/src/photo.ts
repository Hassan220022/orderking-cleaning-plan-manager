import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import type { Photo } from './domain';

export async function choosePhoto(camera = false): Promise<Photo | null> {
  if (camera && Platform.OS !== 'web') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted)
      throw new Error('Allow camera access in Settings to take a proof photo.');
  }
  const opts: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    quality: 0.8,
    base64: false,
    allowsEditing: false,
  };
  const result = camera
    ? await ImagePicker.launchCameraAsync(opts)
    : await ImagePicker.launchImageLibraryAsync(opts);
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (!asset) return null;
  const width = Math.max(1, Math.min(asset.width, 1060));
  const first = await ImageManipulator.manipulateAsync(asset.uri, [{ resize: { width } }], {
    format: ImageManipulator.SaveFormat.JPEG,
    compress: 0.69,
    base64: true,
  });
  const data =
    first.base64 && first.base64.length <= 790000
      ? first.base64
      : (
          await ImageManipulator.manipulateAsync(
            first.uri,
            [{ resize: { width: Math.min(width, 760) } }],
            { format: ImageManipulator.SaveFormat.JPEG, compress: 0.59, base64: true },
          )
        ).base64;
  if (!data || data.length > 790000)
    throw new Error('The proof photo is too large. Pick a smaller image.');
  return { data, mime: 'image/jpeg' };
}
