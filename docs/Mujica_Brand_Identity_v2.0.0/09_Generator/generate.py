#!/usr/bin/env python3
"""Rebuild vector and raster brand assets from geometry.json and wordmark.json. No fonts or original SVG needed."""
from pathlib import Path
import json, math, io, html, copy, hashlib, struct
import cairosvg
from PIL import Image
R=Path(__file__).resolve().parents[1]
G=json.loads((R/'09_Generator/geometry.json').read_text()); W=json.loads((R/'09_Generator/wordmark.json').read_text()); C=json.loads((R/'10_Design_Tokens/colors.json').read_text())
DARK=C['dark']; A=C['gold']; I=C['ink']; WHITE=C['white']
# ロゴの色はインク・白・金。人物は白で抜く前提の絵なので、明るい地ではインクの角丸（主アイコン）の上に置く
def put(p,s):
 p=R/p; p.parent.mkdir(parents=True,exist_ok=True); p.write_text(s,encoding='utf-8')
def jput(p,x): put(p,json.dumps(x,ensure_ascii=False,indent=2)+'\n')
def attrs(d): return ' '.join(f'{k}="{html.escape(str(v),quote=True)}"' for k,v in d.items())
def path(p): return '<path '+attrs(p)+'/>'
def symbol(fg=I,note=None,small=False):
 parts=''.join(path(p) for p in G['parts']); np=copy.copy(G['note']); np['fill']=note or fg
 if not small: parts+=f'<g id="hair-accessory" transform="{G["note_transform"]}">'+path(np)+'</g>'
 return f'<g id="symbol" fill="{fg}" transform="{G["symbol_transform"]}">{parts}</g>'
def svg(body,w=1024,h=1024,view=None,title='Muj¡c@ — HachiyumoLab'):
 return f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="{view or f"0 0 {w} {h}"}" role="img"><title>{title}</title>{body}</svg>'
def rect(bg,rx=0): return f'<rect width="1024" height="1024" rx="{rx}" fill="{bg}"/>'
def scaled(body,s): return f'<g transform="translate({512*(1-s):.8f} {512*(1-s):.8f}) scale({s})">{body}</g>'
def icon(bg=I,fg=WHITE,note=A,rx=224,small=False,s=1): return svg(rect(bg,rx)+scaled(symbol(fg,note,small),s))
def raster(s,size): return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=s.encode(),output_width=size,output_height=size))).convert('RGBA')
def savepng(p,s,size,opaque=False):
 p=R/p; p.parent.mkdir(parents=True,exist_ok=True); im=raster(s,size); (im.convert('RGB') if opaque else im).save(p)
def saveimage(p,im): p=R/p; p.parent.mkdir(parents=True,exist_ok=True); im.save(p)
def export(p,s,preview=1024):
 put(p+'.svg',s); path=R/(p+'.png'); cairosvg.svg2png(bytestring=s.encode(),write_to=str(path)); cairosvg.svg2pdf(bytestring=s.encode(),write_to=str(R/(p+'.pdf')))
def word(fg=I,height=200,x=0,y=0):
 a,b,c,d=W['bounds']; s=height/(d-b)
 paths=''.join(f'<path transform="translate({it["x"]} 0)" d="{it["path"]}"/>' for it in W['glyphs'])
 return f'<g fill="{fg}" transform="translate({x-a*s:.8f} {y+d*s:.8f}) scale({s:.10f} {-s:.10f})">{paths}</g>',(c-a)*s
