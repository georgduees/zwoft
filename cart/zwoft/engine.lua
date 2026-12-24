-- zwoft ride engine (ride and race carts):
-- road, hud, ride log, pause. gets
-- "route,workout,room code,public,crit" via
-- stat(6), hands the result to the summary
-- cart. the cart's mode hooks in through X:
-- X.init(s), X.power(s,tw) -> target watts
-- (nil: the ride is over), X.update(s),
-- X.mode(s) -> trainer mode, X.road(s,d),
-- X.draw(s), X.nm() -> ride title or nil
local slots={{"HR","RPE"},{"AVG","NP"},{"W'BAL","UP"}}
-- jersey colours (setting JERSEY)
local jc={ACC,BLU,RED,GRN,YEL,ONACC,TXT}
-- legs seen from behind, turned by the crank
-- (q 0..1 = one turn, at the real cadence):
-- feet go up and down, knees out when up;
-- dark shorts, bare shins, white shoes
local function legs(x,y,k,q)
 for i=0,1 do
  local f=1.5+1.5*cos(q+i/2)
  local lx,b=x+(4+i*6)*k,y+(14-f)*k
  local o=(i*2-1)*f/3*k
  rectfill(lx+o,y+10*k,lx+o+2*k-1,y+11.5*k,1)
  rectfill(lx,y+11.5*k,lx+2*k-1,b,15)
  rectfill(lx,b,lx+2*k-1,b+k-1,7)
 end
end

-- result string for the summary cart: route,
-- km, seconds, ramp test watts, then the host's
-- race place*256+field (0: no race), then
-- STATS bytes (the charts come from the host)
function fin(s)
 local p=Z.rs..","..s.d..","..s.et..","..(s.rf or 0)..","..(s.pl or 0)
 for v in all(br.st) do p..=","..v end
 br.ride(0,0,0,3)
 ui.load("zwoft-sum.p8",p)
end
-- zwift-style hud (pico_8 hud spec, pzwift):
-- route bar, power / climb / ride tiles on
-- top, rider ticker + data slot at the bottom
function tile(x,y,w,h,c)
 rectfill(x,y,x+w-1,y+h-1,CARD)
 rect(x,y,x+w-1,y+h-1,c or SUB2)
end
local function hud_top(s,gr)
 local r,d,w=s.r,s.d,s.w
 local pr=d/r.k%1
 -- whole course: ridden blue, you orange
 -- (kept at 0x4500 until you are a pixel on)
 if s.cq!=pr*127\1 or not s.hk then
  s.cq=pr*127\1
  rectfill(0,0,127,3,SUB)
  chart(r,0,0,128,4,pr)
  rectfill(pr*127,0,pr*127+1,3,ACC)
  memcpy(0x4500,0x6000,256)
 end
 memcpy(0x6000,0x4500,256)
 -- power: w/kg + cadence, big watts with
 -- zone marker, time in zones + live notch
 tile(0,4,42,22)
 local zn=zr(w/ftp())
 A.text(flr(s.dw/ui.get"kg"*10)/10,2,6,SUB2)
 A.text(flr(s.cad).."RPM",40,6,SUB2,2)
 rectfill(2,12,3,20,zc[zn])
 A.big(s.dw,19,12-(s.zb or 0)\4,TXT)
 A.text("W",33,17,SUB)
 local tot,x=0,2
 for z in all(s.zt) do tot+=z end
 for i=1,6 do
  local zw=s.zt[i]/tot*37
  rectfill(x,23,x+zw,24,zc[i])
  if i==zn then line(x+zw/2,22,x+zw/2,24,TXT) end
  x+=zw
 end
 -- climb: grade, gear (chainring x sprocket
 -- of gear 1-24: 34/34..50/11, flashes on a
 -- shift), the next km coloured by grade
 tile(42,4,44,22)
 A.text((gr>=0 and "+" or "")..flr(gr+.5).."%",44,6,gc(gr))
 local c=s.ge<13 and 34 or 50
 A.text(c.."X"..flr(c/(50/11)^((s.ge-1)/23)+.5),84,6,s.gf>0 and ACC or TXT,2)
 -- the next km: computed once a second
 if s.hq!=s.dq or not s.hk then
  s.hq=s.dq s.hk={} local h,lo,hi={},9,-9
  for i=0,40 do
   local v=prof(r,(d+i*.025)/r.k%1)
   h[i]=v lo=min(lo,v) hi=max(hi,v)
  end
  hi=max(hi-lo,.05)
  for i=0,39 do s.hk[i]={24-(h[i]-lo)/hi*9,gc((h[i+1]-h[i])*120*r.k*r.a)} end
 end
 for i=0,39 do line(44+i,24,44+i,s.hk[i][1],s.hk[i][2]) end
 if t()%1<.7 then line(46,14,46,24,TXT) end
 -- ride: speed, distance, time
 tile(86,4,42,22)
 A.text(s.dv..(ui.get"unit"==1 and "MPH" or "KMH"),88,6,TXT)
 A.text(dd(d),88,13,TXT)
 A.text(tm(s.et),88,20,SUB2)
