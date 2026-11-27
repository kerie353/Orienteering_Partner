import '@expo/metro-runtime';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Image, Linking, Platform, ScrollView, StyleSheet, useWindowDimensions, Vibration, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  Appbar, Button, Chip, Icon, MD3LightTheme, PaperProvider, ProgressBar,
  SegmentedButtons, Snackbar, Text, TextInput,
} from 'react-native-paper';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import MapView from './MapView';
import { images, originalOrder, proofFor, sampleCourses } from './data';
import { selectPhoto } from './importPhoto';
import { calibration, Fix } from './location';
import { clock, controls, Course, distance, Edge, Marker, Mode, punch, remaining, Role, Session, validate, XY } from './model';
import { makeRouter, nextTurn, recommend } from './routing';
import { emptyState, read, State, write } from './store';
import { useWalking, walkProgress } from './walking';
import { validServiceUrl } from './serviceUrl';

const colors = { ink: '#162d23', forest: '#183d2c', lime: '#d9f477', bg: '#f4f5ee', white: '#fffef9',
  muted: '#546658', line: '#d7e0d2', pale: '#e8eddf', warm: '#eeeee3' };
const theme = { ...MD3LightTheme, colors: { ...MD3LightTheme.colors, primary: colors.forest,
  onPrimary: colors.white, surface: colors.white, background: colors.bg, secondaryContainer: colors.lime } };
type Page = 'home' | 'course' | 'edit' | 'run' | 'results' | 'history' | 'import';
type Tool = Role | 'route' | 'anchor';
const nonce = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const label = (marker?: Marker) => marker?.role === 'start' ? '起点' : marker?.role === 'finish' ? '终点' :
  marker?.code ? `点标 ${marker.code}` : '选择点标';
const endpoint = (course: Course, role: Role) => course.markers.find((marker) => marker.role === role);
const modeName = (mode: Mode) => mode === 'ordered' ? '顺序模式' : '积分模式';

export default function App() {
  return <SafeAreaProvider><PaperProvider theme={theme}><AppContent /></PaperProvider></SafeAreaProvider>;
}

