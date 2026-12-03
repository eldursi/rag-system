#!/usr/bin/env python3
"""Build components/anim/europe-map.json, the basemap for EuDataMap.vue.

Downloads the Natural Earth 110m countries GeoJSON (public domain), projects it with
Mercator, clips every country to a Europe frame, and writes SVG path data plus the
projected pins of the 6 AWS Region cities. Pure Python: no third-party packages.

Run from presentation/slidev:  python3 scripts/europe-map.py
"""
import json
import math
import os
import urllib.request

SOURCE = ('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/'
          'geojson/ne_110m_admin_0_countries.geojson')
OUT = os.path.join(os.path.dirname(__file__), '..', 'components', 'anim', 'europe-map.json')

# Frame: lon -11..31, lat 35.5..65 (Ireland to Finland's south, Spain to mid-Scandinavia).
LON0, LON1, LAT0, LAT1 = -11.0, 31.0, 35.5, 65.0
HEIGHT = 410.0

# AWS Region cities: (id, name, region, lon, lat).
CITIES = [
    ('dub', 'Dublin', 'eu-west-1', -6.26, 53.35),
    ('par', 'Paris', 'eu-west-3', 2.35, 48.86),
    ('fra', 'Frankfurt', 'eu-central-1', 8.68, 50.11),
    ('sto', 'Stockholm', 'eu-north-1', 18.07, 59.33),
    ('mil', 'Milan', 'eu-south-1', 9.19, 45.46),
    ('ara', 'Aragon', 'eu-south-2', -0.88, 41.65),
]


def merc_y(lat):
    return math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


X0, X1 = math.radians(LON0), math.radians(LON1)
Y0, Y1 = merc_y(LAT0), merc_y(LAT1)
SCALE = HEIGHT / (Y1 - Y0)
WIDTH = (X1 - X0) * SCALE


def project(lon, lat):
    lat = max(-85.0, min(85.0, lat))
    return ((math.radians(lon) - X0) * SCALE, (Y1 - merc_y(lat)) * SCALE)


def clip(ring):
    """Sutherland-Hodgman clip of a projected ring to the frame [0, WIDTH] x [0, HEIGHT]."""
    edges = [
        (lambda p: p[0] >= 0, lambda a, b: _cut_x(a, b, 0)),
        (lambda p: p[0] <= WIDTH, lambda a, b: _cut_x(a, b, WIDTH)),
        (lambda p: p[1] >= 0, lambda a, b: _cut_y(a, b, 0)),
        (lambda p: p[1] <= HEIGHT, lambda a, b: _cut_y(a, b, HEIGHT)),
    ]
    pts = ring
    for inside, cut in edges:
        if not pts:
            break
        out = []
        prev = pts[-1]
        for cur in pts:
            if inside(cur):
                if not inside(prev):
                    out.append(cut(prev, cur))
                out.append(cur)
            elif inside(prev):
                out.append(cut(prev, cur))
            prev = cur
        pts = out
    return pts


def _cut_x(a, b, x):
    t = (x - a[0]) / (b[0] - a[0])
    return (x, a[1] + t * (b[1] - a[1]))


def _cut_y(a, b, y):
    t = (y - a[1]) / (b[1] - a[1])
    return (a[0] + t * (b[0] - a[0]), y)


def ring_path(ring):
    pts = clip([project(lon, lat) for lon, lat in ring])
    if len(pts) < 3:
        return ''
    out, last = [], None
    for x, y in pts:
        p = (round(x, 1), round(y, 1))
        if p != last:
            out.append(p)
            last = p
    if len(out) < 3:
        return ''
    return 'M' + 'L'.join(f'{x:g},{y:g}' for x, y in out) + 'Z'


def main():
    with urllib.request.urlopen(SOURCE, timeout=60) as resp:
        geo = json.load(resp)
    countries = []
    for feat in geo['features']:
        props, geom = feat['properties'], feat['geometry']
        polys = geom['coordinates'] if geom['type'] == 'MultiPolygon' else [geom['coordinates']]
        d = ''.join(ring_path(ring) for poly in polys for ring in poly)
        if d:
            # ADM0_A3, not ISO_A3: Natural Earth sets ISO_A3 to -99 for France and Norway.
            countries.append({'iso': props['ADM0_A3'], 'name': props['NAME'], 'd': d})
    countries.sort(key=lambda c: c['iso'])
    cities = []
    for cid, name, region, lon, lat in CITIES:
        x, y = project(lon, lat)
        cities.append({'id': cid, 'name': name, 'region': region, 'x': round(x, 1), 'y': round(y, 1)})
    data = {
        'source': SOURCE,
        'licence': 'Natural Earth, public domain (https://www.naturalearthdata.com/about/terms-of-use/)',
        'projection': f'Mercator, lon {LON0}..{LON1}, lat {LAT0}..{LAT1}',
        'width': round(WIDTH, 1),
        'height': HEIGHT,
        'countries': countries,
        'cities': cities,
    }
    with open(OUT, 'w') as f:
        json.dump(data, f, separators=(',', ':'))
        f.write('\n')
    print(f'{len(countries)} countries, {len(cities)} cities, {WIDTH:.0f} x {HEIGHT:.0f} -> {OUT}')


if __name__ == '__main__':
    main()
