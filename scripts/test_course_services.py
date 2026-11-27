"""Regressions for unseen-course extraction and directions through a real road graph."""
import math
import unittest
from unittest.mock import patch

import cv2 as cv
import numpy as np

from detect_course import detect_course
from walking import osm_tour, plan_walk


class CourseServices(unittest.TestCase):
    def test_unseen_course_does_not_require_a_template(self):
        image = np.full((750, 1000, 3), 245, dtype=np.uint8)
        ink = (126, 21, 175)
        points = [(210, 270), (390, 375), (620, 260), (790, 477)]
        for point in points:
            cv.circle(image, point, 17, ink, 3, cv.LINE_AA)
        cv.polylines(image, [np.array([[115, 123], [89, 173], [141, 173]])], True, ink, 3, cv.LINE_AA)
        cv.circle(image, (843, 581), 17, ink, 3, cv.LINE_AA)
        cv.circle(image, (843, 581), 10, ink, 2, cv.LINE_AA)
        with patch('detect_course.shutil.which', return_value=None):
            result = detect_course(image)
        self.assertEqual(result['kind'], 'detected')
        markers = result['markers']
        self.assertEqual([marker['role'] for marker in markers],
                         ['start', 'control', 'control', 'control', 'control', 'finish'])
        self.assertTrue(all(any(math.dist(marker['xy'], point) < 5 for marker in markers) for point in points))

    @patch('walking.osm_query')
    def test_walk_tour_uses_optimized_visit_order_from_provider(self, request):
        positions = [(108.759049, 34.030990), (108.759859, 34.032366), (108.759893, 34.031426), (108.760972, 34.033099)]
        def waypoint(index):
            return {'waypoint_index': index, 'distance': 0}
        def leg(a, b):
            return {'distance': 100., 'duration': 60., 'steps': [{
                'distance': 100, 'maneuver': {'type': 'turn', 'modifier': 'left'},
                'geometry': {'coordinates': [positions[a], positions[b]]},
            }]}
        request.return_value = {'waypoints': [waypoint(i) for i in (0, 2, 1, 3)],
                                'trips': [{'distance': 300., 'legs': [leg(0, 2), leg(2, 1), leg(1, 3)]}]}
        points = [{'id': str(i), 'longitude': x, 'latitude': y} for i, (x,y) in enumerate(positions)]
        planned = osm_tour(positions[0], points[1:])
        self.assertEqual(planned['order'], ['2', '1', '3'])
        self.assertEqual(planned['steps'][0]['instruction'], '左转')
        self.assertEqual(planned['distance'], 100)
        self.assertEqual(planned['totalDistance'], 300)

    @patch('walking.amap')
    @patch.dict('os.environ', {'AMAP_WEB_KEY': 'fixture'})
    def test_amap_returns_walkable_segments_and_uses_real_distances(self, request):
        raw = [(108.759049, 34.030990), (108.759859, 34.032366), (108.759893, 34.031426)]
        gcj = [(x + .004, y - .001) for x, y in raw]
        def output(path, _key, **params):
            if 'convert' in path:
                return {'locations': ';'.join(f'{x:.6f},{y:.6f}' for x,y in gcj)}
            near = params['destination'].startswith(f'{gcj[2][0]:.6f}')
            return {'route': {'paths': [{'distance': 105 if near else 220, 'cost': {'duration': 50}, 'steps': [
                {'instruction': '沿校园道路左转', 'polyline': f'{gcj[0][0]:.6f},{gcj[0][1]:.6f};' + params['destination']}
            ]}]}}
        request.side_effect = output
        points = [{'id': str(i), 'longitude': x, 'latitude': y} for i, (x,y) in enumerate(raw)]
        planned = plan_walk({'origin': points[0], 'destinations': points[1:]})
        self.assertEqual(planned['target'], '2')
        self.assertEqual(planned['steps'][0]['points'][-1], {'longitude': raw[2][0], 'latitude': raw[2][1]})


if __name__ == '__main__':
    unittest.main()
