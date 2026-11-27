import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import WebView from 'react-native-webview';
import viewer from '../assets/viewer.generated';
import { images } from './data';
import { Course, Marker, XY } from './model';

type MapEvent = { type: 'ready' } | { type: 'tap'; xy: XY } | { type: 'marker'; id: string; xy: XY };
type Props = {
  course: Course; done?: string[]; target?: string; selected?: string; route?: XY[];
  draft?: XY[]; track?: XY[]; position?: XY; showNetwork?: boolean; focus?: XY;
  onEvent: (event: MapEvent) => void;
};

export default function MapView({ course, onEvent, ...layers }: Props) {
  const native = useRef<WebView>(null);
  const browser = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [image, setImage] = useState('');
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    let active = true;
    setBroken(false);
    async function load() {
      if (course.imageUri) {
        const uri = course.imageUri;
        const value = Platform.OS === 'web' || uri.startsWith('data:') ? uri : 'data:image/jpeg;base64,' + await new File(uri).base64();
        if (active) setImage(value);
        return;
      }
      if (!course.source) return;
      const asset = Asset.fromModule(images[course.source]);
      if (Platform.OS === 'web') {
        if (active) setImage(new URL(asset.uri, window.location.href).href);
        return;
      }
      await asset.downloadAsync();
      const value = await new File(asset.localUri ?? asset.uri).base64();
      if (active) setImage('data:image/jpeg;base64,' + value);
    }
    load().catch(() => { if (active) setBroken(true); });
    return () => { active = false; };
  }, [course.source, course.imageUri]);
  const mapSource = useMemo(() => ({ html: viewer }), []);
  const { done, target, selected, route, draft, track, position, showNetwork, focus } = layers;
  const state = useMemo(() => ({
    image, size: [course.width, course.height],
    markers: course.markers.map((marker: Marker) => ({
      ...marker, label: marker.code ? '点标 ' + marker.code : marker.role === 'start' ? '起点' : '终点',
      done: done?.includes(marker.id), target: target === marker.id, selected: selected === marker.id,
    })),
    courseLine: course.mode === 'ordered' ? [
      ...course.markers.filter((m) => m.role === 'start'), ...course.markers.filter((m) => m.role === 'control'),
      ...course.markers.filter((m) => m.role === 'finish'),
    ].map((m) => m.xy) : [],
    route: route ?? [], draft: draft ?? [], track: track ?? [], position, focus,
    network: showNetwork ? course.edges.map((edge) => edge.line) : [],
  }), [image, course, done, target, selected, route, draft, track, position, showNetwork, focus]);
  useEffect(() => {
    if (!loaded || !image) return;
    const payload = JSON.stringify(state);
    if (Platform.OS === 'web') browser.current?.contentWindow?.postMessage(payload, '*');
    else native.current?.postMessage(payload);
  }, [state, loaded, image]);
  function receive(data: unknown) {
    if (typeof data !== 'string') return;
    try {
      const event = JSON.parse(data) as MapEvent;
      if (event.type === 'ready') setLoaded(true);
      else if (event.type === 'marker' || event.type === 'tap') onEvent(event);
    } catch {}
  }
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const listener = (event: MessageEvent) => {
      if (event.source === browser.current?.contentWindow) receive(event.data);
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  });
  return (
    <View style={styles.frame} accessibilityLabel={broken ? '地图无法加载' : '课程地图'}>
      {Platform.OS === 'web' ? (
        <iframe ref={browser} title="课程地图" srcDoc={viewer} sandbox="allow-scripts allow-same-origin"
          style={{ width: '100%', height: '100%', border: 0 }}
          onLoad={() => setLoaded(true)} />
      ) : (
        <WebView ref={native} source={mapSource} style={styles.webview} originWhitelist={['about:blank', 'data:*']}
          javaScriptEnabled scrollEnabled={false} onLoadEnd={() => setLoaded(true)}
          onMessage={(event) => receive(event.nativeEvent.data)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', backgroundColor: '#e7ecdf', flex: 1, minHeight: 310 },
  webview: { backgroundColor: '#e7ecdf' },
});
