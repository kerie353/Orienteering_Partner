"""Walk routing adapter for the Chang'an training area. Keep API keys on the server."""
from concurrent.futures import ThreadPoolExecutor
import json
import math
import os
from threading import Lock
from time import monotonic, sleep
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

# A coarse envelope around the Dongxiang Road campus. Additional road coverage
# should be checked on site. Route geometries are checked again after conversion.
CAMPUS_ENVELOPE = (108.747, 34.022, 108.773, 34.042)
WORKERS = ThreadPoolExecutor(max_workers=4)
OSM_RATE_LOCK = Lock()
OSM_LAST_REQUEST = 0.


class WalkError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def in_campus(point):
    west, south, east, north = CAMPUS_ENVELOPE
    return west <= point[0] <= east and south <= point[1] <= north


def coordinate(value):
    point = float(value['longitude']), float(value['latitude'])
    if not all(map(math.isfinite, point)) or not in_campus(point):
        raise WalkError(422, '坐标超出长安校区训练范围，请检查纸图校准。')
    return point


def amap(path, key, **parameters):
    params = urlencode(dict(parameters, key=key))
    try:
        with urlopen('https://restapi.amap.com' + path + '?' + params, timeout=7) as response:
            data = json.load(response)
    except (URLError, OSError, ValueError):
        raise WalkError(502, '高德路线服务暂时无法连接。') from None
    if str(data.get('status')) != '1':
        code = str(data.get('infocode', ''))
        if code in {'10001', '10002', '10005', '10006', '10007', '10008', '10009', '10044'}:
            raise WalkError(503, '高德 Web 服务 Key、授权或额度需要检查。')
        raise WalkError(502, '高德暂时无法返回这段步行路线。')
    return data


def fmt(point):
    return ','.join(f'{value:.6f}' for value in point)


def pair(value):
    longitude, latitude = value.split(',')
    return float(longitude), float(latitude)


def original(point, samples):
    # AMap only exposes GPS-to-GCJ conversion. Interpolate the official offsets
    # measured at the request endpoints to display the path on the GPS paper map.
    distances = [math.dist(point, converted) for _, converted in samples]
    closest = min(range(len(distances)), key=distances.__getitem__)
    if distances[closest] < .000001:
        return samples[closest][0]
    weights = [distance ** -2 for distance in distances]
    total = sum(weights)
    return tuple(point[axis] + sum(weight * (gps[axis] - gcj[axis])
                                  for weight, (gps, gcj) in zip(weights, samples)) / total
                 for axis in (0, 1))


def walk_leg(key, start, destination, samples):
    result = amap('/v5/direction/walking', key, origin=fmt(start), destination=fmt(destination),
                  show_fields='cost,navi,polyline', isindoor=0)
    paths = result.get('route', {}).get('paths') or []
    for path in paths:
        steps = []
        for step in path.get('steps', []):
            vertices = [original(pair(item), samples) for item in step.get('polyline', '').split(';') if item]
            if len(vertices) < 2:
                continue
            steps.append({'instruction': step.get('instruction') or '沿路线前行',
                          'distance': float(step.get('step_distance') or 0),
                          'points': [{'longitude': x, 'latitude': y} for x, y in vertices]})
        if steps and all(in_campus((p['longitude'], p['latitude'])) for s in steps for p in s['points']):
            cost = path.get('cost') or {}
            return {'distance': float(path['distance']), 'duration': int(cost.get('duration') or 0), 'steps': steps}
    return None


def osm_instruction(step):
    maneuver = step['maneuver']
    kind = maneuver.get('type')
    direction = maneuver.get('modifier', '')
    if kind == 'depart':
        return '沿步行路线出发'
    if kind == 'arrive':
        return '即将到达道路接近点，请按纸图寻找点标'
    if kind in ('roundabout', 'rotary', 'roundabout turn') and maneuver.get('exit'):
        return f"从环岛第 {maneuver['exit']} 个出口离开"
    turn = {'left': '左转', 'sharp left': '急左转', 'slight left': '向左前方',
            'right': '右转', 'sharp right': '急右转', 'slight right': '向右前方',
            'uturn': '掉头'}.get(direction, '继续直行')
    return turn + ('，进入' + step['name'] if step.get('name') else '')


def osm_query(service, points, **parameters):
    global OSM_LAST_REQUEST
    query = urlencode(dict(parameters, steps='true', geometries='geojson', overview='false',
                           radiuses=';'.join(['45'] * len(points))))
    address = f'https://routing.openstreetmap.de/routed-foot/{service}/v1/driving/'
    url = address + ';'.join(map(fmt, points)) + '?' + query
    request = Request(url, headers={'User-Agent': 'ChanganOrienteering/0.2 (kerie353/Orienteering_Partner)'})
    # Personal-use fallback. Respect the public service's global one-request/sec limit.
    with OSM_RATE_LOCK:
        sleep(max(0., 1.1 + OSM_LAST_REQUEST - monotonic()))
        OSM_LAST_REQUEST = monotonic()
    try:
        with urlopen(request, timeout=5) as response:
            return json.load(response)
    except HTTPError as error:
        if error.code == 400:
            return {}
        raise WalkError(502, 'OpenStreetMap 步行服务暂时无法连接。') from None
    except (URLError, OSError, ValueError):
        raise WalkError(502, 'OpenStreetMap 步行服务暂时无法连接。') from None