end
-- t sorted by key k, biggest first
local function srt(t,k)
 for i=1,#t do for j=i+1,#t do
  if t[j][k]>t[i][k] then t[i],t[j]=t[j],t[i] end
 end end
end
-- everybody on the road, by distance: the
-- companions in solo rides, the room in groups
local function board(s)
 local lb={{"YOU",s.d}}
 for o in all(br.riders()) do add(lb,{br.nm[o.id] or "...",s.d+o.r/1000}) end
 srt(lb,2)
 return lb
end
-- rider ticker (ahead, you, behind) and
-- data slot at the bottom
local function hud_bottom(s)
 tile(0,108,82,20)
 local lb,me=s.lb,1
 for k=1,#lb do if lb[k][1]=="YOU" then me=k end end
 for k=-1,1 do
  local e=lb[me+k]
  if e then
   local y=116+k*6
   if k==0 then rectfill(1,y-1,80,y+5,ACC) end
   A.text(e[1],3,y,k==0 and ONACC or TXT)
   if k!=0 then
    local g=flr((e[2]-lb[me][2])*1000)
    A.text((g>0 and "+" or "")..(abs(g)<1000 and g.."M" or flr(g/100)/10 .."KM"),79,y,SUB2,2)
   end
  end
 end
 -- slipstream: blue border + chip
 local dr=br.has(128)
 tile(82,108,46,20,dr and BLU or SUB2)
 if dr then A.chip("DRAFT",103,99,BLU) end
 local sl=slots[s.pg]
 A.text(sl[1].." "..s.da[s.pg],85,111,TXT)
 -- rpe: green to 4, yellow to 7, then red
 A.text(sl[2].." "..s.db[s.pg],85,119,s.pg<2 and split"11,11,11,11,10,10,10,8,8,8"[s.db[1]] or TXT)
 if s.pg==1 then
  -- lub-dub: strong pulse, then a weaker one, at
  -- the real hr (30 redraws a second)
  local p=s.hb
  s.hb=(p+s.hr/1800)%1
  A.icon("heart",115,109,RED,.8+.3*max(p<.14 and 1-p/.14 or 0,p>=.2 and p<.34 and .6*(1-(p-.2)/.14) or 0))
 end