function AppContent() {
  const { width } = useWindowDimensions();
  const [data, setData] = useState<State>(emptyState);
  const [loaded, setLoaded] = useState(false);
  const [page, setPage] = useState<Page>('home');
  const [mode, setMode] = useState<Mode>('ordered');
  const [course, setCourse] = useState<Course>(sampleCourses[0]);
  const [result, setResult] = useState<Session>();
  const [selected, select] = useState('');
  const [toast, setToast] = useState('');
  const [now, setNow] = useState(Date.now());
  const [tool, setTool] = useState<Tool>('control');
  const [code, setCode] = useState('');
  const [line, setLine] = useState<{ a: string; points: XY[] }>();
  const [anchor, setAnchor] = useState<XY>();
  const [anchorCoords, setAnchorCoords] = useState('');
  const [routeAttempt, setRouteAttempt] = useState(0);
  const [gps, setGps] = useState(false);
  const [fix, setFix] = useState<Fix>();
  const [follow, setFollow] = useState(true);
  const [voice, setVoice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const [focus, setFocus] = useState<XY>();
  const current = useRef(data);
  const writeQueue = useRef(Promise.resolve());
  const sessionClock = useRef<{ id: string; elapsed: number; base: number } | null>(null);
  useEffect(() => {
    read().then((state) => {
      current.current = state;
      setData(state);
      setUrl(state.recognitionUrl);
    }).catch(() => setToast('读取历史记录失败')).finally(() => setLoaded(true));
  }, []);
  useEffect(() => {
    if (page !== 'run') return;
    const handle = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(handle);
  }, [page]);
  const active = data.active;
  function elapsedTime(session: Session) {
    if (sessionClock.current?.id !== session.id) {
      sessionClock.current = { id: session.id, base: performance.now(),
        elapsed: Math.max(0, now - session.started, session.punches.at(-1)?.elapsed ?? 0) };
    }
    const clock = sessionClock.current;
    return clock.elapsed + performance.now() - clock.base;
  }
  const activeElapsed = active ? elapsedTime(active) : 0;
  const shown = page === 'run' && active ? active.course : course;
  const transform = useMemo(() => calibration(shown.anchors), [shown.anchors]);
  const projected = fix && gps && transform && now - fix.timestamp <= 15000 && fix.accuracy <= 35
    ? transform.project(fix) : undefined;
  const position = projected?.every((coordinate, axis) => coordinate >= 0 &&
    coordinate <= (axis === 0 ? shown.width : shown.height)) ? projected : undefined;
  useEffect(() => {
    if (!gps || page !== 'run') return;
    let disposed = false;
    let watcher: Location.LocationSubscription | undefined;
    Location.requestForegroundPermissionsAsync().then(async (permission) => {
      if (!permission.granted) throw new Error('定位权限未开启');
      if (disposed) return;
      watcher = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, distanceInterval: 2 }, (sample) => {
        if (sample.coords.accuracy !== null && !disposed) {
          setFix({ latitude: sample.coords.latitude, longitude: sample.coords.longitude,
            accuracy: sample.coords.accuracy, timestamp: sample.timestamp });
        }
      });
      if (disposed) watcher.remove();
    }).catch(() => {
      if (!disposed) { setGps(false); setToast('定位未开启，仍可手动打卡'); }
    });
    return () => { disposed = true; watcher?.remove(); };
  }, [gps, page]);

  const courses = useMemo(() => [
    ...sampleCourses.map((sample) => data.courses.find((item) => item.id === sample.id) ?? sample),
    ...data.courses.filter((item) => !sampleCourses.some((sample) => sample.id === item.id)),
  ], [data.courses]);
  const router = useMemo(() => makeRouter(shown), [shown]);
  const from = page === 'run' && active?.punches.length ? active.punches.at(-1)?.markerId : endpoint(shown, 'start')?.id;
  const end = endpoint(shown, 'finish')?.id;
  const todo = active && page === 'run' ? remaining(active) : controls(shown);
  const todoKey = todo.map((marker) => marker.id).join(',');
  const suggestion = useMemo(() => {
    if (shown.mode !== 'score' || !from || !end || !shown.edges.length) return { order: [], complete: false };
    return recommend(from, todoKey ? todoKey.split(',') : [], end, router);
  }, [shown.mode, shown.edges.length, from, end, todoKey, router]);
  const localTarget = shown.mode === 'ordered' ? todo[0]?.id ?? end :
    (todo.some((marker) => marker.id === selected) ? selected : suggestion.order[0] ?? todo[0]?.id ?? end);
  const manualTarget = shown.mode === 'score' && todo.some((marker) => marker.id === selected);
  const navigationTargets = (shown.mode === 'ordered' || manualTarget ? todo.filter((marker) => marker.id === localTarget) : todo);
  const eligible = !todo.length && end ? shown.markers.filter((marker) => marker.id === end) : navigationTargets;
  const departure = shown.markers.find((marker) => marker.id === from);
  const navigationActive = (page === 'run' || page === 'course') && !active?.simulated && shown.source !== 5;
  const online = useWalking(navigationActive ? data.recognitionUrl : '',
    `${shown.id}:${shown.version}:${from}:${modeName(shown.mode)}:${eligible.map((m) => m.id).join(',')}:${routeAttempt}`,
    transform && departure ? transform.locate(departure.xy) : undefined,
    transform ? eligible.map((marker) => ({ id: marker.id, ...transform.locate(marker.xy) })) : [],
    gps && fix && position ? fix : undefined,
    transform && shown.mode === 'score' && !manualTarget && todo.length && end
      ? [...todo, ...shown.markers.filter((marker) => marker.id === end)]
        .map((marker) => ({ id: marker.id, ...transform.locate(marker.xy) }))
      : undefined);
  const routeTarget = online.walk?.target ?? localTarget;
  const routeOrder = page !== 'course' ? [routeTarget] :
    shown.mode === 'ordered' ? [...todo.map((m) => m.id), end] :
    suggestion.complete ? [...suggestion.order, end] : [routeTarget];
  const plannedLegs = routeOrder.map((to, i) => {
    const origin = i === 0 ? from : routeOrder[i - 1];
    return origin && to ? router(origin, to) : null;
  });
  const connected = plannedLegs.every(Boolean);
  const onlineRoute = online.walk && transform
    ? (page === 'course' && online.walk.overview ? online.walk.overview :
        online.walk.steps.flatMap((step) => step.points)).map(transform.project)
    : undefined;
  const route = onlineRoute ?? (connected ? plannedLegs : plannedLegs.slice(0, 1))
    .flatMap((leg, i) => leg?.line.slice(i ? 1 : 0) ?? []);
  const guidance = online.walk ? walkProgress(online.walk, gps && fix && position ? fix : undefined) : undefined;
  const announcement = page === 'run' && voice ? guidance?.instruction : undefined;
  useEffect(() => {
    if (!announcement) return;
    Speech.speak(announcement, { language: 'zh-CN' });
    return () => { void Speech.stop(); };
  }, [announcement]);
  const selectedMarker = shown.markers.find((marker) => marker.id === selected);
  const targetMarker = shown.markers.find((marker) => marker.id === routeTarget);
  const panelMarker = selectedMarker ?? targetMarker;
  const estimate = panelMarker && transform?.locate(panelMarker.xy);
  const goal = targetMarker && transform?.locate(targetMarker.xy);
  const approach = fix && goal && position ? {
    north: (goal.latitude - fix.latitude) * 111320,
    east: (goal.longitude - fix.longitude) * 111320 * Math.cos(fix.latitude * Math.PI / 180),
  } : undefined;
  const remainingMeters = approach && Math.hypot(approach.east, approach.north);
  const heading = approach && ['北', '东北', '东', '东南', '南', '西南', '西', '西北'][
    (Math.round(Math.atan2(approach.east, approach.north) * 4 / Math.PI) + 8) % 8];
  const turn = route.length > 1 ? nextTurn(route, position ?? route[0]) : null;
  const turnLocation = turn && transform?.locate(turn.xy);
  const turnMeters = turnLocation && fix && position ? Math.hypot(
    (turnLocation.latitude - fix.latitude) * 111320,
    (turnLocation.longitude - fix.longitude) * 111320 * Math.cos(fix.latitude * Math.PI / 180),
  ) : undefined;
  const lastFix = useRef(0);
  useEffect(() => {
    if (!position || !fix || page !== 'run' || !gps || fix.timestamp === lastFix.current) return;
    lastFix.current = fix.timestamp;
    const state = current.current;
    if (!state.active || state.active.simulated) return;
    const trail = state.active.track ?? [];
    if (trail.length && distance(position, trail[trail.length - 1]) < 2) return;
    commit({ ...state, active: { ...state.active, track: [...trail.slice(-2999), position] } });
  }, [position, fix, gps, page]);

  function commit(next: State) {
    current.current = next;
    setData(next);
    writeQueue.current = writeQueue.current.catch(() => {}).then(() => write(next));
    writeQueue.current.catch(() => setToast('本地记录保存失败，请检查设备存储'));
  }
  function openCourse(item: Course) {
    setCourse(item); select(''); setFocus(undefined); setPage('course');
  }
  function begin(simulated = false) {
    if (!validate(course)) { setToast('请先在编辑器补齐起点、终点和控制点'); return; }
    if (current.current.active) {
      setToast('已有正在进行的训练，请先继续或结束该训练');
      return;
    }
    const started = Date.now();
    setNow(started);
    commit({ ...current.current, active: { id: nonce(), course, started, status: 'running', punches: [], simulated } });
    select(''); setFocus(undefined);
    setFollow(true); setFix(undefined);
    setGps(!simulated && Boolean(data.recognitionUrl && calibration(course.anchors)));
    setPage('run');
  }
  function savePunch(id: string) {
    const state = current.current;
    if (!state.active) return;
    const [next, message] = punch(state.active, id, state.active.started + elapsedTime(state.active));
    setToast(message);
    if (next === state.active) return;
    if (Platform.OS !== 'web') Vibration.vibrate(120);
    select('');
    if (next.status === 'finished') {
      commit({ ...state, active: null, results: [next, ...state.results] });
      setResult(next); setPage('results'); setGps(false);
    } else commit({ ...state, active: next });
  }
  function stop() {
    const state = current.current;
    if (!state.active) return;
    const stopped: Session = { ...state.active, status: 'stopped',
      ended: state.active.started + elapsedTime(state.active) };
    commit({ ...state, active: null, results: [stopped, ...state.results] });
    setResult(stopped); setGps(false); setPage('results');
  }
  function openEditor() {
    setTool('control'); setAnchorCoords(''); setCode(''); setLine(undefined); select(''); setAnchor(undefined); setFocus(undefined); setPage('edit');
  }
  function onMap(event: Parameters<typeof MapView>[0]['onEvent'] extends (e: infer E) => void ? E : never) {
    if (page !== 'edit') {
      if (event.type === 'marker') { select(event.id); setFocus(undefined); }
      return;
    }
    const xy: XY = [Math.round(event.xy[0]), Math.round(event.xy[1])];
    if (xy[0] < 0 || xy[0] > course.width || xy[1] < 0 || xy[1] > course.height) return;
    if (tool === 'anchor') { setAnchor(xy); return; }
    if (tool === 'route') { addRoadVertex(xy, event.type === 'marker' ? event.id : undefined); return; }
    if (event.type === 'marker') {
      if (tool === 'start' || tool === 'finish') {
        if (event.id === tool) return;
        setCourse({ ...course,
          markers: [...course.markers.filter((item) => item.id !== event.id && item.role !== tool),
            { id: tool, role: tool, xy }],
          edges: course.edges.filter((item) => ![event.id, tool].includes(item.a) && ![event.id, tool].includes(item.b)),
        });
        setToast(tool === 'start' ? '已设为起点' : '已设为终点');
        return;
      }
      const marker = course.markers.find((item) => item.id === event.id);
      select(event.id); setCode(marker?.code ?? ''); return;
    }
    const existing = selected ? course.markers.find((item) => item.id === selected) : undefined;
    if (existing) {
      const edges = course.edges.map((edge) => ({ ...edge, line: edge.line.map((point, index) =>
        ((edge.a === existing.id && index === 0) || (edge.b === existing.id && index === edge.line.length - 1)) ? xy : point) }));
      setCourse({ ...course, edges, markers: course.markers.map((item) => item.id === existing.id ? { ...item, xy } : item) });
      select(''); setCode(''); return;
    }
    const plannedCode = originalOrder(course)[controls(course).length];
    const markerCode = code.trim() || plannedCode || String(31 + controls(course).length);
    if (tool === 'control' && controls(course).some((point) => point.code === markerCode)) {
      setToast('该点标代码已存在，请填写其他代码'); return;
    }
    const id = tool === 'control' ? 'c-' + nonce() : tool;
    const markers = tool === 'control' ? course.markers : course.markers.filter((point) => point.role !== tool);
    setCourse({ ...course, markers: [...markers, { id, role: tool, xy, code: tool === 'control' ? markerCode : undefined }] });
    setCode('');
  }
  function addRoadVertex(xy: XY, marker?: string) {
    if (!line) { setLine({ a: marker ?? 'j-' + nonce(), points: [xy] }); return; }
    if (!marker) { setLine({ ...line, points: [...line.points, xy] }); return; }
    finishRoad(marker, [...line.points, xy]);
  }
  function finishRoad(b: string, points: XY[]) {
    if (!line || points.length < 2 || line.a === b) { setToast('请选择另一处作为路段终点'); return; }
    const edge: Edge = { id: nonce(), a: line.a, b, line: points };
    const filtered = course.edges.filter((item) => !((item.a === edge.a && item.b === edge.b) || (item.a === edge.b && item.b === edge.a)));
    setCourse({ ...course, edges: [...filtered, edge] });
    setLine(undefined); setToast('已记录路段，请走测确认通行');
  }
  function saveCourse() {
    const updated = { ...course, version: course.version + 1 };
    const state = current.current;
    commit({ ...state, courses: [...state.courses.filter((item) => item.id !== course.id), updated] });
    openCourse(updated); setToast('课程已保存');
  }
  function removeMarker() {
    setCourse({ ...course, markers: course.markers.filter((item) => item.id !== selected),
      edges: course.edges.filter((edge) => edge.a !== selected && edge.b !== selected) });
    select(''); setCode('');
  }
  function moveVisit(offset: number) {
    const list = controls(course);
    const index = list.findIndex((marker) => marker.id === selected);
    const newIndex = index + offset;
    if (index < 0 || newIndex < 0 || newIndex >= list.length) return;
    [list[index], list[newIndex]] = [list[newIndex], list[index]];
    setCourse({ ...course, markers: [...course.markers.filter((marker) => marker.role !== 'control'), ...list] });
  }
  async function captureAnchor() {
    if (!anchor) return;
    setBusy(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) throw new Error('定位权限未开启');
      const sample = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      if (sample.coords.accuracy == null || sample.coords.accuracy > 35) throw new Error('定位误差较大，请在开阔处重试');
      const point = { xy: anchor, latitude: sample.coords.latitude, longitude: sample.coords.longitude, accuracy: sample.coords.accuracy };
      setCourse({ ...course, anchors: [...course.anchors, point] });
      setAnchor(undefined); setToast('已记录校准地标');
    } catch (error) { setToast(error instanceof Error ? error.message : '获取定位失败'); }
    finally { setBusy(false); }
  }
  async function importImage(camera: boolean) {
    const endpointUrl = url.trim();
    if (!validServiceUrl(endpointUrl)) { setToast('请输入 HTTPS 地址或局域网 HTTP 地址'); return; }
    setBusy(true);
    try {
      const item = await selectPhoto(camera, endpointUrl);
      if (!item) return;
      const draft = item.course;
      const state = current.current;
      commit({ ...state, recognitionUrl: endpointUrl, courses: [...state.courses, draft] });
      setCourse(draft); setMode(draft.mode); openEditor();
      setToast(item.method === 'template' ? '已识别课程，请核对点位' : item.method === 'detected' ?
        `已自动提取 ${controls(draft).length} 个候选控制点，请核对起终点` :
        item.detectionError ?? (endpointUrl ? '未识别到清晰点圈，可以手动补点' : '已导入照片。连接服务后可自动提取点位'));
    } catch (error) { setToast(error instanceof Error ? error.message : '读图失败'); }
    finally { setBusy(false); }
  }

  const goHome = () => { setGps(false); setFocus(undefined); select(''); setPage('home'); };
  const headers = { home: '长安定向', course: course.name, edit: '编辑训练地图',
    run: '训练中', results: '训练结果', history: '训练记录', import: '导入纸图' };
  const points = controls(shown);
  const proof = proofFor(shown.source, panelMarker?.code);
  const station = panelMarker?.role === 'control' && shown.mode === 'ordered'
    ? `第 ${points.findIndex((item) => item.id === panelMarker.id) + 1} 站 · ` : '';

  return <SafeAreaView style={styles.safe}>
    <View style={[styles.shell, width >= 900 && styles.wide]}>
      <Appbar.Header mode="small" statusBarHeight={0} style={styles.bar}>
        {page === 'home' ? <View style={styles.brand}><Icon source="compass" size={23} color={colors.lime} /></View>
          : <Appbar.BackAction onPress={page === 'edit' ? () => openCourse(courses.find((c) => c.id === course.id) ?? course) : goHome} />}
        <Appbar.Content title={headers[page]} titleStyle={styles.header} />
        {page === 'home' && <Appbar.Action icon="cog-outline" accessibilityLabel="识别与导航服务" onPress={() => setPage('import')} />}
        {page === 'home' && <Appbar.Action icon="history" accessibilityLabel="训练记录" onPress={() => setPage('history')} />}
      </Appbar.Header>
      {!loaded ? <View style={styles.body}><Text>正在读取课程…</Text></View> :
        page === 'home' ? <ScrollView contentContainerStyle={styles.body}>
          <View style={styles.hero}>
            <Text style={styles.heroKicker}>西北工业大学 · 长安校区</Text>
            <Text style={styles.heroTitle}>校园定向{'\n'}训练</Text>
            <View style={styles.heroBottom}><Text style={styles.heroDetail}>用纸图探索校园</Text>
              <View style={styles.compass}><Icon source="compass-outline" color={colors.lime} size={55} /></View></View>
          </View>
          {active && <Button mode="contained-tonal" icon="play" onPress={() => setPage('run')}>继续上次训练</Button>}
          <Text variant="titleLarge" style={styles.section}>选择课程</Text>
          <SegmentedButtons value={mode} onValueChange={(value) => setMode(value as Mode)}
            buttons={[{ value: 'ordered', label: '顺序模式', icon: 'sort-numeric-ascending' }, { value: 'score', label: '积分模式', icon: 'flag-variant-outline' }]} />
          {courses.filter((item) => item.mode === mode).map((item) => <View key={item.id} style={styles.courseCard}>
            {item.source ? <Image accessibilityLabel={item.name + '缩略图'} source={images[item.source]} style={styles.thumbnail} />
              : <View style={styles.placeholder}><Icon source="map-outline" size={27} color={colors.forest} /></View>}
            <View style={styles.cardText}>
              <Text variant="titleMedium" style={styles.bold}>{item.name}</Text>
              <Text style={styles.muted}>{controls(item).length ? `${controls(item).length} 个控制点` : '待录入点位'}
                {item.printedKm ? `  ·  ${item.printedKm} km（纸图）` : ''}</Text>
              <Button mode="text" style={styles.open} compact onPress={() => openCourse(item)}>打开课程</Button>
            </View>
          </View>)}
          <Button mode="contained" icon="camera-outline" onPress={() => setPage('import')}>拍照或导入纸图</Button>
          <Button mode="text" icon="map-legend" onPress={() => { setCourse({ ...sampleCourses[0], name: '纸图图例', source: 5,
            width: 1680, height: 1260, markers: [], edges: [], anchors: [] }); setPage('course'); }}>查看纸图图例</Button>
        </ScrollView> :
        page === 'import' ? <ScrollView contentContainerStyle={styles.body}>
          <Text variant="headlineSmall" style={styles.bold}>选取一张完整纸图</Text>
          <Text style={styles.muted}>拍下完整起终点、点圈和说明表。连接服务后自动提取陌生纸图上的候选点位。</Text>
          <Button mode="contained" icon="camera" loading={busy} disabled={busy} onPress={() => importImage(true)}>拍摄课程图</Button>
          <Button mode="outlined" icon="image-outline" disabled={busy} onPress={() => importImage(false)}>从相册选择</Button>
          <TextInput mode="outlined" label="识别与导航服务地址" value={url} onChangeText={setUrl}
            placeholder="https://你的识别服务" autoCapitalize="none" autoCorrect={false} />
          <Button mode="text" onPress={() => {
            if (!validServiceUrl(url.trim())) { setToast('请输入 HTTPS 地址或局域网 HTTP 地址'); return; }
            commit({ ...current.current, recognitionUrl: url.trim() });
            setToast('服务地址已保存');
          }}>保存服务地址</Button>
          <Text style={styles.muted}>这台服务接收你选的纸图，也会在开启导航时按校准后的坐标请求步行路线。</Text>
        </ScrollView> :
        page === 'history' || page === 'results' ? <ScrollView contentContainerStyle={styles.body}>
          {page === 'results' && result ? <>
            <View style={styles.hero}>
              <Text style={styles.heroKicker}>{result.status === 'finished' ? '已完成' : '提前结束'} · {modeName(result.course.mode)}{result.simulated ? ' · 模拟' : ''}</Text>
              <Text style={styles.timer}>{clock((result.ended ?? result.started) - result.started)}</Text>
              <Text style={styles.heroDetail}>{result.course.name} · 到访 {result.punches.filter((p) => p.markerId !== endpoint(result.course, 'finish')?.id).length}/{controls(result.course).length}</Text>
            </View>
            {result.track && result.track.length > 1 && <View style={styles.mapBox}>
              <MapView course={result.course} track={result.track} done={result.punches.map((visit) => visit.markerId)}
                onEvent={() => {}} />
            </View>}
            <Text variant="titleLarge" style={styles.section}>分段成绩</Text>
            {result.punches.map((visit, index) => <View key={visit.markerId} style={styles.resultRow}>
              <Text style={styles.bold}>{label(result.course.markers.find((point) => point.id === visit.markerId))}</Text>
              <Text>{clock(visit.elapsed - (result.punches[index - 1]?.elapsed ?? 0))}</Text>
              <Text style={styles.muted}>{visit.method === 'simulated' ? '模拟' : '手动'} · {clock(visit.elapsed)}</Text>
            </View>)}
            {remaining(result).length > 0 && <Text>未到访 {remaining(result).map((m) => m.code).join('、')}</Text>}
            <Button mode="contained" onPress={goHome}>返回课程</Button>
            <Button onPress={() => setPage('history')}>全部训练记录</Button>
          </> : <>
            <Text variant="titleLarge" style={styles.section}>本地训练记录</Text>
            {!data.results.length && <Text style={styles.muted}>完成训练后，分段成绩会保存在这里。</Text>}
            {data.results.map((item) => <Button key={item.id} mode="outlined"
              onPress={() => { setResult(item); setPage('results'); }}>
              {item.course.name} · {clock((item.ended ?? item.started) - item.started)}{item.simulated ? ' · 模拟' : ''}
            </Button>)}
          </>}
        </ScrollView> : <ScrollView contentContainerStyle={styles.mapBody}>
          {page === 'run' && active && <View style={styles.hud}>
            <View style={styles.split}><View><Text style={styles.heroKicker}>{active.simulated ? '模拟训练' : modeName(shown.mode)}</Text>
              <Text style={styles.timer}>{clock(activeElapsed)}</Text></View>
              <View><Text style={styles.heroKicker}>到访进度</Text><Text style={styles.count}>{points.length - todo.length}/{points.length}</Text></View></View>
            <ProgressBar style={styles.progress} progress={(points.length - todo.length) / Math.max(1, points.length)} color={colors.lime} />
          </View>}
          {page === 'edit' && <>
            <TextInput dense mode="outlined" label="课程名称" value={course.name}
              onChangeText={(name) => setCourse({ ...course, name })} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              {([['control', '控制点'], ['start', '起点'], ['finish', '终点'], ['route', '可走路线'], ['anchor', '定位地标']] as const)
                .map(([value, title]) => <Chip key={value} selected={tool === value} onPress={() => {
                  setTool(value); select(''); setCode(''); setLine(undefined); setAnchor(undefined);
                }}>{title}</Chip>)}
            </ScrollView>
            <Text style={styles.muted}>{tool === 'route' ? '点控制点作为两端，沿可走道路逐点画折线。' :
              tool === 'anchor' ? '到达图中地标，点击对应位置并采集手机定位。' :
                selected ? '点击空白处移动所选点标。' : '点击图面放置标记，点击已有标记可以移动或编辑。'}</Text>
            {tool === 'control' && <TextInput dense mode="outlined" label="点标代码" value={code} onChangeText={setCode} />}
          </>}
          {page === 'course' && shown.source !== 5 && <View style={styles.chips}>
            <Chip icon="flag-outline">{modeName(shown.mode)}</Chip>
            <Chip icon="map-marker-outline">{points.length} 个控制点</Chip>
            <Chip icon="crosshairs-gps">{transform ? '估计坐标' : '图上坐标'}</Chip>
          </View>}
          <View style={styles.mapBox}>
            <MapView key={shown.id + ':' + shown.source} course={shown} target={routeTarget} selected={selected}
              done={active && page === 'run' ? active.punches.map((item) => item.markerId) : []}
              route={page === 'edit' ? [] : route} draft={line?.points} showNetwork={page === 'edit'}
              position={page === 'edit' ? anchor : position} track={page === 'run' ? active?.track : undefined}
              focus={page === 'run' && follow && position ? position : focus} onEvent={onMap} />
          </View>
          {page === 'edit' ? <>
            {tool === 'route' && <View style={styles.chips}>
              <Button onPress={() => setLine(undefined)} disabled={!line}>清除绘制</Button>
              <Button disabled={!course.edges.length} onPress={() => setCourse({ ...course, edges: course.edges.slice(0, -1) })}>撤销上一段</Button>
            </View>}
            {tool === 'anchor' && <View style={styles.chips}>
              <Button disabled={!anchor || busy} loading={busy} onPress={captureAnchor}>采集地标定位</Button>
              <Text style={styles.muted}>已采集 {course.anchors.length} 个</Text>
            </View>}
            {tool === 'anchor' && <>
              <TextInput dense mode="outlined" label="地标经纬度（经度,纬度 · WGS84）" value={anchorCoords} onChangeText={setAnchorCoords} />
              <Button disabled={!anchor || !anchorCoords.trim()} onPress={() => {
                const parts = anchorCoords.trim().split(/[,，]\s*/).map(Number);
                if (!anchor || parts.length !== 2 || !parts.every(Number.isFinite) ||
                    !(parts[0] >= 108.747 && parts[0] <= 108.773 && parts[1] >= 34.022 && parts[1] <= 34.042)) {
                  setToast('请输入长安校区内的 WGS84 经度和纬度'); return;
                }
                setCourse({ ...course, anchors: [...course.anchors, {
                  xy: anchor, longitude: parts[0], latitude: parts[1], accuracy: 0,
                }] });
                setAnchor(undefined); setAnchorCoords('');
              }}>添加已知地标</Button>
              <Text style={styles.muted}>选择三个分散的对应地标后即可为纸图规划步行路线。</Text>
            </>}
            {selectedMarker && tool !== 'route' && tool !== 'anchor' && <View style={styles.chips}>
              <Button compact disabled={selectedMarker.role !== 'control' || !code.trim()} onPress={() => {
                if (controls(course).some((m) => m.id !== selected && m.code === code.trim())) {
                  setToast('其他点标正在使用该代码'); return;
                }
                setCourse({ ...course, markers: course.markers.map((m) => m.id === selected
                  ? { ...m, code: code.trim(), clue: m.code === code.trim() ? m.clue : undefined } : m) });
                select(''); setCode('');
              }}>改代码</Button>
              <Button compact onPress={() => moveVisit(-1)}>前移</Button>
              <Button compact onPress={() => moveVisit(1)}>后移</Button>
              <Button compact onPress={removeMarker}>移除点位</Button>
            </View>}
            <SegmentedButtons value={course.mode} onValueChange={(value) => setCourse({ ...course, mode: value as Mode })}
              buttons={[{ value: 'ordered', label: '顺序训练' }, { value: 'score', label: '积分训练' }]} />
            <Button mode="contained" onPress={saveCourse}>保存课程</Button>
          </> : shown.source !== 5 && <>
            <View style={styles.pointCard}>
              <View style={styles.split}><Text variant="titleMedium" style={styles.bold}>{station}{label(panelMarker)}</Text>
                {page === 'run' && targetMarker && <Button compact onPress={() => { setFollow(false); select(targetMarker.id); setFocus([...targetMarker.xy]); }}>查看目标</Button>}</View>
              {panelMarker && <Text style={styles.muted}>{panelMarker.clue ??
                (proof ? '点标位置线索见原表' : '此点暂无说明')}
                {estimate ? ` · ${estimate.latitude.toFixed(5)}, ${estimate.longitude.toFixed(5)}（估计）` :
                  ` · 图上 ${Math.round(panelMarker.xy[0])}, ${Math.round(panelMarker.xy[1])}`}</Text>}
              {proof && <Image source={proof} style={styles.proof} resizeMode="contain" accessibilityLabel="纸质点标说明原表" />}
              {online.walk && guidance && <>
                <Text variant="titleMedium" style={styles.bold}>{guidance.instruction}</Text>
                <Text style={styles.muted}>{online.walk.provider === 'amap' ? '高德步行' : 'OpenStreetMap 步行'} · 剩余约 {Math.round(guidance.remaining)} 米
                  {online.walk.duration > 0 ? ` · 约 ${Math.max(1, Math.ceil(online.walk.duration * guidance.remaining / Math.max(1, online.walk.distance) / 60))} 分钟` : ''}</Text>
                {online.walk.provider === 'osm' && <Text style={styles.muted}>
                  <Text onPress={() => Linking.openURL('https://www.openstreetmap.org/copyright')}>© OpenStreetMap 贡献者</Text>
                  {' · '}<Text onPress={() => Linking.openURL('https://www.openstreetmap.org/fixthemap')}>修改地图</Text>
                </Text>}
                {!!online.walk.roadOffset && <Text style={styles.muted}>道路接近点与点标相距约 {online.walk.roadOffset} 米，末段请按纸图寻找。</Text>}
              </>}
              {online.loading && <Text style={styles.muted}>{online.walk ? '正在重新规划步行路线…' : '正在规划步行路线…'}</Text>}
              {online.error && <View style={styles.chips}>
                <Text style={styles.muted}>{online.error}</Text><Button compact onPress={() => setRouteAttempt((value) => value + 1)}>重算</Button>
              </View>}
              {!online.walk && !online.loading && !online.error && <Text style={styles.muted}>
                {route.length > 1 ? '路线沿已录入路段' : !transform ?
                  '标定三个对应地标后可自动规划步行路线' : '连接导航服务后可自动算路'}</Text>}
              {page === 'run' && !online.walk && turn && <Text style={styles.bold}>
                {turnMeters !== undefined && turn.direction !== '沿路线前行' ? `约 ${Math.round(turnMeters)} 米后` : ''}
                {turn.direction}
              </Text>}
              {page === 'run' && remainingMeters !== undefined && <Text style={styles.bold}>
                {label(targetMarker)} · {heading ? `向${heading} · ` : ''}直线约 {Math.round(remainingMeters)} 米
              </Text>}
            </View>
            {page === 'course' ? <>
              {online.walk?.order && <Text style={styles.muted}>
                推荐路线 {online.walk.order.map((id) => id === end ? '终点' : points.find((point) => point.id === id)?.code).filter(Boolean).join(' → ')}
                {online.walk.totalDistance ? ` · 全程约 ${Math.round(online.walk.totalDistance)} 米` : ''}
              </Text>}
              {!online.walk?.order && shown.mode === 'score' && suggestion.complete && suggestion.order.length > 0 && <Text style={styles.muted}>
                推荐到访次序 {suggestion.order.map((id) => points.find((point) => point.id === id)?.code).join(' → ')}
              </Text>}
              <Button mode="contained" icon="play" onPress={() => begin()}>开始训练</Button>
              <View style={styles.chips}><Button onPress={openEditor}>编辑地图</Button>
                {!transform && <Button onPress={() => { openEditor(); setTool('anchor'); }}>校准地图</Button>}
                {!data.recognitionUrl && <Button onPress={() => setPage('import')}>连接导航服务</Button>}
                <Button onPress={() => begin(true)}>模拟训练</Button></View>
            </> : active && <>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                {(todo.length ? todo : end ? [endpoint(shown, 'finish')!] : []).map((marker) =>
                  <Chip selected={marker.id === panelMarker?.id} key={marker.id} onPress={() => {
                    setFollow(false); select(marker.id); setFocus([...marker.xy]);
                  }}>{label(marker)}</Chip>)}
              </ScrollView>
              <Button mode="contained" icon="check" disabled={!panelMarker} onPress={() => {
                if (panelMarker) savePunch(panelMarker.id);
              }}>{active.simulated ? '模拟到访' : '手动确认到访'}</Button>
              <View style={styles.chips}><Button disabled={!transform} onPress={() => setGps(!gps)}>
                {gps ? '关闭 GPS 定位' : '开启 GPS 定位'}</Button>
                {gps && <Button onPress={() => setFollow(!follow)}>{follow ? '暂停跟随位置' : '跟随我的位置'}</Button>}
                {online.walk && <Button onPress={() => setVoice(!voice)}>{voice ? '关闭语音' : '开启语音'}</Button>}
                <Button onPress={stop}>结束训练</Button></View>
              {active.punches.length > 0 && <Text style={styles.muted}>上一段 {clock(active.punches.at(-1)!.elapsed -
                (active.punches.at(-2)?.elapsed ?? 0))}</Text>}
              <Text style={styles.muted}>{gps ? (fix ? `手机定位误差约 ${Math.round(fix.accuracy)} 米` : '正在获取定位')
                : '当前为手动到访 · 1 米自动判定待现场验收'}</Text>
            </>}
          </>}
        </ScrollView>}
      <Snackbar visible={Boolean(toast)} onDismiss={() => setToast('')} duration={2600}>{toast}</Snackbar>
    </View>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  shell: { flex: 1, width: '100%', alignSelf: 'center', backgroundColor: colors.bg },
  wide: { maxWidth: 720, borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.line },
  bar: { backgroundColor: colors.bg, borderBottomWidth: 1, borderBottomColor: colors.line, height: 58 },
  header: { color: colors.ink, fontFamily: 'System', fontSize: 20, fontWeight: '800' },
  brand: { width: 37, height: 37, borderRadius: 12, marginLeft: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.forest },
  body: { padding: 16, gap: 14, paddingBottom: 32 },
  hero: { backgroundColor: colors.forest, borderRadius: 24, padding: 23, gap: 10, overflow: 'hidden' },
  heroTitle: { color: colors.white, fontSize: 41, lineHeight: 47, fontWeight: '900', letterSpacing: -1 },
  heroKicker: { color: '#dbe8cf', fontSize: 13, fontWeight: '600' },
  heroDetail: { color: colors.lime, fontSize: 14, fontWeight: '600' },
  heroBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 29 },
  compass: { position: 'absolute', right: 2, bottom: 4, transform: [{ rotate: '-22deg' }], opacity: 0.9 },
  section: { color: colors.ink, fontWeight: '800', marginTop: 6 },
  courseCard: { borderRadius: 18, overflow: 'hidden', minHeight: 106, backgroundColor: colors.white, flexDirection: 'row',
    borderWidth: 1, borderColor: colors.line },
  thumbnail: { width: 104, height: '100%', minHeight: 111 },
  placeholder: { backgroundColor: colors.pale, width: 104, alignItems: 'center', justifyContent: 'center' },
  cardText: { flex: 1, paddingHorizontal: 13, paddingVertical: 11, justifyContent: 'center' },
  muted: { color: colors.muted, fontSize: 13 },
  bold: { fontWeight: '800', color: colors.ink },
  open: { alignSelf: 'flex-start', marginLeft: -5, marginTop: 2 },
  hud: { borderRadius: 18, padding: 14, backgroundColor: colors.forest },
  split: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  timer: { color: colors.white, fontVariant: ['tabular-nums'], fontSize: 34, fontWeight: '800' },
  count: { textAlign: 'right', color: colors.lime, fontSize: 23, fontWeight: '800' },
  progress: { height: 5, borderRadius: 4, marginTop: 8, backgroundColor: '#52755e' },
  mapBody: { padding: 12, gap: 10, paddingBottom: 28 },
  mapBox: { height: 370, borderRadius: 16, overflow: 'hidden', borderColor: colors.line, borderWidth: 1 },
  pointCard: { backgroundColor: colors.white, borderRadius: 16, padding: 12, gap: 5, borderWidth: 1, borderColor: colors.line },
  proof: { width: '100%', height: 45, maxWidth: 360 },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  resultRow: { backgroundColor: colors.white, flexDirection: 'row', justifyContent: 'space-between', padding: 13, borderRadius: 10 },
});