# Master & variants
export('03_Master_Assets/mujica-symbol-master',svg(symbol()))
export('04_Symbol/symbol-mono-white',svg(symbol(WHITE)))
export('04_Symbol/symbol-on-dark',svg(symbol(WHITE,A)))
export('04_Symbol/symbol-small-mono',svg(symbol(I,small=True)))
variants={'primary':(I,WHITE,A),'mono-dark':(I,WHITE,WHITE),'mono-light':(WHITE,I,I)}
for key,(bg,fg,n) in variants.items(): export('04_Symbol/icon-'+key,icon(bg,fg,n))
# Wordmark and lockups. Logo proportions use tight symbol viewBox (visual bounds from verified render).
# Geometry bounds taken from approved raster alpha; 64px minimum clear-space (source units).
alpha=raster(svg(symbol()),1024).getchannel('A'); box=alpha.getbbox(); x0,y0,x1,y1=box; sw=x1-x0; sh=y1-y0
jput('12_Quality_Assurance/symbol-bounds.json',{'raster_alpha_bounds_1024':box,'clear_space_master':G['clear_space_px']})
def sym_at(fg,note,x,y,h):
 s=h/sh; return f'<g transform="translate({x-x0*s:.8f} {y-y0*s:.8f}) scale({s:.10f})">{symbol(fg,note)}</g>',sw*s
# 明るい地の組み合わせは主アイコン（インクの角丸）、暗い地は形だけ、1 色は黒一色の印刷用
def mark_at(label,x,y,h):
 if label=='light':
  s=h/1024; return f'<g transform="translate({x:.8f} {y:.8f}) scale({s:.10f})">{rect(I,224)}{symbol(WHITE,A)}</g>',h
 fg,note=(WHITE,A) if label=='dark' else (I,I)
 return sym_at(fg,note,x,y,h)
for label,fg in [('light',I),('dark',WHITE),('mono',I)]:
 w,ww=word(fg,180,40,40); export('05_Wordmark/wordmark-'+label,svg(w,math.ceil(ww+80),260))
 s,swidth=mark_at(label,32,32,224); w,ww=word(fg,135,32+swidth+48,32+(224-135)/2)
 export('06_Combination_Logos/horizontal-'+label,svg(s+w,math.ceil(32+swidth+48+ww+32),288))
 w,ww=word(fg,110,0,0); mw=mark_at(label,0,0,260)[1]; width=max(ww,mw)+64
 s,swidth=mark_at(label,(width-mw)/2,32,260); w,ww=word(fg,110,(width-ww)/2,328); export('06_Combination_Logos/vertical-'+label,svg(s+w,math.ceil(width),470))
# Developer attribution (actual text converted? editable text separately, system font dependency intentionally noted). Use separate plain text in documentation, no attribution variant requiring font.
# Standard raster assets with responsive micro icon for <=24px; geometry retained except optional note removal.
sizes=[16,20,24,32,40,48,64,96,128,192,256,512,1024]
for n in sizes: savepng(f'07_Platform_Icons/png/icon-{n}.png',icon(small=n<=24),n)
# Build ICO using individually rendered sizes, preserving micro variant.
def ico(p,sizes):
 blobs=[]
 for n in sizes:
  f=io.BytesIO(); raster(icon(small=n<=24),n).save(f,format='PNG'); blobs.append(f.getvalue())
 offset=6+16*len(blobs); out=bytearray(struct.pack('<HHH',0,1,len(blobs)))
 for n,b in zip(sizes,blobs): out+=struct.pack('<BBBBHHII',n%256,n%256,0,0,1,32,len(b),offset); offset+=len(b)
 for b in blobs: out+=b
 p=R/p;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(out)
ico('07_Platform_Icons/windows/mujica.ico',[16,20,24,32,40,48,64,96,128,256]); ico('07_Platform_Icons/web/favicon.ico',[16,32,48])
# macOS ICNS via Pillow; iconset includes standard @2x sources
mac=R/'07_Platform_Icons/macos'; mac.mkdir(parents=True,exist_ok=True)
raster(icon(),1024).save(mac/'mujica.icns',format='ICNS')
for n in [16,32,128,256,512]:
 for scale in [1,2]: savepng(f'07_Platform_Icons/macos/mujica.iconset/icon_{n}x{n}'+('@2x' if scale==2 else '')+'.png',icon(small=n*scale<=24),n*scale)
