import index from '../地图索引.json';
import geometry from '../assets/geometry.json';
import { Course, Marker, XY } from './model';

export const images: Record<number, number> = {
  1: require('../assets/sheet-1.jpg'), 2: require('../assets/sheet-2.jpg'),
  3: require('../assets/sheet-3.jpg'), 4: require('../assets/sheet-4.jpg'),
  5: require('../assets/sheet-5.jpg'), 6: require('../assets/sheet-6.jpg'),
};

const proofFiles: Record<string, number> = {};
proofFiles['2-31'] = require('../assets/proof-2-31.jpg');
proofFiles['2-32'] = require('../assets/proof-2-32.jpg');
proofFiles['2-33'] = require('../assets/proof-2-33.jpg');
proofFiles['2-34'] = require('../assets/proof-2-34.jpg');
proofFiles['2-35'] = require('../assets/proof-2-35.jpg');
proofFiles['2-36'] = require('../assets/proof-2-36.jpg');
proofFiles['2-37'] = require('../assets/proof-2-37.jpg');
proofFiles['2-38'] = require('../assets/proof-2-38.jpg');
proofFiles['2-40'] = require('../assets/proof-2-40.jpg');
proofFiles['2-41'] = require('../assets/proof-2-41.jpg');
proofFiles['2-42'] = require('../assets/proof-2-42.jpg');
proofFiles['2-43'] = require('../assets/proof-2-43.jpg');
proofFiles['4-46'] = require('../assets/proof-4-46.jpg');
proofFiles['4-47'] = require('../assets/proof-4-47.jpg');
proofFiles['4-48'] = require('../assets/proof-4-48.jpg');
proofFiles['4-49'] = require('../assets/proof-4-49.jpg');
proofFiles['4-50'] = require('../assets/proof-4-50.jpg');
proofFiles['4-51'] = require('../assets/proof-4-51.jpg');
proofFiles['4-52'] = require('../assets/proof-4-52.jpg');
proofFiles['4-53'] = require('../assets/proof-4-53.jpg');
proofFiles['4-54'] = require('../assets/proof-4-54.jpg');
proofFiles['4-55'] = require('../assets/proof-4-55.jpg');
proofFiles['4-56'] = require('../assets/proof-4-56.jpg');
proofFiles['4-57'] = require('../assets/proof-4-57.jpg');
proofFiles['4-58'] = require('../assets/proof-4-58.jpg');
proofFiles['4-59'] = require('../assets/proof-4-59.jpg');
proofFiles['4-60'] = require('../assets/proof-4-60.jpg');

export const proofFor = (source: number | null, code?: string) => proofFiles[`${source}-${code}`];

const clues: Record<number, Record<string, string>> = {
  2: { '33': '阶梯 · 方向见原图', '42': '中间的突出树', '38': '灌木丛 · 西侧', '31': '突出树' },
  4: { '46': '南边的灌木丛', '47': '灌木丛 · 拐角见原图', '51': '线状灌木丛 · 末端见原图', '52': '北边的突出树 · 南侧', '56': '围栏 · 拐角见原图', '57': '南边的线状灌木丛', '58': '走廊 · 拐角见原图' },
};

export function builtin(number: number): Course {
  const sheet = index.sheets[number - 1];
  const { bounds, size } = geometry[String(number) as keyof typeof geometry];
  const [left, top, right, bottom] = bounds;
  const sourceToDisplay = ([x, y]: number[]): XY => [
    (x - left) * size[0] / (right - left), (y - top) * size[1] / (bottom - top),
  ];
  const markers: Marker[] = (sheet.markers ?? []).map((marker) => ({
    id: marker.code ? `c-${marker.code}` : marker.role,
    role: marker.role as Marker['role'], xy: sourceToDisplay(marker.xy), code: marker.code,
    clue: marker.code ? clues[number]?.[marker.code] : undefined,
  }));
  return {
    id: `sheet-${number}`, version: 1,
    name: ({ 1: '湖区长线', 2: '教学区顺序课', 3: '校园南区顺序课', 4: '湖畔全点挑战', 6: '湖区点位图' })[number] ?? '课程图',
    mode: number === 4 || number === 6 ? 'score' : 'ordered',
    source: number, width: size[0], height: size[1], printedKm: sheet.printedLengthKm,
    finishLeg: sheet.printedFinishLegM, markers,
    edges: number === 2 ? [{
      id: 'photo-34-33', a: 'c-34', b: 'c-33',
      line: [markers[1].xy, ...[[1504, 805], [1515, 877], [1520, 937], [1520, 1041]]
        .map(sourceToDisplay), markers[2].xy],
    }] : [],
    anchors: [],
  };
}

export const sampleCourses = [2, 4, 1, 3, 6].map(builtin);
export function originalOrder(course: Course): string[] {
  return course.source ? index.sheets[course.source - 1].orderedCodes ?? [] : [];
}
