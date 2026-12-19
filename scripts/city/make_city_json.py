"""Turn build_parcels.py's all.json into the compact site/data/city.json the citywide page loads.

Usage: python make_city_json.py all.json ../../site/data/city.json
Fills the 37 parcels with no zip polygon from the nearest parcel that has one.
"""
import json, sys

OVS = ['Central Square', 'Harvard Square', 'Basement Housing', 'Prospect Street', 'Eastern Cambridge Housing Overlay (ECHO)',
       'East Cambridge Community Enhancement (ECCE)', 'Mixed Use Residential', 'Parkway', 'Concord Avenue Parkway Subdistrict',
       'Memorial Drive', 'Mass and Main Residential Mixed Income Subdistrict', 'Lesley Porter', 'Grand Junction Pathway', 'Pathway',
       'Kirkland Place Transition', 'Hammond and Gorham Streets Transition', 'AOD-5', 'AOD-6', 'AOD-Q',
       'Harvard, Radcliffe, Lesley', 'Massachusetts Institute of Technology', 'Episcopal Divinity School', 'Matignon School',
       'Cambridge Street Health Center', 'Shady Hill School and BB&N School', 'Observatory Hill', 'Mount Auburn Hospital']

def main(src, dst):
    a = json.load(open(src))
    pts = [(o['lat'], o['lon'], o['zip']) for o in a if o['zip']]
    for o in a:
        if not o['zip']:
            o['zip'] = min(pts, key=lambda t: (t[0] - o['lat']) ** 2 + (t[1] - o['lon']) ** 2)[2]
    classes = sorted({o['cls'] for o in a}); zones = sorted({o['zone'] for o in a}); puds = sorted({o['pud'] for o in a})
    D = dict(n=len(a), classes=classes, zones=zones, puds=puds, overlays=OVS)
    for k in ['id', 'addr', 'zip', 'area', 'w', 'd', 'rect', 'av', 'units0', 'liv', 'yr', 'lat', 'lon', 'zshare']:
        D[k] = [o[k] for o in a]
    D['cls'] = [classes.index(o['cls']) for o in a]
    D['zone'] = [zones.index(o['zone']) for o in a]
    D['pud'] = [puds.index(o['pud']) for o in a]
    D['ov'] = [[OVS.index(x) for x in o['ov'] if x in OVS] for o in a]
    json.dump(D, open(dst, 'w'), separators=(',', ':'))
    print(len(a), 'parcels ->', dst)

if __name__ == '__main__':
    main(*sys.argv[1:3])