# Linux hicolor resources
for n in [16,24,32,48,64,128,256,512]: savepng(f'07_Platform_Icons/linux/hicolor/{n}x{n}/apps/mujica.png',icon(small=n<=24),n)
put('07_Platform_Icons/linux/hicolor/scalable/apps/mujica.svg',icon())
# Apple no pre-rounded corners; asset catalog plus import-ready layers.
for name,bg,fg,nt in [('default',I,WHITE,A),('dark',DARK,WHITE,A),('tinted','#101010',WHITE,WHITE)]: savepng(f'07_Platform_Icons/ios/AppIcon.appiconset/{name}.png',icon(bg,fg,nt,rx=0),1024,True)
jput('07_Platform_Icons/ios/AppIcon.appiconset/Contents.json',{'images':[{'filename':'default.png','idiom':'universal','platform':'ios','size':'1024x1024'},{'filename':'dark.png','idiom':'universal','platform':'ios','size':'1024x1024','appearances':[{'appearance':'luminosity','value':'dark'}]},{'filename':'tinted.png','idiom':'universal','platform':'ios','size':'1024x1024','appearances':[{'appearance':'luminosity','value':'tinted'}]}],'info':{'author':'xcode','version':1}})
for name,bg,fg,nt in [('default',I,WHITE,A),('dark',DARK,WHITE,A)]:
 put(f'07_Platform_Icons/apple-icon-composer/{name}/background.svg',svg(rect(bg)))
 put(f'07_Platform_Icons/apple-icon-composer/{name}/foreground.svg',svg(symbol(fg,nt)))
# Safe zone check based on actual alpha pixels, including all disconnected curves.
import numpy as np
a=np.array(alpha); yy,xx=np.where(a>0); max_radius=float(np.sqrt((xx+.5-512)**2+(yy+.5-512)**2).max()); android_s=min(1,(33/108*1024-2)/max_radius); web_s=min(1,(.4*1024-2)/max_radius)
for name,s in [('android',android_s),('web',web_s)]:
 im=raster(svg(scaled(symbol(WHITE,A),s)),1024); yy,xx=np.where(np.array(im.getchannel('A'))>0); radius=float(np.sqrt((xx+.5-512)**2+(yy+.5-512)**2).max()); jput(f'12_Quality_Assurance/{name}-safe-zone.json',{'scale':s,'max_radius_px':radius,'limit_px':(33/108 if name=='android' else .4)*1024,'pass':radius <= (33/108 if name=='android' else .4)*1024})
# Android: 108dp vector drawable, original local geometry transforms. XML requires fillType evenOdd (API24+).
def android_vector(mono=False):
 def vp(d,fc): return '<path android:pathData="'+d['d']+'" android:fillColor="'+fc+'"'+(' android:fillType="evenOdd"' if d.get('fill-rule')=='evenodd' else '')+'/>'
 ts=G['placement']['scale']; tx,ty=G['placement']['translate']; shift=512*(1-android_s)
 return '<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="1024" android:viewportHeight="1024">'+f'<group android:translateX="{shift}" android:translateY="{shift}" android:scaleX="{android_s}" android:scaleY="{android_s}"><group android:translateX="{tx}" android:translateY="{ty}" android:scaleX="{ts}" android:scaleY="{ts}">'+''.join(vp(p,WHITE) for p in G['parts'])+'<group android:translateX="443" android:translateY="370" android:rotation="12" android:scaleX="1.7" android:scaleY="1.7">'+vp(G['note'],WHITE if mono else A)+'</group></group></group></vector>'
base='07_Platform_Icons/android/res/'
put(base+'drawable/ic_launcher_foreground.xml',android_vector()); put(base+'drawable/ic_launcher_monochrome.xml',android_vector(True)); put(base+'values/mujica_icon_colors.xml',f'<resources><color name="mujica_icon_background">{I}</color></resources>')
for v,mono in [('v26',False),('v33',True)]:
 for name in ['ic_launcher','ic_launcher_round']:
  put(base+f'mipmap-anydpi-{v}/{name}.xml','<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@color/mujica_icon_background"/><foreground android:drawable="@drawable/ic_launcher_foreground"/>'+('<monochrome android:drawable="@drawable/ic_launcher_monochrome"/>' if mono else '')+'</adaptive-icon>')
