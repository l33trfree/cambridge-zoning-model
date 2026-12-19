"""Build the citywide parcel table (all.json) and map shapes (shapes.json) from a clone of
cambridgegis/cambridgegis_data. Run from an empty work folder:
  GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1 https://github.com/cambridgegis/cambridgegis_data /home/user/cambridgegis/cambridgegis_data
  pip install shapely pyproj && python build_parcels.py
Then: python make_city_json.py all.json ../../site/data/city.json and copy shapes.json to ../../site/data/.
Lot width/depth follow the C-1 model: a rectangle with the parcel area and its minimum bounding rectangle ratio."""
import math
import json,csv,collections,sys
from shapely.geometry import shape, Point
from shapely.ops import transform
from shapely import STRtree
import pyproj
G='/home/user/cambridgegis/cambridgegis_data/'
tr=pyproj.Transformer.from_crs(4326,2249,always_xy=True).transform  # MA mainland, US ft
rows=list(csv.DictReader(open(G+'Assessing/FY2027/FY2027_Parcels/ASSESSING_PropertyDatabase_FY2027.csv',encoding='utf-8-sig')))
by=collections.defaultdict(list)
for x in rows: by[x['GISID']].append(x)
par=json.load(open(G+'Assessing/FY2027/FY2027_Parcels/ASSESSING_ParcelsFY2027.geojson'))['features']
zon=json.load(open(G+'CDD/Zoning_Districts/CDD_ZoningDistricts.geojson'))['features']
ovl=json.load(open(G+'CDD/Zoning_Overlay_Districts/CDD_ZoningOverlayDistricts.geojson'))['features']
zipf=json.load(open(G+'Boundary/Zip_Codes/BOUNDARY_Zipcodes.geojson'))['features'] if False else None
import glob
zp=glob.glob(G+'Boundary/Zip_Codes/*.geojson'); zipf=json.load(open(zp[0]))['features']
zg=[shape(f['geometry']).buffer(0) for f in zon]; zt=STRtree(zg)
og=[shape(f['geometry']).buffer(0) for f in ovl]; ot=STRtree(og)
zpg=[shape(f['geometry']).buffer(0) for f in zipf]; zpt=STRtree(zpg)
zipkey=[k for k in zipf[0]['properties'] if 'ZIP' in k.upper()][0]
def hit(tree,geoms,pt):
  return [i for i in tree.query(pt) if geoms[i].contains(pt)]
def num(s):
  try: return float(s)
  except: return 0.0
out=[]
for f in par:
  p=f['properties']; ml=p['ML']
  if p.get('POLY_TYPE') in ('PRIV_ROW','RAIL_ROW','WATER') or not ml or ml.startswith('-'): continue
  g=shape(f['geometry']).buffer(0)
  if g.is_empty: continue
  gp=transform(tr,g)
  mrr=gp.minimum_rotated_rectangle
  xs=list(mrr.exterior.coords)
  import math
  e1=math.dist(xs[0],xs[1]); e2=math.dist(xs[1],xs[2])
  w,d=min(e1,e2),max(e1,e2)
  rect=gp.area/mrr.area if mrr.area>0 else 0
  pt=g.representative_point()
  zi=hit(zt,zg,pt)
  # area-weighted zone if point fails
  if not zi:
    best=max(zt.query(g),key=lambda i:zg[i].intersection(g).area,default=None); zi=[best] if best is not None else []
  # largest-overlap zone (split-zoned parcels)
  cand=list(zt.query(g)); share={}
  for i in cand:
    a=zg[i].intersection(g).area
    if a>0: share[i]=a/g.area
  zmain=max(share,key=share.get) if share else (zi[0] if zi else None)
  zp_=zon[zmain]['properties'] if zmain is not None else {}
  ov=sorted(set(ovl[i]['properties']['Name'] for i in ot.query(g) if og[i].intersection(g).area/g.area>0.5))
  zz=hit(zpt,zpg,pt)
  R=by.get(ml,[])
  cls=None
  classes=[x['PropertyClass'] for x in R]
  if any(c in('CONDOMINIUM','CONDO-BLDG','CNDO-RES-PKG','CONDO-PKG-SP') for c in classes): cls='CONDO-BLDG'
  elif R: cls=R[0]['PropertyClass']
  else: cls='(no assessor record)'
  av=sum(num(x['AssessedValue']) for x in R)
  liv=sum(num(x['Interior_LivingArea']) for x in R)
  un=sum(num(x['Interior_NumUnits']) for x in R) if len(R)==1 else len(R)
  yr=int(num(R[0]['Condition_YearBuilt'])) if R else 0
  addr=R[0]['Address'] if R else ''
  la=num(R[0]['LandArea']) if R else 0
  c=transform(lambda x,y:(x,y),g.centroid)
  lat=num(R[0]['Latitude']) if R and R[0]['Latitude'] else round(pt.y,6)
  lon=num(R[0]['Longitude']) if R and R[0]['Longitude'] else round(pt.x,6)
  out.append(dict(id=ml,addr=addr,zip=(zipf[zz[0]]['properties'][zipkey] if zz else ''),cls=cls,
    area=round(la if la>0 else gp.area),garea=round(gp.area),ratio=d/w if w>0 else 1,rect=round(rect,2),av=round(av),units0=int(un),liv=round(liv),yr=yr,
    lat=round(lat,6),lon=round(lon,6),zone=zp_.get('ZONE_TYPE',''),zshare=round(share.get(zmain,0),2),
    pud=zp_.get('PUD_TYPE_NEW') or zp_.get('PUD_TYPE') or '',ov=ov,nrec=len(R)))
for o in out:
  A=o['area'];r=o.pop('ratio');ww=math.sqrt(A/r) if r>0 else 0;o['w']=round(ww,1);o['d']=round(A/ww,1) if ww else 0
json.dump(out,open('all.json','w'))
# simplified zoning polygons for the map
zs=[]
for f,g in zip(zon,zg):
  sg=g.simplify(0.00003)
  polys=[sg] if sg.geom_type=='Polygon' else list(sg.geoms)
  zs.append({'z':f['properties']['ZONE_TYPE'],'pud':f['properties'].get('PUD_TYPE_NEW') or f['properties'].get('PUD_TYPE') or '','r':[[[round(x,5),round(y,5)] for x,y in p.exterior.coords] for p in polys]})
os_=[]
for f,g in zip(ovl,og):
  sg=g.simplify(0.00003)
  polys=[sg] if sg.geom_type=='Polygon' else list(sg.geoms)
  os_.append({'n':f['properties']['Name'],'r':[[[round(x,5),round(y,5)] for x,y in p.exterior.coords] for p in polys]})
json.dump({'zones':zs,'overlays':os_},open('shapes.json','w'),separators=(',',':'))
print(len(out))
print(collections.Counter(o['zone'] for o in out).most_common())