def osm_steps(legs):
    steps = []
    for leg in legs:
        for step in leg['steps']:
            geometry = step.get('geometry', {}).get('coordinates', [])
            if len(geometry) < 2:
                continue
            if any(not in_campus(point) for point in geometry):
                return []
            steps.append({'instruction': osm_instruction(step), 'distance': float(step['distance']),
                          'points': [{'longitude': x, 'latitude': y} for x, y in geometry]})
    return steps


def osm_leg(origin, destination):
    result = osm_query('route', [origin, destination])
    routes = result.get('routes') or []
    if result.get('code') != 'Ok' or not routes:
        return None
    path = routes[0]
    waypoints = result.get('waypoints') or []
    if len(waypoints) != 2 or any(float(item['distance']) > 45 for item in waypoints):
        return None
    steps = osm_steps(path['legs'])
    return {'distance': float(path['distance']), 'duration': round(float(path['duration'])),
            'steps': steps, 'provider': 'osm', 'roadOffset': round(float(waypoints[-1]['distance']))} if steps else None


def osm_tour(origin, tour):
    coordinates = [origin] + [coordinate(item) for item in tour]
    result = osm_query('trip', coordinates, source='first', destination='last', roundtrip='false')
    waypoints = result.get('waypoints') or []
    trips = result.get('trips') or []
    if len(waypoints) != len(coordinates) or len(trips) != 1:
        return None
    if any(float(item['distance']) > 45 for item in waypoints):
        return None
    indices = sorted(range(len(coordinates)), key=lambda index: waypoints[index]['waypoint_index'])
    if indices[0] != 0 or indices[-1] != len(coordinates) - 1:
        return None
    legs = trips[0]['legs']
    if len(legs) != len(tour):
        return None
    steps = osm_steps(legs[:1])
    whole = osm_steps(legs)
    if steps and whole:
        return {'provider': 'osm', 'target': str(tour[indices[1]-1]['id']), 'steps': steps,
                'distance': float(legs[0]['distance']), 'duration': round(float(legs[0]['duration'])),
                'roadOffset': round(float(waypoints[indices[1]]['distance'])),
                'order': [str(tour[index-1]['id']) for index in indices[1:]],
                'overview': [point for step in whole for point in step['points']],
                'totalDistance': float(trips[0]['distance'])}


def plan_walk(data):
    key = os.environ.get('AMAP_WEB_KEY', '').strip()
    origin = coordinate(data['origin'])
    destinations = data['destinations']
    if not isinstance(destinations, list) or not 1 <= len(destinations) <= 3:
        raise WalkError(400, '每次可比较 1 至 3 个下一站。')
    points = [origin] + [coordinate(item) for item in destinations]
    if not key:
        if os.environ.get('NPU_OSM_WALKING') != '1':
            raise WalkError(503, '请在导航服务设置高德 Key，或开启 OpenStreetMap 步行备选。')
        tour = data.get('tour')
        if isinstance(tour, list) and 2 <= len(tour) <= 16:
            try:
                planned = osm_tour(origin, tour)
            except WalkError as error:
                if error.status != 502:
                    raise
                planned = None
            if planned:
                return planned
        choices = []
        failures = []
        for item, destination in zip(destinations, points[1:]):
            try:
                route = osm_leg(origin, destination)
            except WalkError as error:
                failures.append(error)
                continue
            if route:
                choices.append({'target': str(item['id']), **route})
        if not choices:
            if failures:
                raise failures[0]
            raise WalkError(404, '这几站附近的步行路网未覆盖，请检查点标的道路接近点。')
        return min(choices, key=lambda route: route['distance'])
    converted = amap('/v3/assistant/coordinate/convert', key,
                     locations='|'.join(map(fmt, points)), coordsys='gps')
    locations = [pair(item) for item in converted.get('locations', '').replace('|', ';').split(';') if item]
    if len(locations) != len(points):
        raise WalkError(502, '高德坐标转换结果不完整。')
    samples = list(zip(points, locations))
    work = [WORKERS.submit(walk_leg, key, locations[0], location, samples) for location in locations[1:]]
    options, failures = [], []
    for item, task in zip(destinations, work):
        try:
            route = task.result()
            if route:
                options.append({'target': str(item['id']), **route})
        except WalkError as error:
            failures.append(error)
    if not options:
        if failures:
            raise failures[0]
        raise WalkError(404, '这几站暂无可用的校区步行路线。')
    preferred = min(options, key=lambda route: route['distance'])
    return {'provider': 'amap', **preferred}
