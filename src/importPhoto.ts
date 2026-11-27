import { Platform } from 'react-native';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { Course, Marker, XY } from './model';
import { builtin } from './data';

type DetectedMarker = { id?: string; role?: Marker['role']; xy: XY; code?: string };
type Recognition = { kind?: 'detected'; source?: number; markers: DetectedMarker[] };
const validPoint = (xy: XY, width: number, height: number) => Array.isArray(xy) && xy.length === 2 &&
  xy.every((value, axis) => Number.isFinite(value) && value >= 0 && value < [width, height][axis]);
export async function selectPhoto(camera: boolean, url: string): Promise<{ course: Course; method: 'template' | 'detected' | 'manual'; detectionError?: string } | null> {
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
  let detectionError: string | undefined;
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
        if (candidate && (candidate.kind === 'detected' || candidate.source === 2 || candidate.source === 4) &&
            Array.isArray(candidate.markers)) match = candidate;
      } else detectionError = '识别服务未能处理这张照片';
    } catch { detectionError = '识别服务暂时无法连接'; }
    finally { clearTimeout(timeout); }
  }
  const template = match?.source ? builtin(match.source) : null;
  const markers: Marker[] = template?.markers.flatMap((marker) => {
    const located = match?.markers.find((candidate) => candidate.id === marker.id);
    return located && validPoint(located.xy, encoded.width, encoded.height)
      ? [{ ...marker, xy: located.xy, proof: template.source ?? undefined }]
      : [];
  }) ?? [];
  if (match?.kind === 'detected') {
    let index = 0;
    const codes = new Set<string>();
    for (const point of match.markers) {
      if (!validPoint(point.xy, encoded.width, encoded.height)) continue;
      if (point.role === 'start' || point.role === 'finish') {
        if (!markers.some((marker) => marker.role === point.role)) {
          markers.push({ id: point.role, role: point.role, xy: point.xy, detected: true });
        }
      } else if (point.role === 'control') {
        index++;
        const code = point.code && !codes.has(point.code) ? point.code : `P${index}`;
        codes.add(code);
        markers.push({ id: `detected-${index}`, role: 'control', xy: point.xy, code, detected: true });
      }
    }
  }
  return {
    method: template && markers.length === template.markers.length ? 'template' : markers.length ? 'detected' : 'manual',
    detectionError,
    course: {
      id, version: 1, name: template ? template.name + ' · 拍摄' : '新拍摄的课程',
      mode: template?.mode ?? 'score', source: template?.source ?? null,
      imageUri: uri, width: encoded.width, height: encoded.height, markers, edges: [], anchors: [],
    },
  };
}
