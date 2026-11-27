"""Extract IOF-style purple/red overprint from an unfamiliar map photograph."""
import math
import re
import shutil
import subprocess
from collections import Counter

import cv2 as cv
import numpy as np


def overprint(image):
    hue, saturation, value = cv.split(cv.cvtColor(image, cv.COLOR_BGR2HSV))
    blue, green, red = cv.split(image.astype(np.int16))
    return np.uint8(((hue < 17) | (hue > 138)) & (saturation > 48)
                    & (value > 37) & (red - green > 13) & (red - blue > -14)) * 255


def ring_mask(mask, x, y, radius, tolerance):
    angles = np.arange(48) * (2 * math.pi / 48)
    radii = np.arange(radius - tolerance, radius + tolerance + 1)[:, None]
    xs = np.rint(x + radii * np.cos(angles)).astype(int)
    ys = np.rint(y + radii * np.sin(angles)).astype(int)
    return np.any(mask[np.clip(ys, 0, mask.shape[0] - 1), np.clip(xs, 0, mask.shape[1] - 1)], axis=0)


def remove_grids(mask):
    height, width = mask.shape
    length = max(40, round(width * .085))
    lines = cv.HoughLinesP(mask, 1, math.pi / 180, threshold=38, minLineLength=length, maxLineGap=12)
    if lines is None:
        return mask
    horizontal = []
    vertical = []
    for x1, y1, x2, y2 in lines[:, 0]:
        dx, dy = abs(x2 - x1), abs(y2 - y1)
        if dx > 4 * dy:
            horizontal.append((min(x1, x2), max(x1, x2), (y1 + y2) // 2))
        elif dy > 4 * dx:
            vertical.append((min(y1, y2), max(y1, y2), (x1 + x2) // 2))
    filtered = mask.copy()
    for top, bottom, x in vertical:
        crossings = [(left, right, y) for left, right, y in horizontal
                     if left - 10 < x < right + 10 and top - 12 < y < bottom + 12]
        if len({y // 12 for _, _, y in crossings}) < 4:
            continue
        left = int(max(0, np.quantile([left for left, _, _ in crossings], .25) - 5))
        right = int(min(width, np.quantile([right for _, right, _ in crossings], .75) + 5))
        filtered[max(0, top - 15):min(height, bottom + 15), left:right] = 0
    return filtered


def circle_candidates(mask):
    height, width = mask.shape
    blur = cv.GaussianBlur(mask, (5, 5), 0)
    minimum = max(6, round(width * .006))
    maximum = max(minimum + 4, round(width * .025))
    proposals = cv.HoughCircles(blur, cv.HOUGH_GRADIENT, 1.2, minimum * 1.7,
                                param1=90, param2=16, minRadius=minimum, maxRadius=maximum)
    if proposals is None:
        return []
    candidates = []
    for proposal in proposals[0]:
        x, y, rough = (int(round(value)) for value in proposal)
        if not (rough < x < width - rough and rough < y < height - rough):
            continue
        scores = {radius: ring_mask(mask, x, y, radius, 1)
                  for radius in range(max(5, rough - 3), rough + 4)}
        radius, samples = max(scores.items(), key=lambda item: item[1].mean())
        coverage = float(samples.mean())
        if coverage >= .64 and (samples.reshape(8, 6).mean(axis=1) >= .35).sum() >= 6:
            candidates.append((x, y, radius, coverage))
    # Training maps print control rings at one size. Discard decorative circles and
    # grid artifacts at very different scales while allowing perspective distortion.
    if len(candidates) >= 4:
        votes = Counter()
        for _, _, radius, score in candidates:
            if score >= .8:
                for value in range(radius - 2, radius + 3):
                    votes[value] += score
        if votes:
            typical = votes.most_common(1)[0][0]
            candidates = [item for item in candidates if .65 * typical <= item[2] <= 1.55 * typical]
    unique = []
    for candidate in sorted(candidates, key=lambda item: item[3], reverse=True):
        x, y, radius, _ = candidate
        if not any(math.hypot(x - a, y - b) < .95 * max(radius, r) for a, b, r, _ in unique):
            unique.append(candidate)
    return unique


def double_ring(mask, candidate):
    x, y, radius, _ = candidate
    profile = [ring_mask(mask, x, y, r, 0).mean()
               for r in range(max(4, round(radius * .5)), round(radius * 1.7) + 1)]
    for gap in range(2, len(profile) - 2):
        if profile[gap] < .48 and max(profile[:gap - 1]) >= .78 and max(profile[gap + 2:]) >= .78:
            return True
    return False


def isolated_triangle(mask, typical, circles):
    contours, _ = cv.findContours(mask, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE)
    options = []
    for contour in contours:
        perimeter = cv.arcLength(contour, True)
        if not 3.7 * typical < perimeter < 11.5 * typical:
            continue
        polygon = cv.approxPolyDP(contour, perimeter * .035, True)
        if len(polygon) != 3 or not cv.isContourConvex(polygon):
            continue
        vertices = polygon.reshape(3, 2).astype(float)
        sides = [np.linalg.norm(vertices[i] - vertices[i - 1]) for i in range(3)]
        if min(sides) < typical or max(sides) / min(sides) > 1.45:
            continue
        x, y = vertices.mean(axis=0)
        if any(math.hypot(x - cx, y - cy) < typical * .75 for cx, cy, _, score in circles if score >= .82):
            continue
        options.append((max(sides) / min(sides), [float(x), float(y)]))
    return min(options)[1] if options else None


def read_codes(mask, circles):
    """An optional OCR pass. Only return individually confident, unique numbers."""
    executable = shutil.which('tesseract')
    if not executable or not circles:
        return {}
    tile_height, tile_width = 55, 125
    sheet = np.full((len(circles) * tile_height, tile_width), 255, dtype=np.uint8)
    for index, (x, y, radius, _) in enumerate(circles):
        crop = mask[max(0, y - 2 * radius):y + radius,
                    x + radius:x + 4 * radius]
        if crop.size:
            sheet[index * tile_height + 4:(index + 1) * tile_height - 4, 8:-8] =                 255 - cv.resize(crop, (tile_width - 16, tile_height - 8))
    ok, encoded = cv.imencode('.png', sheet)
    if not ok:
        return {}
    try:
        result = subprocess.run([executable, 'stdin', 'stdout', '--psm', '11', '-c',
                                 'tessedit_char_whitelist=0123456789', 'tsv'],
                                input=encoded.tobytes(), capture_output=True, timeout=3, check=True)
    except (OSError, subprocess.SubprocessError):
        return {}
    labels = {}
    for line in result.stdout.decode(errors='replace').splitlines()[1:]:
        columns = line.split('\t')
        if len(columns) != 12 or not re.fullmatch(r'[0-9]{1,3}', columns[-1]):
            continue
        if float(columns[-2]) < 80:
            continue
        row = (int(columns[7]) + int(columns[9]) // 2) // tile_height
        if row < len(circles):
            labels[row] = columns[-1]
    counts = Counter(labels.values())
    return {index: code for index, code in labels.items() if counts[code] == 1}


def detect_course(image):
    scale = min(1., 1500 / max(image.shape[:2]))
    image = cv.resize(image, None, fx=scale, fy=scale, interpolation=cv.INTER_AREA)
    mask = remove_grids(overprint(image))
    circles = circle_candidates(mask)
    if not circles:
        return None
    circles = sorted(circles, key=lambda item: item[3], reverse=True)[:48]
    circles.sort(key=lambda item: (item[1], item[0]))
    start = isolated_triangle(mask, float(np.median([item[2] for item in circles])), circles)
    if start:
        circles = [item for item in circles if math.dist(start, item[:2]) >= item[2] * .85]
    double = [index for index, circle in enumerate(circles) if double_ring(mask, circle)]
    finish = double[0] if len(double) == 1 else None
    labels = read_codes(mask, circles)
    markers = []
    if start:
        markers.append({'role': 'start', 'xy': [round(value / scale, 1) for value in start]})
    for index, (x, y, _, score) in enumerate(circles):
        role = 'finish' if index == finish else 'control'
        item = {'role': role, 'xy': [round(x / scale, 1), round(y / scale, 1)], 'confidence': round(score, 2)}
        if role == 'control' and index in labels:
            item['code'] = labels[index]
        markers.append(item)
    return {'kind': 'detected', 'markers': markers}
