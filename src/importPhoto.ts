import { Platform } from 'react-native';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { Course, Marker, XY } from './model';
import { builtin } from './data';

type Recognition = { source: number; markers: { id: string; xy: XY }[] };
export async function selectPhoto(camera: boolean, url: string): Promise<{ course: Course; matched: boolean } | null> {
  if (camera && Platform.OS !== 'web') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) throw new Error('请允许相机权限或从相册选择照片。');
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
  const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled) return null;
  const asset = result.assets[0];
  const pipeline = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > 1800) {
    pipeline.resize(asset.width >= asset.height ? { width: 1800 } : { height: 1800 });
  }
  const image = await pipeline.renderAsync();
  const encoded = await image.saveAsync({ base64: true, compress: 0.75, format: SaveFormat.JPEG });
  const photo = 'data:image/jpeg;base64,' + encoded.base64;
  const id = `photo-${Date.now()}`;
  let uri = photo;
  if (Platform.OS !== 'web') {
    const directory = new Directory(Paths.document, 'courses');
    directory.create({ idempotent: true, intermediates: true });
    const destination = new File(directory, id + '.jpg');
    new File(encoded.uri).copy(destination);
    uri = destination.uri;
  }
  let match: Recognition | null = null;
  if (url && encoded.base64) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url.replace(/\/$/, '') + '/recognize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: encoded.base64 }),
        signal: controller.signal,
      });
      if (response.ok) {
        const candidate = await response.json() as Recognition | null;
        if (candidate && [2, 4].includes(candidate.source) && Array.isArray(candidate.markers)) match = candidate;
      }
    } catch {}
    finally { clearTimeout(timeout); }
  }
  const template = match ? builtin(match.source) : null;
  const markers = template?.markers.flatMap((marker) => {
    const located = match?.markers.find((candidate) => candidate.id === marker.id);
    if (!located || !Array.isArray(located.xy) || located.xy.length !== 2 ||
        !located.xy.every((value, axis) => Number.isFinite(value) && value >= 0 && value < [encoded.width, encoded.height][axis])) return [];
    const adjusted: Marker = { ...marker, xy: located.xy, proof: template.source ?? undefined };
    return [adjusted];
  }) ?? [];
  return {
    matched: Boolean(template && markers.length === template.markers.length),
    course: { id, version: 1, name: template ? template.name + ' · 拍摄' : '新拍摄的课程', mode: template?.mode ?? 'ordered',
      source: template?.source ?? null, imageUri: uri, width: encoded.width, height: encoded.height,
      markers, edges: [], anchors: [] },
  };
}