for density,n in [('mdpi',48),('hdpi',72),('xhdpi',96),('xxhdpi',144),('xxxhdpi',192)]:
 for name in ['ic_launcher','ic_launcher_round']:
  savepng(base+f'mipmap-{density}/{name}.png',icon(rx=512 if name.endswith('round') else 224,s=0.83 if name.endswith('round') else 1),n)
savepng('07_Platform_Icons/android/play-store-512.png',icon(rx=0),512,True)
put('07_Platform_Icons/android/adaptive-foreground.svg',svg(scaled(symbol(WHITE,A),android_s)))
put('07_Platform_Icons/android/adaptive-background.svg',svg(rect(I)))
# PWA, favicon, Apple touch
web='07_Platform_Icons/web/'
for n in [192,512]:
 savepng(web+f'icon-{n}.png',icon(),n); savepng(web+f'icon-maskable-{n}.png',icon(rx=0,s=web_s),n,True)
savepng(web+'apple-touch-icon.png',icon(rx=0),180,True); put(web+'favicon.svg',icon(small=True)); jput(web+'manifest.icons.json',{'icons':[{'src':f'icon-{n}.png','sizes':f'{n}x{n}','type':'image/png','purpose':'any'} for n in [192,512]]+[{'src':f'icon-maskable-{n}.png','sizes':f'{n}x{n}','type':'image/png','purpose':'maskable'} for n in [192,512]]})
# Construction grid (actual control points on every path, including note). Parse absolute SVG commands.
import re
def guides(d):
 tokens=re.findall(r'[A-Za-z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?',d); i=0; cur=None; start=None; out=[]; pts=[]
 while i<len(tokens):
  c=tokens[i]; i+=1; cnt={'M':2,'L':2,'C':6,'Q':4,'A':7,'Z':0}[c]; n=list(map(float,tokens[i:i+cnt])); i+=cnt
  if c=='Z': cur=start;continue
  end=tuple(n[-2:]); pts.append(end)
  if c=='M':start=end
  if c in ['C','Q']:
   controls=[tuple(n[j:j+2]) for j in range(0,len(n)-2,2)]; links=[(cur,controls[0]),(controls[-1],end)]
   for p,q in links: out.append(f'<path d="M{p[0]} {p[1]}L{q[0]} {q[1]}" stroke="#54A1E8" stroke-width="1.1" fill="none"/>')
   for p in controls: out.append(f'<circle cx="{p[0]}" cy="{p[1]}" r="2.5" fill="#54A1E8"/>')
  cur=end
 for p in pts: out.append(f'<circle cx="{p[0]}" cy="{p[1]}" r="3" fill="#FFC24B" stroke="#161E29" stroke-width=".5"/>')
 return ''.join(out)
