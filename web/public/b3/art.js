// Original sprite artwork, drawn on a 96 × 94 integer grid.
export function drawPet(canvas, state, t) {
  const g = canvas.getContext('2d')
  canvas.width = 96
  canvas.height = 94
  const ink = '#3c4133', gold = '#f8c74d', sun = '#ffe674', light = '#fff3ab'
  const jade = '#70b7a1', mint = '#a4d9ba', shade = '#529583'
  const box = (x,y,w,h,c) => { g.fillStyle=c; g.fillRect(x,y,w,h) }
  // Scan-convert polygons so every edge lands on the pixel grid.
  function poly(c, ...p) {
    for(let y=Math.min(...p.map(v=>v[1]));y<Math.max(...p.map(v=>v[1]));y++){
      const hits=[]
      p.forEach(([x,a],i)=>{ const [u,b]=p[(i+1)%p.length]
        if((a<=y+.5 && b>y+.5)||(b<=y+.5 && a>y+.5)) hits.push(x+(y+.5-a)*(u-x)/(b-a))
      })
      hits.sort((a,b)=>a-b)
      for(let i=0;i<hits.length;i+=2) box(Math.round(hits[i]),y,Math.round(hits[i+1])-Math.round(hits[i]),1,c)
    }
  }
  const tick = Math.floor(t*3)%2, blink = t%4.8>4.62
  const work = ['type','write','check','read','research'].includes(state)
  const jump = state==='party'?Math.abs(Math.sin(t*5))*5:0
  if(state==='sleep')t*=.5
  box(27,86,43,2,'#88a98a');box(20,85,56,1,'#99b497')
  g.save()
  g.translate(0,Math.round((state==='sleep'?2:Math.sin(t*2)*.7)-jump))
  // Rotate around the slipper soles for a questioning lean and a sleepy nod.
  const lean=state==='confused'?-.09+Math.sin(t*3)*.035:state==='think'?-.045:state==='sleep'?.07:0
  if(lean){g.translate(46,83);g.rotate(lean);g.translate(-46,-83)}
  if(state==='hatch' && t<1.4){
    g.translate(Math.round(Math.sin(t*18)*2),0)
    poly(ink,[28,63],[35,53],[56,50],[65,55],[71,69],[67,81],[59,85],[34,85],[26,78])
    poly(light,[30,64],[36,55],[55,52],[63,57],[68,69],[65,79],[58,82],[35,82],[29,76])
    poly(gold,[30,69],[43,66],[48,72],[56,64],[67,63],[68,70],[65,79],[59,82],[35,82],[29,76])
    box(37,57,4,3,'#fffbe1');g.restore();return
  }
  // Slippers, with separate soles and contrasting cuffs.
  for(const [x,y] of [[27,77],[51,78]]){
    poly(ink,[x+3,y],[x+14,y],[x+16,y+4],[x+19,y+5],[x+19,y+9],[x+1,y+9],[x-1,y+7],[x-1,y+3])
    box(x+1,y+3,14,4,'#e9ba6e'); box(x+3,y+2,8,2,'#ffe4a0');box(x+1,y+7,16,1,'#bd8956')
  }
  // Crescent flesh bends towards a dark-tipped stalk.
  poly(ink,[20,50],[19,40],[21,31],[26,30],[32,35],[40,36],[49,33],[56,27],[61,17],[62,11],[64,8],[63,5],[66,3],[73,5],[74,9],[71,12],[73,20],[74,32],[72,43],[67,54],[58,62],[39,65],[25,59])
  poly(gold,[22,49],[21,40],[23,33],[26,33],[32,38],[41,39],[51,35],[58,28],[63,18],[64,12],[69,11],[71,21],[72,32],[70,42],[65,52],[57,59],[40,62],[26,57])
  poly(sun,[23,43],[24,35],[32,40],[41,40],[52,36],[60,28],[65,17],[68,15],[70,24],[69,36],[64,47],[56,54],[43,58],[30,54])
  poly(light,[39,41],[52,37],[61,29],[65,21],[66,22],[63,30],[55,39],[43,44])
  box(65,6,6,3,'#966940');box(66,9,3,3,'#c39a55')
  // Face with cheeks, and embroidered smiles.
  const shut = blink || state==='sleep' || state==='party'
  for(const x of [47,62]){box(x,shut?45:42,shut?5:3,shut?1:5,ink); if(!shut)box(x,42,1,1,'#fff5bb')}
  box(42,48,5,2,'#f2a179');box(65,47,4,2,'#f2a179')
  if(state==='confused'){box(55,49,4,2,ink);box(61,39,5,1,ink)}
  else {box(54,48,1,2,ink);box(55,50,3,1,ink);box(58,48,1,2,ink)}
  // One-piece striped pajamas; piping, collar, pocket and button placket.
  poly(ink,[22,50],[29,52],[35,56],[46,58],[58,56],[65,52],[68,58],[66,66],[69,74],[65,81],[52,82],[48,77],[45,82],[28,81],[23,76],[24,67],[19,61])
  poly(jade,[23,53],[33,57],[46,60],[57,58],[64,55],[66,58],[63,66],[66,74],[63,78],[53,79],[48,74],[44,79],[29,78],[26,75],[27,65],[22,61])
  for(const [x,y,h] of [[29,60,16],[36,60,18],[43,61,14],[53,61,16],[60,59,18]])box(x,y,3,h,mint)
  poly(shade,[24,52],[36,56],[48,59],[53,58],[47,65],[39,60],[35,63],[29,58])
  poly('#d4ead1',[25,53],[36,57],[45,59],[40,61],[34,58],[34,60])
  box(48,63,1,11,shade);box(49,64,2,2,'#fff0ac');box(49,70,2,2,'#fff0ac')
  box(56,63,7,5,shade);box(56,63,7,1,'#dcf0d2')
  const wave=['hello','party','hatch'].includes(state), hand=wave? -8:work?-2:0
  g.save();g.translate(0,hand+(work?tick:0))
  poly(ink,[22,54],[28,57],[32,62],[29,67],[24,68],[18,63],[17,59])
  poly(jade,[22,56],[27,59],[29,62],[26,65],[23,65],[20,62],[20,59])
  box(20,60,3,3,mint);box(26,64,4,3,gold)
  poly(ink,[63,57],[68,54],[72,55],[74,60],[70,64],[64,64])
  box(65,58,6,4,gold);box(65,57,3,5,mint);g.restore()
  if(state==='type'){box(33,69-tick,5,3,gold);box(60,67+tick,5,3,gold);poly(ink,[37,62],[61,62],[59,72],[62,74],[35,74],[34,72]);poly('#8795ae',[39,64],[59,64],[57,71],[37,71]);box(46,66,4,2,'#d0dfcf');box(36,72,21,1,'#b4c9cb')}
  if(['read','write','check'].includes(state)){poly(ink,[33,61],[43,59],[51,62],[61,59],[65,60],[64,72],[54,74],[50,76],[43,73],[33,74]);poly('#fff1ba',[35,63],[43,61],[50,64],[50,73],[43,71],[35,72]);poly('#eddda5',[52,64],[62,61],[62,70],[52,73]);box(37,65,8,1,'#ad9e7b');box(55,66,5,1,'#ad9e7b')
    if(state==='read' && t%3>2.4)poly('#fff7d9',[51,63],[57,60],[57,69],[51,73])
    if(state==='write')poly('#a6663b',[58+tick,66],[64+tick,54],[67+tick,55],[60+tick,67])
    if(state==='check'){box(55,66,2,3,shade);box(57,67,2,2,shade);box(59,64,2,3,shade)}
  }
  if(state==='research'){g.save();g.translate(tick,-tick);box(69,46,3,11,ink);box(63,37,12,11,ink);box(65,35,8,15,ink);box(65,39,8,7,'#a6d8d3');box(66,38,5,2,'#e4f2e3');g.restore()}
  if(['sleep','think','confused','hello','party','hatch'].includes(state)){
    const mark={sleep:'z',think:'···',confused:'?',hello:'♥',party:'✦',hatch:'✦'}[state]
    g.fillStyle=state==='hello'?'#bd605c':ink;g.font='bold 12px monospace';g.fillText(state==='think'?'.'.repeat(1+Math.floor(t*2)%3):mark,76,30-tick*2)
  }
  if(state==='party')for(let k=0;k<12;k++)box((k*23+9)%92,(k*13+Math.floor(t*15))%58,2,3,['#dfa04a','#a582ae',jade][k%3])
  g.restore()
}
