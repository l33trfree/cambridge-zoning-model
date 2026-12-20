"""Tag every parcel in site/data/city.json with its CDD neighborhood, and add the neighborhood outlines to shapes.json.

Source: cambridgegis/cambridgegis_data, Boundary/CDD_Neighborhoods/BOUNDARY_CDDNeighborhoods.geojson (WGS84).
Usage: python add_neighborhoods.py BOUNDARY_CDDNeighborhoods.geojson ../../site/data/city.json ../../site/data/shapes.json
Writes city.json keys `nhoods` (names) and `nh` (index per parcel, -1 if outside every polygon, then filled from the
nearest tagged parcel). Adds shapes.json key `nhoods`: [{n: name, r: rings}] with coordinates rounded to ~1 m.
"""
import json, sys


def inside(x, y, ring):
    c = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][:2]
        xj, yj = ring[j][:2]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            c = not c
        j = i
    return c


def rings_of(geom):
    polys = [geom['coordinates']] if geom['type'] == 'Polygon' else geom['coordinates']
    return polys


def in_geom(x, y, polys):
    for p in polys:
        if inside(x, y, p[0]) and not any(inside(x, y, h) for h in p[1:]):
            return True
    return False


def simplify(ring, tol=0.00004):
    """Drop points closer than tol (degrees, ~4 m) to the previous kept point."""
    out = [ring[0]]
    for pt in ring[1:]:
        if abs(pt[0] - out[-1][0]) + abs(pt[1] - out[-1][1]) > tol:
            out.append(pt)
    return [[round(a, 5), round(b, 5)] for a, b in (p[:2] for p in out)]


def main(src, city, shapes):
    g = json.load(open(src))
    feats = sorted(g['features'], key=lambda f: int(f['properties']['N_HOOD']))
    names = [f['properties']['NAME'] for f in feats]
    polys = [rings_of(f['geometry']) for f in feats]
    C = json.load(open(city))
    nh = []
    for la, lo in zip(C['lat'], C['lon']):
        k = -1
        if la:
            for j, P in enumerate(polys):
                if in_geom(lo, la, P):
                    k = j
                    break
        nh.append(k)
    tagged = [(C['lat'][i], C['lon'][i], nh[i]) for i in range(C['n']) if nh[i] >= 0]
    miss = 0
    for i in range(C['n']):
        if nh[i] < 0 and C['lat'][i]:
            nh[i] = min(tagged, key=lambda t: (t[0] - C['lat'][i]) ** 2 + (t[1] - C['lon'][i]) ** 2)[2]
            miss += 1
    C['nhoods'] = names
    C['nh'] = nh
    json.dump(C, open(city, 'w'), separators=(',', ':'))
    S = json.load(open(shapes))
    S['nhoods'] = [{'n': names[j], 'r': [simplify(r) for p in P for r in p[:1]]} for j, P in enumerate(polys)]
    json.dump(S, open(shapes, 'w'), separators=(',', ':'))
    print(len(names), 'neighborhoods;', miss, 'parcels filled from nearest')


if __name__ == '__main__':
    main(*sys.argv[1:4])
