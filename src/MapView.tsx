import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Text } from 'react-native-paper';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import WebView from 'react-native-webview';
import viewer from '../assets/viewer.generated';
import { images } from './data';
import { androidDrawableUri } from './mapAsset';
import { Course, Marker, XY } from './model';

type MapEvent = { type: 'tap'; xy: XY } | { type: 'marker'; id: string; xy: XY };
type ViewerEvent = MapEvent | { type: 'ready' | 'image-loaded' | 'image-error' };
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
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setStatus('loading');
    setImage('');
    async function load() {
      if (course.imageUri) {
        const uri = course.imageUri;
        const value = Platform.OS === 'web' || uri.startsWith('data:') ? uri : 'data:image/jpeg;base64,' + await new File(uri).base64();
        if (active) setImage(value);
        return;
      }
      if (!course.source || !images[course.source]) throw new Error('Course map unavailable');
      const asset = Asset.fromModule(images[course.source]);
      if (Platform.OS === 'web') {
        if (active) setImage(new URL(asset.uri, window.location.href).href);
        return;
      }
      const uri = Platform.OS === 'android' ? androidDrawableUri(asset.localUri ?? asset.uri, asset.type) : undefined;
      // Android release images can resolve to drawable names, which Image can display
      // directly. Copy the drawable to a cache file before reading its bytes for Leaflet.
      const readable = uri ? new Asset({ name: asset.name, type: asset.type, hash: asset.hash, uri }) : asset;
      await readable.downloadAsync();
      if (!readable.localUri) throw new Error('Course map could not be copied');
      const value = await new File(readable.localUri).base64();
      if (!value) throw new Error('Course map is empty');
      if (active) setImage('data:image/jpeg;base64,' + value);
    }
    load().catch(() => { if (active) setStatus('error'); });
    return () => { active = false; };
  }, [attempt, course.source, course.imageUri]);
  useEffect(() => {
    if (status !== 'loading') return;
    const timer = setTimeout(() => setStatus((current) => current === 'loading' ? 'error' : current), 12000);
    return () => clearTimeout(timer);
  }, [attempt, status]);
  const mapSource = useMemo(() => ({ html: viewer }), []);
  const { done, target, selected, route, draft, track, position, showNetwork, focus } = layers;
  const state = useMemo(() => ({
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
  }), [course, done, target, selected, route, draft, track, position, showNetwork, focus]);
  function post(message: unknown) {
    const payload = JSON.stringify(message);
    if (Platform.OS === 'web') browser.current?.contentWindow?.postMessage(payload, '*');
    else native.current?.postMessage(payload);
  }
  useEffect(() => {
    if (loaded && image) post({ image, size: [course.width, course.height] });
  }, [loaded, image, course.width, course.height]);
  useEffect(() => {
    if (!loaded || !image) return;
    post(state);
  }, [state, loaded, image]);
  function receive(data: unknown) {
    if (typeof data !== 'string') return;
    try {
      const event = JSON.parse(data) as ViewerEvent;
      if (event.type === 'ready') setLoaded(true);
      else if (event.type === 'image-loaded') setStatus('ready');
      else if (event.type === 'image-error') setStatus('error');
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
    <View style={styles.frame} accessibilityLabel="课程地图">
      {Platform.OS === 'web' ? (
        <iframe key={attempt} ref={browser} title="课程地图" srcDoc={viewer} sandbox="allow-scripts"
          style={{ width: '100%', height: '100%', border: 0 }}
          onLoad={() => setLoaded(true)} />
      ) : (
        <WebView key={attempt} ref={native} source={mapSource} style={styles.webview} originWhitelist={['about:blank', 'data:*']}
          javaScriptEnabled scrollEnabled={false} onLoadEnd={() => setLoaded(true)}
          onError={() => setStatus('error')}
          onMessage={(event) => receive(event.nativeEvent.data)} />
      )}
      {status !== 'ready' && <View style={styles.notice} accessibilityLiveRegion="polite">
        {status === 'loading' ? <><ActivityIndicator /><Text>正在加载地图…</Text></> : <>
          <Text>地图加载失败</Text>
          <Button mode="outlined" onPress={() => {
            setLoaded(false);
            setStatus('loading');
            setImage('');
            setAttempt((value) => value + 1);
          }}>重新加载</Button>
        </>}
      </View>}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', backgroundColor: '#e7ecdf', flex: 1, minHeight: 310 },
  webview: { backgroundColor: '#e7ecdf' },
  notice: { ...StyleSheet.absoluteFillObject, backgroundColor: '#e7ecdf', alignItems: 'center', justifyContent: 'center', gap: 10 },
});
