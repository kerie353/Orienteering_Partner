"""Recognize course photos and plan walks for the Chang'an campus app."""
import argparse
import base64
import binascii
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading

os.environ.setdefault('OPENCV_IO_MAX_IMAGE_PIXELS', '24000000')
import cv2 as cv
import numpy as np

from detect_course import detect_course
from walking import WalkError, plan_walk

ROOT = Path(__file__).resolve().parents[1]
MAX_BYTES = 4_500_000
MAX_EDGE = 1536


def scaled(image):
    height, width = image.shape[:2]
    scale = min(1., MAX_EDGE / max(width, height))
    return cv.resize(image, None, fx=scale, fy=scale, interpolation=cv.INTER_AREA), scale


class Recognizer:
    def __init__(self):
        index = json.loads((ROOT / "地图索引.json").read_text())
        self.sift = cv.SIFT_create(nfeatures=5500)
        self.lock = threading.Lock()
        self.references = []
        for number in (2, 4):
            sheet = index["sheets"][number - 1]
            original, scale = scaled(cv.imread(str(ROOT / sheet["image"])))
            gray = cv.cvtColor(original, cv.COLOR_BGR2GRAY)
            mask = np.zeros(gray.shape, np.uint8)
            height, width = gray.shape
            left, top, right, bottom = (0.04, .18, .64, .94) if number == 2 else (.14, .20, .95, .89)
            mask[int(top * height):int(bottom * height), int(left * width):int(right * width)] = 255
            if number == 4:
                mask[int(.26 * height):int(.87 * height), int(.68 * width):int(.88 * width)] = 0
            markers = np.asarray([item['xy'] for item in sheet['markers']], dtype=np.float32) * scale
            features = self.sift.detectAndCompute(gray, mask)
            self.references.append((number, sheet['markers'], markers, features))

    def recognize(self, image):
        resized, scale = scaled(image)
        gray = cv.cvtColor(resized, cv.COLOR_BGR2GRAY)
        with self.lock:
            query_keys, query_descriptors = self.sift.detectAndCompute(gray, None)
        if query_descriptors is None or len(query_keys) < 40:
            return None
        height, width = gray.shape
        hsv = cv.cvtColor(resized, cv.COLOR_BGR2HSV)
        red = cv.inRange(hsv, (0, 55, 45), (12, 255, 255)) | cv.inRange(hsv, (155, 45, 35), (179, 255, 255))
        candidates = []
        for number, markers, coords, (reference_keys, descriptors) in self.references:
            pairs = cv.BFMatcher().knnMatch(descriptors, query_descriptors, k=2)
            matched = [left for left, right in pairs if left.distance < .72 * right.distance]
            if len(matched) < 40:
                continue
            ref = np.float32([reference_keys[item.queryIdx].pt for item in matched])
            query = np.float32([query_keys[item.trainIdx].pt for item in matched])
            homography, inlier = cv.findHomography(ref, query, cv.RANSAC, 4.)
            if homography is None or inlier is None:
                continue
            inliers = inlier.ravel().astype(bool)
            coverage = cv.contourArea(cv.convexHull(query[inliers])) / (width * height) if inliers.sum() >= 4 else 0
            if inliers.sum() < 40 or coverage < .08:
                continue
            projected = cv.perspectiveTransform(coords[:, None, :], homography).reshape(-1, 2)
            radius_probe = coords[1:-1, None, :] + np.float32([[[20, 0], [0, 20]]])
            probes = cv.perspectiveTransform(radius_probe.reshape(-1, 1, 2), homography).reshape(-1, 2, 2)
            hits = 0
            for xy, points in zip(projected[1:-1], probes):
                x, y = map(int, xy)
                radius = int(min(55, max(8, np.linalg.norm(points - xy, axis=1).mean())))
                if not (radius < x < width - radius and radius < y < height - radius):
                    continue
                patch = red[y-radius:y+radius+1, x-radius:x+radius+1]
                yy, xx = np.ogrid[-radius:radius+1, -radius:radius+1]
                ring = (xx**2 + yy**2 >= (.55 * radius)**2) & (xx**2 + yy**2 <= radius**2)
                if np.count_nonzero(patch[ring]) / ring.sum() >= .08:
                    hits += 1
            if hits < max(5, len(coords[1:-1]) // 2):
                continue
            result = {'source': number, 'markers': [
                {'id': 'c-' + item['code'] if item.get('code') else item['role'],
                 'xy': [round(float(x / scale), 1), round(float(y / scale), 1)]}
                for item, (x, y) in zip(markers, projected)
                if 0 <= x < width and 0 <= y < height
            ]}
            if len(result['markers']) == len(markers):
                candidates.append((int(inliers.sum()), result))
        if not candidates:
            return None
        candidates.sort(key=lambda item: item[0], reverse=True)
        if len(candidates) > 1 and candidates[0][0] < candidates[1][0] * 1.35:
            return None
        return candidates[0][1]


class Handler(BaseHTTPRequestHandler):
    recognizer = None

    def send_json(self, status, body):
        payload = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.end_headers()

    def do_POST(self):
        if self.path not in ('/recognize', '/walk'):
            return self.send_json(404, {'error': 'invalid route'})
        try:
            size = int(self.headers.get('Content-Length', 0))
            if not 0 < size <= MAX_BYTES:
                return self.send_json(413, {'error': 'image too large'})
            content = json.loads(self.rfile.read(size))
            if self.path == '/walk':
                return self.send_json(200, plan_walk(content))
            raw = base64.b64decode(content['image'], validate=True)
            if not raw.startswith(b'\xff\xd8'):
                return self.send_json(400, {'error': 'invalid JPEG'})
            image = cv.imdecode(np.frombuffer(raw, dtype=np.uint8), cv.IMREAD_COLOR)
            if image is None or max(image.shape[:2]) > 6500:
                return self.send_json(400, {'error': 'invalid JPEG'})
            match = self.recognizer.recognize(image) or detect_course(image)
            self.send_json(200, match)
        except WalkError as error:
            self.send_json(error.status, {'error': str(error)})
        except (ValueError, KeyError, TypeError, binascii.Error, cv.error):
            self.send_json(400, {'error': 'invalid image request'})


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--bind', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=8787)
    parser.add_argument('--osm-walking', action='store_true', help='enable personal-use OpenStreetMap walking fallback')
    args = parser.parse_args()
    if args.osm_walking:
        os.environ['NPU_OSM_WALKING'] = '1'
    cv.setNumThreads(2)
    Handler.recognizer = Recognizer()
    ThreadingHTTPServer((args.bind, args.port), Handler).serve_forever()
