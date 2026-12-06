import struct,json,sys
d=open(sys.argv[1],'rb').read()
l=struct.unpack('<I',d[12:16])[0]
j=json.loads(d[20:20+l])
print('nodes',len(j['nodes']),'meshes',len(j['meshes']),'mats',len(j['materials']),'tex',len(j.get('textures',[])),'imgs',len(j.get('images',[])),'skins',len(j.get('skins',[])),'anims',len(j.get('animations',[])))
tv=0;ti=0
for m in j['meshes']:
    for p in m['primitives']:
        a=j['accessors'][p['attributes']['POSITION']]
        n=j['accessors'][p['indices']]['count'] if 'indices' in p else a['count']
        tv+=a['count'];ti+=n//3
        print(' mesh',m.get('name'),list(p['attributes'].keys()),'verts',a['count'],'tris',n//3,'mat',p.get('material'), 'min',a.get('min'),'max',a.get('max'))
print('total verts',tv,'tris',ti)
for i,m in enumerate(j['materials']): print(i,json.dumps(m)[:500])
for i in j.get('images',[]): print(i.get('name'),i.get('mimeType'), j['bufferViews'][i['bufferView']]['byteLength'] if 'bufferView' in i else i.get('uri'))
def tree(i,dep=0):
    n=j['nodes'][i]
    print('  '*dep+str(i),n.get('name'),'T',n.get('translation'),'R',n.get('rotation'),'S',n.get('scale'),'mesh' if 'mesh' in n else '','skin' if 'skin' in n else '')
    for c in n.get('children',[]): tree(c,dep+1)
for s in j['scenes'][0]['nodes']: tree(s)
for s in j.get('skins',[]): print('skin joints',len(s['joints']),[j['nodes'][x]['name'] for x in s['joints']])