end
-- pseudo-3d road after pZwift (cart/proto/
-- road.p8, MIT): 4 m segments near to far;
-- curves add up, hills are the route's real
-- height, and a segment only draws above the
-- nearer ones (top), so crests hide the road
-- and riders behind them. sg[i]: y, scale (1
-- at your wheel), centre x, half width, clip
local sg={}
-- setting LOOK: REAL draws the road as it
-- is; ARCADE (lk 5) elevation 5x, so climbs
-- and drops read at a glance, and serpen-
-- tines from 2 %. the trainer always gets
-- the real grade (lk: set by the ride's init)
local function el(r,m) return prof(r,m/250/r.k%1)*30*lk*r.a*r.k end
-- bends: long sweeps, and on climbs and
-- descents over 3 % serpentines (tight,
-- left and right in turn)
-- grade in % at road unit m (4 m); group
-- rides loop the route
local function gm(r,m)
 local p=m/250/r.k%1
 return (prof(r,p+.01)-prof(r,p))*300*r.a
end
-- road unit m (whole): {m,height,bend,|grade|}.
-- they never change on a route, so it keeps
-- the last 128 (a frame draws 91)
local function seg(r,m)
 r.g=r.g or {}
 local c=r.g[m%128]
 if not c or c[1]!=m then
  local g,v=abs(gm(r,m)),sin(m/150+r.f)
  c={m,el(r,m),lk>1 and g>2 and sin(m/9+r.f)*.5 or (abs(v)>.4 and v or 0)*.12,g}
  r.g[m%128]=c
 end
 return c
end
-- the road z metres ahead (clips what follows):
-- lerped between segments, no closure per call
function at(d,z)
 local u=mid(0,z/4+sg.f,39.9)
 local a,b,t=sg[u\1],sg[u\1+1],u%1
 clip(0,0,128,b[5])
 return a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t,a[3]+(b[3]-a[3])*t,a[4]+(b[4]-a[4])*t
end
-- light moods (setting LIGHT, AUTO by the
-- clock): the scene rows between the hud
-- tiles get a second screen palette (the
-- dark theme with dark, grass, hill, sub2,
-- blu, onacc recoloured: road, sky, haze,
-- clouds, curbs); text there keeps its own.
-- noon, golden, dusk, cloudy, night
local lm={"129,1,5,3,141,140,6,7,8,137,135,139,12,13,7,15","129,1,5,3,141,140,134,7,8,137,135,139,143,13,15,15","129,1,133,131,130,140,5,7,8,137,135,139,2,13,141,15","129,1,5,3,134,140,6,7,8,137,135,139,6,13,7,15","129,1,133,131,129,140,5,7,8,137,135,139,0,13,1,15"}
-- scanlines with it (bits): rows 26-107
-- (full hud), 26-127 (min), all (clean)
local hm={"0,0,0,252,255,255,255,255,255,255,255,255,255,15,0,0","0,0,0,252,255,255,255,255,255,255,255,255,255,255,255,255","255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255"}
local function mood(s)
 -- auto: night to 6, noon to 17, golden to
 -- 19, dusk to 21
 local m=ui.get"light"
 m=m>0 and m or split"5,5,5,5,5,5,1,1,1,1,1,1,1,1,1,1,1,2,2,3,3,5,5,5"[stat(93)+1]
 s.mo=m
 poke(0x5f5f,16)
 poke(0x5f60,unpack(split(lm[m])))
 poke(0x5f70,unpack(split(hm[s.hud+1])))
end
-- two-colour fills as literals (core.lua
-- roles): 0xec blu/onacc, 0xc4 hill/blu,
-- 0x23 grass/dark
local hz={0x5050,0x5a5a}
-- sky, clouds, hills: redrawn every 3rd frame
-- into 0x8000 (pZwift), copied in between;
-- the hills turn with the road's curves
local function sky(s)
 rectfill(0,-12,127,60,BLU)
 -- haze: sky fades to cream towards the horizon
 for i=0,1 do
  fillp(hz[i+1]+.1)
  rectfill(0,47+i*4,127,50+i*4,0xec)
 end
 fillp()
 -- sun by the light (day high, gold low and
 -- big, dusk red at the hills), night moon;
 -- none when overcast. far: half the turn
 local m=s.mo
 s.sx,s.sy=(170-s.hd/2)%256-64,split"14,34,44,0,16"[m]
 if m!=4 then
  circfill(s.sx,s.sy,split"5,7,8,0,4"[m],split"10,9,8,0,14"[m])
  -- bright core; the moon a crescent
  circfill(s.sx+m\5*2,s.sy-m\5,3,split"14,10,9,0,12"[m])
 end
 for i=0,4 do
  local x,y=(i*37-s.d*60-s.hd*.3-t()*.5)%170-20,30+i*7%13
  -- puffy outlined cloud (sprite), every
  -- other one mirrored
  sspr(40,50,24,12,x-4,y-6,24,12,i%2>0)
 end
 if not s.r.hh then
  s.r.hh={}
  for x=0,255 do s.r.hh[x]=60-flr(7+4*sin(x/64+s.r.f)+2*sin(x/16)) end
 end
 -- far ridge (half the turn, in the haze),
 -- then the near hills. up high they sink
 -- (you look over them), down low they rise
 local a=mid(-4,(prof(s.r,s.d/s.r.k%1)-.5)*s.r.a*24,8)
 fillp(0x5a5a)
 for x=0,127 do line(x,60,x,s.r.hh[(x*2+s.hd\2+99)%256]-5+a/2,0xc4) end
 fillp()
 -- near hills with a dark rim (cartoon),
 -- the high peaks snow-capped
 for x=0,127 do
  local h=s.r.hh[(x+s.hd\1)%256]+a
  line(x,72,x,h,HILL) line(x,h,x,h+1,h<50 and 7 or DARK)
 end
 -- the route's skyline in front, fastest:
 -- city, peaks, forest or cliffs (sprites)
 local o,y=s.hd*1.3\1%128,48+split"3,1,2,1,3,3,4,1,1,3,3,3,3,2,4,1,3,3,3,2,2"[Z.rs]*16
 sspr(0,y,128,16,-o,45) sspr(0,y,128,16,128-o,45)
end
local function road(s)
 local d,r=s.d,s.r
 local u=d*250
 local b,f=u\1,u%1
 sg.f=f
 local dx=seg(r,b)[3]
 s.hd+=dx*(u-s.lu)*20 s.lu=u
 s.bf+=1
 -- the horizon tilts with the grade: uphill
 -- it sinks (you look up the road), downhill
 -- it rises. the sky is drawn 12 rows down
 -- into its buffer, so it can slide +-10
 local g=gm(r,u)
 s.ho+=(mid(-10,g*2.5,10)-s.ho)*.1
 if s.bf%3==1 then poke(0x5f55,0x80) camera(0,-12) sky(s) camera() poke(0x5f55,0x60) end
 -- heat haze (f-zero) on climbs over 5%
 -- (look arcade): the rows above the
 -- horizon wobble 2 px
 g=lk>1 and g>5
 local o=0x8300-s.ho\1*64
 memcpy(0x6000,o,0xf40)
 if g then for y=0x8c0,0xf00,64 do memcpy(0x6000+y,o+y+sin(t()+y/448)\1,64) end end
 rectfill(0,61,127,127,GRASS)
 local x,top,cam=0,128,el(r,u)+6.5
 dx*=-f
 for i=0,90 do
  local m=b+i
  local e,p=seg(r,m),8/((i-f)*4+8)
  local y,cx,w=60+(cam-e[2])*8*p,64+x*8*p,56*p
  x+=dx dx+=e[3]
  sg[i]={y,p,cx,w,top}
  -- past 160 m only a ribbon: the road far
  -- ahead, winding up the hills (stunts-like)
  if i>40 then
   if y<top then rectfill(cx-w,y,cx+w,top,SUB2) top=y end
  elseif i>0 and y<top then
   -- curbs by grade (as the hud profile):
   -- red/white flat, yellow, orange, red
   local q,k,n,c1,c2=sg[i-1],e[4],max(y\1,0),ONACC,SUB2
   if m%2<1 then c1,c2=k<3 and RED or gc(k),DARK end
   -- grass bands every 4 m (dithered darker:
   -- fits every light mood)
   if n<=top-1 then
    fillp(m%2<1 and 0 or 0x5a5a)
    rectfill(0,n,127,top-1,0x23)
    fillp()
   end
   for v=n,top-1 do
    local t=mid(0,(v-y)/(q[1]-y),1)
    local c,h=cx+(q[3]-cx)*t,w+(q[4]-w)*t
    -- rectfill beats line for spans; curbs
    -- under the road
    rectfill(c-h,v,c+h,v,c1)
    rectfill(c-h+2,v,c+h-2,v,c2)
   end
   -- climbs: the grade painted on the
   -- asphalt every 100 m (fans' chalk)
   if k>=3 and m%25==0 and i<20 then print(k\1 .."%",cx-4,y,gc(k)) end
   top=y
  end
 end
 -- roadside things every 10 m, far first,
 -- left and right in turn
 for k=12,1,-1 do
  local y,p,cx,w=at(d,k*10-d%.01*1000)
  local i=flr(d*100)+k
  local id=ord(s.r.s,i*3%7+1)-97
  local sm=id>6
  local h=p*(sm and 30 or 36)
  local sw=h*18/(sm and 14 or 18)
  local x=cx+(i%2*2-1)*(w*1.2+sw/2+2)-sw/2
  -- far away a small drawn version (out
  -- run): sharp instead of shrunk to noise
  pal(2,0)
  if h<10 then sspr(64+id%8*8,16+id\8*8,8,8,x,y-h,sw,h,i%2==0)
  else sspr(sm and (id-7)*18 or id*18,sm and 50 or 32,18,sm and 14 or 18,x,y-h,sw,h,i%2==0) end
  pal(2,2)
 end
 -- night: a street lamp every 20 m on the
 -- right, its light dithered on the road
 if s.mo==5 then
  for k=6,1,-1 do
   local y,p,cx,w=at(d,k*20-d%.02*1000)
   local x,h=cx+w+4*p,p*34
   fillp(0x5a5a.8)
   ovalfill(cx-w*.6,y-p*14,cx+w*.6,y+p*4,YEL)
   fillp()
   line(x,y,x,y-h,SUB2)
   circfill(x-2*p,y-h,max(p*2,1),YEL)
  end
 end
 -- the mode's things on the road
 if X.road then X.road(s,d) end
 -- other riders ahead, far ones first
 local l,nl=br.riders(),{}
 srt(l,"r")
 for o in all(l) do
  local r=o.r
  if r>-2 and r<150 then
   local y,p,cx,w=at(d,max(r,.4))
   local z=16*p
   -- on its lane in races, else spread by id
   local x=cx+(o.l>0 and (o.l-2)*.55 or (o.id*3%5-2)*.3)*w
   -- each rider pedals at its own cadence
   -- (turns per second / 30 redraws)
   local q=(s.op[o.id] or 0)+o.c/1800
   s.op[o.id]=q%1
   -- shadow under the wheels
   ovalfill(x-z/3,y-z/16,x+z/3,y+z/16,DARK)
   -- jersey from the rider, helmet by id
   pal(9,jc[o.j%7+1]) pal(7,jc[o.id%7+1])
   sspr(0,16,16,16,x-z/2,y-z,z,z)
   pal(9,9) pal(7,7)
   legs(x-z/2,y-z,z/16,q)
   -- a cup jersey: a badge over the head, the
   -- first held of yellow, green, dots, white
   -- (as in the tour: one worn, own kit kept)
   if o.k>0 then rectfill(x-1,y-z-5,x+1,y-z-3,split"10,11,10,8,10,11,10,7,10,11,10,8,10,11,10"[o.k]) end
   -- names for riders just ahead
   if r>2 and r<15 then add(nl,{br.nm[o.id] or "",x,y-z-10}) end
  end
 end
 -- only the two nearest names, never on top of each other
 local lx,ly=-99,-99
 for i=#nl,max(1,#nl-1),-1 do
  local n,x,y=unpack(nl[i])
  x-=#n*2
  if abs(y-ly)>6 or abs(x-lx)>#n*4 then
   print(n,x+1,y+1,BG) print(n,x,y,TXT)
   lx,ly=x,y
  end
 end
 clip()
 ovalfill(58+s.lx,106,69+s.lx,108,DARK)
 -- out of the saddle: the body rocks
 local y,x=92-(s.w>ftp()*1.2 and s.ph<.5 and 1 or 0),56+s.lx
 -- a white rim around you (all colours to
 -- white, drawn 1 px off each way): you
 -- stand out from the dark road
 pal(split"7,7,7,7,7,7,7,7,7,7,7,7,7,7,7")
 for i=-1,1,2 do
  spr(32,x+i,y,2,2) spr(32,x,y+i,2,2)
  legs(x+i,y,1,s.ph) legs(x,y+i,1,s.ph)
 end
 pal(split"1,2,3,4,5,6,7,8,9,10,11,12,13,14,15")
 pal(9,jc[ui.get"jer"+1])
 spr(32,x,y,2,2)
 legs(x,y,1,s.ph)
 pal(9,9)
end

ui.use{p={
 ride={
  dark=true,raw=true,
  -- 60hz: input+sim, 30hz: scene redraw, 1hz: readouts+board
  fps=30,
  init=function(s)
   -- route,workout,room code,public,crit
   local p=split(stat(6),",",false)
   s.ar=p
   Z.rs=tonum(p[1]) or 1 Z.wk=tonum(p[2]) or 0
   s.gc=p[3]!="" and p[3] or nil
   if s.gc then
    -- flags: public, fairness REAL (crit)
    local m={1,Z.rs,(tonum(p[4]) or 0)+ui.get"fair"*2,ui.get"jer"}
    for i=1,#s.gc do add(m,ord(s.gc,i)) end
    br.send(7,m)
   end
   s.r=routes[Z.rs] s.d=0 s.et=0
   s.hud=ui.get"hud" s.pg=1 lk=ui.get"look"*4+1
   -- virtual gear 1-24, 12 = real grade on a
   -- trainer; demo starts in a flat-road gear
   s.ge=br.real() and 12 or 17 s.gf=0 s.ph=0 s.op={}
   -- rider profile for the host physics
   -- + ride title (workout or route name)
   local pf={ui.get"kg",ui.get"cm"-100,ui.get"bike",ui.get"diff",ui.get"ftp"\5,ui.get"snap",ui.get"bots",Z.rs}
   local nm=X.nm and X.nm() or s.r.n
   for i=1,min(#nm,21) do add(pf,ord(nm,i)) end
   br.send(5,pf)
   s.w=0 s.v=0 s.hr=100 s.cad=85 s.zt={1,1,1,1,1,1} s.np=0
   s.dw=0 s.dv=0 s.da={0,0,0} s.db={0,0,0} s.lb=board(s)
   s.lx=0 s.hd=0 s.lu=0 s.bf=0 s.pt={} s.sk=0 s.hs=0 s.ho=0 s.c=0 s.hb=0
   -- no lane unless the race cart sets one
   poke(0x5f97,0)
   s.bl=100 s.av=0 s.el=0 br.st=nil
   X.init(s) mood(s)
  end,
  update=function(s)
   -- rides: o hud size, left/right the data
   -- slot pages (races: o drink, x action,
   -- left/right lanes)
   if not X.ln then
    if btnp(4) then s.hud=(s.hud+1)%3 mood(s) end
    s.pg=(s.pg+(btnp(1) and 0 or btnp(0) and -2 or -1))%3+1
   end
   -- shift: up/down or click +/-
   local sh=(br.key(1) or btnp(2)) and 1 or (br.key(2) or btnp(3)) and -1 or 0
   if sh!=0 then
    local n=mid(1,s.ge+sh,24)
    if n!=s.ge then
     s.ge=n s.gf=20
     if ui.get"music"==1 then sfx(0) end
    end
   end
   s.gf=max(s.gf-1,0)
   -- enter/p (ui.update keeps pico-8's own
   -- menu shut) or click y: pause; held o/x
   -- don't fire on resume (hold counters
   -- past a tap); no s.dq: the light and the
   -- readouts are back with the first frame
   if btnp(6) or br.key(5) then s[4],s[5],s.dq=99,99 ui.open("pause",s) return end
   if X.update(s) then return end
   poke4(0x5f8c,s.d)
   s.et+=1/60
   -- workout target (0: ride freely); power,
   -- cadence and hr from the host: sensors, or
   -- its demo rider for what none delivers
   local tw=X.power(s,0)
   if not tw then fin(s) return end
   s.w=br.pw() s.hr=br.hr() s.cad=br.cad()
   -- smoothed watts for the readout
   s.sw=s.sw or s.w s.sw+=(s.w-s.sw)*.1
   -- readouts refresh once per second
   if flr(s.et)!=s.dq then
    s.dq=flr(s.et) mood(s)
    -- the ride's numbers from the host (H2C.STATS):
    -- avg, (max), np, (kj), climb, w'bal, best minute
    -- (u16 le), zone shares, rpe (1-10)
    local b=br.st
    if b then
     local function u(i) return b[i]+b[i+1]*256 end
     s.av,s.np,s.el,s.bl,s.bm,s.zt,s.rp=u(1),u(5),u(9),b[11],u(12),{unpack(b,14,19)},b[20]
    end
    s.wt=flr(s.sw) s.dv=flr(dk(s.v))
    s.lb=board(s)
    s.da={flr(s.hr),flr(s.av),flr(s.bl)}
    s.db={s.rp or 1,flr(s.np),flr(s.el).."M"}
   end
   -- watts run to the new value (odometer)
   local dw=(s.wt or 0)-s.dw
   s.dw+=sgn(dw)*min(abs(dw),ceil(abs(dw)/6))
   -- crank angle, one turn = 4 frames
   s.ph=(s.ph+s.cad/3600)%1
   local gr=gm(s.r,s.d*250)
   br.ride(gr,X.mode(s),tw,1,s.ge,max(s.w))
   -- speed: host physics, else a rough stand-in
   local v=br.on() and br.spd() or max(8,20+s.w/ftp()*15-gr*1.5)
   s.v=v
   -- a frame is only some 9 of the smallest
   -- steps of a number: s.c carries what the
   -- division drops (else 25 km/h rides 23)
   s.c+=v/3600
   local q=s.c/60
   s.d+=q s.c-=q*60
   if X.hold and X.hold(s) then s.d=0 end
   local z=zr(s.w/ftp())
   -- zone change: bounce the power number
   if s.zl and z!=s.zl then s.zb=8 end
   s.zl=z s.zb=max((s.zb or 0)-1,0)
   if X.done and X.done(s) then fin(s) end
  end,
  draw=function(s)
   -- hitstop (street fighter): a hit holds
   -- the last frame a moment
   if s.hs>0 then s.hs-=1 return end
   cls(BG)
   -- shake: the road jolts, the hud stays
   local k=s.sk s.sk=max(k-1,0)
   camera(rnd(k)-k/2,rnd(k)-k/2)
   road(s)
   camera()
   if X.post then X.post(s) end
   -- lens flare (out run): the road runs
   -- into a day or golden sun
   local fx=64-s.sx
   if s.mo<3 and abs(fx)<40 then
    for i=.6,1.8,.6 do circ(64+fx*i,s.sy+(64-s.sy)*i,5-i*2,YEL) end
   end
   -- particles (mario kart): dust off your
   -- wheels when flying, sparks in the draft
   if s.v>45 or s.w>ftp()*1.2 then add(s.pt,{60+s.lx+rnd(8),107,rnd(2)-1,-rnd(1.5),9,SUB2}) end
   if br.has(128) and rnd()<.4 then add(s.pt,{40+rnd(48),70+rnd(30),0,2+rnd(2),6,YEL}) end
   for p in all(s.pt) do
    p[1]+=p[3] p[2]+=p[4] p[4]+=.1 p[5]-=1
    pset(p[1],p[2],p[6])
    if p[5]<0 then del(s.pt,p) end
   end
   if s.hud<2 then hud_top(s,gm(s.r,s.d*250)) end
   -- group: room code, riders, slipstream
   if s.gc then
    local n=br.net or {1}
    tile(101,27,27,16)
    A.text(s.gc,103,29,SUB)
    A.text(n[1]==2 and 1+peek(0x5f9b).." IN" or n[1]==3 and "ERROR" or "...",103,36,n[1]==2 and TXT or RED)
   end
   if s.hud==0 then
    if X.hud then X.hud(s) end
    hud_bottom(s)
   end
   X.draw(s)
   -- a lost sensor or room stays on screen
   -- until it is back (the host reconnects)
   local w
   for i=1,4 do if (br.dev[i] or {})[1]==1 then w=split"TRAINER,POWER,CADENCE,HR"[i] end end
   if s.gc and (br.net or {})[1]==1 then w="ROOM" end
   if w and t()%1<.7 then
    w..=": CONNECTING..."
    local x=63-#w*2
    rectfill(x-2,51,x+#w*4,58,RED) print(w,x,53,TXT)
   end
  end},
 pause={
  modal=true,dark=true,
  init=function(s,a)
   -- the race cart has no settings page
   s.l=split(ui.p.settings and "RESUME,SETTINGS,FINISH,DISCARD" or "RESUME,FINISH,DISCARD")
   s.m=ui.menu(#s.l) s.ride=a poke(0x5f5f,0)
  end,
  update=function(s)
   ui.nav(s.m)
   br.ride(0,1,0,2)
   local c=btnp(5) and s.l[s.m.s]
   if btnp(4) or btnp(6) or c=="RESUME" then ui.back()
   elseif c=="SETTINGS" then ui.open"settings"
   elseif c=="FINISH" then fin(s.ride)
   elseif c then ui.load"zwoft.p8" end
  end,
  draw=function(s)
   T.dialog(14,8,100,112,"PAUSED")
   O.buttons(s.l,s.m,28,22,72,12,3)
   -- the keys (the ride cart has the settings)
   print(ui.p.settings and "UP/DN GEAR\nLT/RT DATA\nZ     HUD SIZE\nENTER PAUSE" or "UP/DN GEAR\nLT/RT LANE\nX     ACTION, HOLD PUSH\nZ     DRINK\nENTER PAUSE",20,86,SUB)
  end}}}
