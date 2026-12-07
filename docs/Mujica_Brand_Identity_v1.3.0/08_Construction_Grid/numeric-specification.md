# Numeric specification / 数値定義

The canonical geometry is `../09_Generator/geometry.json`; all six absolute path strings are reproduced verbatim. / 全6パスの絶対座標が正本。

- Canvas 1024×1024; grid 64.
- Global mapping: X=13.037037037+1.185185185185x; Y=55.703703704+1.185185185185y.
- Earcup: (x−609)²+(y−512)²=149² and =111²; thickness 38.
- Note local mapping: p=(443,370)+1.7 R(12°) q; then global transform. Stem width 9.5, top arc radius 3.5.
- Cubic Bézier: B(t)=(1−t)³P0+3(1−t)²tP1+3(1−t)t²P2+t³P3, t∈[0,1]. Quadratic: (1−t)²P0+2(1−t)tP1+t²P2. SVG A commands encode circular arcs and sweep direction.
- Face and eye, earcup use even-odd fill. All other paths use the SVG default fill rule.
- Pixel alpha bounds 1024: (119,160)–(912,851), exclusive right/bottom.
- Clear space: 64 master units measured from visible bounds. Micro version omits only eighth-note path.
- No claim of golden-ratio construction or exact tangent continuity at every join. Shape freeze takes priority over retrospective ratio changes. / 黄金比を後付けで主張しない。

See construction-grid.svg and eighth-note-detail.svg. Both are generated from actual control points.