grid=''.join(f'<path d="M{i} 0V1024 M0 {i}H1024" stroke="#D4DBE4" stroke-width="1"/>' for i in range(0,1025,64)); grid+='<path d="M512 0V1024 M0 512H1024" stroke="#E8549C" stroke-width="2" stroke-dasharray="8 6"/>'
extra=''.join(guides(p['d']) for p in G['parts'])+'<circle cx="609" cy="512" r="149" fill="none" stroke="#54A1E8" stroke-width="1.5"/><circle cx="609" cy="512" r="111" fill="none" stroke="#54A1E8" stroke-width="1.5"/><path d="M435 512H783 M609 330V695" stroke="#54A1E8" stroke-width="1.5" stroke-dasharray="5 4"/>'+f'<g transform="{G["note_transform"]}">{guides(G["note"]["d"])}</g>'
export('08_Construction_Grid/construction-grid',svg(rect(WHITE)+grid+symbol(I,C['gold_text_on_light'])+f'<g transform="{G["symbol_transform"]}">{extra}</g>'))
# Isolated note detail, actual local path and handles. Scale for legibility.
export('08_Construction_Grid/eighth-note-detail',svg('<rect x="-48" y="-52" width="94" height="110" fill="#FFFFFF"/>'+path(dict(G['note'],fill=I))+guides(G['note']['d']),470,550,'-48 -52 94 110'))
# 見本の画像（手引きに載せる）
def sheet(name,w,h,body): export_png='11_Previews/'+name+'.png'; (R/export_png).parent.mkdir(parents=True,exist_ok=True); cairosvg.svg2png(bytestring=svg(body,w,h).encode(),write_to=str(R/export_png))
def tile(x,y,size,body): return f'<g transform="translate({x} {y}) scale({size/1024:.8f})">{body}</g>'
def panel(x,y,w,h,fill): return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="16" fill="{fill}"/>'
sheet('usage',1200,420,panel(0,0,390,420,'#F4F6F9')+tile(75,90,240,rect(I,224)+symbol(WHITE,A))+panel(405,0,390,420,DARK)+tile(465,75,270,symbol(WHITE,A))+panel(810,0,390,420,'#F4F6F9')+tile(870,75,270,symbol(I,I)))
sheet('colors',1200,200,''.join(f'<rect x="{i*202}" y="0" width="190" height="200" rx="16" fill="{c}" stroke="#D4DBE4"/>' for i,c in enumerate([I,WHITE,A,C['light_primary'],C['brand_purple'],C['brand_pink']])))
x=40; body=panel(0,0,1200,300,'#F4F6F9')
for n in [256,128,64,48,32,24,16]:
 body+=tile(x,280-n,n,rect(I,224)+symbol(WHITE,A,small=n<=24)); x+=n+40
sheet('sizes',1200,300,body)
def cross(x): return f'<path d="M{x+40} 310L{x+80} 350M{x+80} 310L{x+40} 350" stroke="#C02B2B" stroke-width="10" stroke-linecap="round" fill="none"/>'
bad=[tile(70,60,220,rect('#FFFFFF',224)+symbol(I,A)),f'<g transform="translate(380 90) scale(0.26 0.15)">{rect(I,224)}{symbol(WHITE,A)}</g>',tile(690,60,220,rect(I,224)+symbol(A,WHITE)),tile(960,60,220,f'<g transform="rotate(24 512 512)">{rect(I,224)}{symbol(WHITE,A)}</g>')]
sheet('misuse',1200,380,panel(0,0,1200,380,'#F4F6F9')+''.join(bad)+''.join(cross(x) for x in [120,453,740,1010]))
# Geometry equality check: original source is not used in generation, but used for validation.
import xml.etree.ElementTree as ET
ns='{http://www.w3.org/2000/svg}'; original=ET.parse(R/'03_Master_Assets/approved-symbol-v1.2.svg').getroot(); rebuilt=ET.fromstring(svg(symbol())); og=original.find(ns+'g'); rg=rebuilt.find(ns+'g'); op=[p.attrib['d'] for p in og.iter(ns+'path')]; rp=[p.attrib['d'] for p in rg.iter(ns+'path')]; assert op==rp and og.attrib['transform']==rg.attrib['transform'] and og.find(ns+'g').attrib['transform']==rg.find(ns+'g').attrib['transform']
assert np.array_equal(np.array(raster(ET.tostring(original,encoding='unicode'),1024).getchannel('A')),np.array(alpha))
jput('12_Quality_Assurance/geometry-validation.json',{'paths_identical':True,'group_transforms_identical':True,'alpha_pixels_identical_1024':True,'path_count':len(op),'no_gradients':True,'original_sha256':hashlib.sha256((R/'03_Master_Assets/approved-symbol-v1.2.svg').read_bytes()).hexdigest(),'micro_exception':'note omitted at <=24 px'})
print('Generated; bounds',box,'safe scales',android_s,web_s)
