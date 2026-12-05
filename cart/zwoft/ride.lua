-- zwoft ride cart: road, hud, pause.
-- gets "route,workout" via stat(6) and
-- hands the result to the summary cart
local slots={{"HR","SPD"},{"AVG","NP"},{"W'BAL","KCAL"}}
local rv={{"BOLT",1.12},{"PIXIE",1.05},{"TURBO",.96},{"MOSS",.9},{"COG",.8}}
-- jersey colours (setting JERSEY)
local jc={ACC,BLU,RED,GRN,YEL,ONACC,TXT}
-- pedal stroke: left down, mid, right down, mid
local pf={36,32,38,32}

local function wint(s)
 local a=0
 for i=1,#s.wb,2 do
  if s.et<a+s.wb[i] then return i,a,a+s.wb[i] end
  a+=s.wb[i]
 end
end
-- group rides loop the route
local function grade(s)
 local r=s.r
 local p=s.d/r.k%1
 return (prof(r,p+.01)-prof(r,p))*300*r.a
end
-- 0..1 -> two digits
local function q(v)
 v=flr(mid(v,0,.99)*100)
 return (v<10 and "0" or "")..v
end
-- result string: route,stats,zone secs,
-- then 64 power + 64 hr samples (2 digits each)
local function fin(s)
 local n,w,h=#s.rw,"w","h"
 if n>1 then
  for i=0,63 do
   local k=flr(i/64*n)+1
   w..=q(s.rw[k]/(ftp()*1.5))
   h..=q((s.rh[k]-60)/(ZK.hrm-60))
  end
 end
 local p=Z.rs
 for v in all{s.d,s.et,s.av,s.mx,s.kj,s.el,unpack(s.zt)} do p..=","..v end
 br.ride(0,0,0,3)
 ui.load("zwoft-sum.p8",p..","..w..","..h)
end
-- zwift-style ride hud: top-centre stats
-- + power, minimap top-right
local function hud_top(s,gr)
 local r,d,w=s.r,s.d,s.w
 local pr=d/r.k%1
 -- stats + big power
 A.shade(26,0,74,26)
 -- gear as chainring x sprocket (34/50 and
 -- the ratio of gear 1-24: 34/34..50/11),
 -- position bar, flashes on a shift
 local c=s.ge<13 and 34 or 50
 A.shade(0,0,25,13)
 A.text(c.."X"..flr(c/(50/11)^((s.ge-1)/23)+.5),2,2,s.gf>0 and ACC or TXT)
 A.bar(2,8,21,s.ge/24)
 A.text(s.dv..(ui.get"unit"==1 and "MPH" or "KMH"),29,2,TXT)
 A.text(dd(d),52,2,TXT)
 A.text(tm(s.et),76,2,TXT)
 A.bar(29,8,68,pr)
 local zn=zr(w/ftp())
 local by=11-(s.zb or 0)\4
 -- 2x navy digits, zone-coloured marker to their left
 A.big(s.dw,58,by,TXT)
 rectfill(44,11,45,20,zc[zn])
 A.text("W",71,by+5,SUB2)
 A.text(flr(s.dw/ui.get"kg"*10)/10,29,14,SUB2)
 -- lub-dub: strong pulse, then a weaker one, decaying, at the real HR
 local p=(t()*s.hr/60)%1
 local k=max(p<.14 and 1-p/.14 or 0,p>=.2 and p<.34 and .6*(1-(p-.2)/.14) or 0)
 A.icon("heart",78,13,RED,1+.3*k)
 A.text(s.dh,87,14,s.dh>ZK.hrm*.88 and RED or TXT)
 local tot=0
 for z in all(s.zt) do tot+=z end
 local x=29
 for i=1,6 do
  local zw=s.zt[i]/tot*68
  rectfill(x,21,x+zw,23,zc[i])
  x+=zw
 end
 -- minimap: loop, dot = position
 A.shade(100,0,28,26)
 if not r.mp then
  r.mp={}
  for k=0,47 do
   local a=k/48
   local rr=8+3*sin(a*3+r.f)
   r.mp[k]={114+cos(a)*rr*1.3,13+sin(a)*rr}
  end
 end
 for k=0,47 do
  pset(r.mp[k][1],r.mp[k][2],k/48<pr and ACC or SUB)
 end
 local rr=8+3*sin(pr*3+r.f)
 circfill(114+cos(pr)*rr*1.3,13+sin(pr)*rr,1,TXT)
 A.text(flr(max(gr,0)).."%",126,19,TXT,2)
end
-- solo: rivals at fixed speed factors;
-- group: the riders around you. by distance
local function board(s)
 local lb={{"YOU",s.d+.00001}}
 if s.gc then
  for o in all(br.riders()) do add(lb,{br.nm[o.id] or "...",s.d+o.r/1000}) end
 else
  for r in all(rv) do add(lb,{r[1],s.d*r[2]}) end
 end
 for i=1,#lb do for j=1,#lb-i do
  if lb[j][2]<lb[j+1][2] then lb[j],lb[j+1]=lb[j+1],lb[j] end
 end end
 return lb
end
-- workout panel left, leaderboard right,
-- metrics + elevation profile bottom
local function hud_bottom(s)
 if Z.wk>0 then
  local i,a,b=wint(s)
  A.shade(0,28,27,38)
  if i then
   A.text(flr(ftp()*s.wb[i+1]/100).."W",3,30,ACC)
   A.text(tm((b-s.et)/ZK.wm*60),3,37,SUB)
   for k=0,2 do
    local j=i+k*2
    if s.wb[j] then
     rectfill(3,45+k*7,24,50+k*7,zc[zr(s.wb[j+1]/100)])
     A.text(s.wb[j]/ZK.wm.."M",4,45+k*7,DARK)
    end
   end
  end
 end
 A.shade(99,28,29,47)
 local lb=s.lb
 for k=1,min(#lb,6) do
  local y=29+(k-1)*7
  local me=lb[k][1]=="YOU"
  -- you: orange row, like the big games
  if me then A.box(99,y,29,7,ACC) end
  A.text(lb[k][1],101,y+1,me and ONACC or TXT)
 end
 A.shade(0,112,128,16)
 local sl=slots[s.pg]
 local a,b=s.da[s.pg],s.db[s.pg]
 A.text(sl[1]..":"..a,3,113,TXT)
 A.text(sl[2]..":"..b,44,113,TXT)
 A.text(s.de.."M",100,113,SUB)
 chart(s.r,2,120,124,7)
 local mx=2+s.d/s.r.k%1*123
 line(mx,119,mx,127,TXT)
end
local hz={0x5050,0x5a5a}
local function road(s)
 local d,et=s.d,s.et
 rectfill(0,0,127,60,BLU)
 -- haze: sky fades to cream towards the horizon
 for i=0,1 do
  fillp(hz[i+1]+.1)
  rectfill(0,47+i*4,127,50+i*4,BLU|TXT<<4)
 end
 fillp()
 -- distant hills
 if not s.r.hh then
  s.r.hh={}
  for x=0,127 do s.r.hh[x]=60-flr(7+4*sin(x/45+s.r.f)+2*sin(x/11)) end
 end
 for x=0,127 do line(x,60,x,s.r.hh[x],HILL) end
 rectfill(0,60,127,127,GRASS)
 -- road marks fixed on the ground, 4 m long:
 -- a row shows the road 416/(y-60)-8 m
 -- ahead (same view as the riders), so
 -- they pass by at the real speed
 local m=d%.008*1000
 for y=61,127 do
  local p=(y-60)/67
  local wd=3+p*55
  local cx=64+sin(d*3+(1-p)*.1)*20*(1-p)
  local st=p<.06 and 0 or flr((416/(y-60)-8+m)/4)%2
  line(cx-wd,y,cx+wd,y,st==0 and DARK or SUB2)
  line(cx-wd,y,cx-wd+2,y,TXT)
  line(cx+wd-2,y,cx+wd,y,TXT)
 end
 -- other riders ahead, far ones first:
 -- y and size from 8/(8+metres)
 local l=br.riders()
 for i=1,#l do for j=i+1,#l do
  if l[j].r>l[i].r then l[i],l[j]=l[j],l[i] end
 end end
 for o in all(l) do
  local r=o.r
  if r>.6 and r<150 then
   local k=8/(8+r)
   local y=60+52*k
   local p=(y-60)/67
   local z=16*k
   local x=64+sin(d*3+(1-p)*.1)*20*(1-p)+(o.id*3%5-2)*(3+p*55)*.3
   -- each rider pedals at its own cadence
   local q=(s.op[o.id] or 0)+o.c/1800
   s.op[o.id]=q%1
   pal(9,jc[o.j%7+1])
   sspr(pf[flr(q*4)%4+1]%16*8,16,16,16,x-z/2,y-z,z,z)
   pal(9,9)
   if r<25 then
    local n=br.nm[o.id] or ""
    print(n,x-#n*2,y-z-6,TXT)
   end
  end
 end
 pal(9,jc[ui.get"jer"+1])
 spr(pf[flr(s.ph*4)+1],56,96,2,2)
 pal(9,9)
end

ui.use{p={
 ride={
  dark=true,raw=true,
  -- 60hz: input+sim, 30hz: scene redraw, 1hz: readouts+board
  fps=30,
  init=function(s)
   -- route,workout,room code,public
   local p=split(stat(6),",",false)
   Z.rs=tonum(p[1]) or 1 Z.wk=tonum(p[2]) or 0
   s.gc=p[3]!="" and p[3] or nil
   if s.gc then
    local m={1,Z.rs,tonum(p[4]) or 0,ui.get"jer"}
    for i=1,#s.gc do add(m,ord(s.gc,i)) end
    br.send(7,m)
   end
   s.r=routes[Z.rs] s.d=0 s.et=0
   s.hud=ui.get"hud" s.pg=1
   -- virtual gear 1-24, 12 = real grade on a
   -- trainer; demo starts in a flat-road gear
   s.ge=br.real() and 12 or 17 s.dt=ftp()*.7 s.gf=0 s.ph=0 s.op={}
   -- rider profile for the host physics
   -- + ride title (workout or route name)
   local pf={ui.get"kg",ui.get"cm"-100,ui.get"bike",ui.get"diff",ui.get"ftp"\5,ui.get"snap"}
   local nm=Z.wk>0 and wks[Z.wk][1] or s.r.n
   for i=1,min(#nm,22) do add(pf,ord(nm,i)) end
   br.send(5,pf)
   s.w=0 s.v=0 s.hr=100 s.cad=85 s.zt={1,1,1,1,1,1}
   s.dw=0 s.dv=0 s.dh=0 s.de=0 s.da={0,0,0} s.db={0,0,0} s.lb=board(s)
   s.rw={} s.rh={} s.iv=1 s.nx=0
   s.bl=100 s.av=0 s.wn=0 s.kj=0 s.el=0 s.mx=0
   if Z.wk>0 then
    s.wb=split(wks[Z.wk][2])
    for i=1,#s.wb,2 do s.wb[i]*=ZK.wm end
   end
  end,
  update=function(s)
   if btnp(4) then s.hud=(s.hud+1)%3 end
   if btnp(5) then s.pg=s.pg%3+1 end
   -- shift: click +/- or left/right
   local sh=(br.key(1) or btnp(1)) and 1 or (br.key(2) or btnp(0)) and -1 or 0
   if sh!=0 then
    local n=mid(1,s.ge+sh,24)
    if n!=s.ge then
     s.ge=n s.gf=20
     if ui.get"music"==1 then sfx(0) end
    end
   end
   s.gf=max(s.gf-1,0)
   -- up or click y: pause
   if btnp(2) or br.key(5) then ui.open("pause",s) return end
   -- group: the room's route wins (link joins)
   local n=br.net
   if s.gc and n and n[1]==2 and n[2]>0 and n[2]!=Z.rs and s.d<.05 then Z.rs=n[2] s.r=routes[Z.rs] end
   poke4(0x5f8c,s.d)
   s.et+=1/60
   -- cadence from speed and gear (2.1 m wheel,
   -- 34/34..50/11); the demo rider holds ~88 rpm:
   -- pushes harder when the gear drags the legs
   -- down, eases off when they spin, so a bigger
   -- gear means more watts and more speed
   local gc=s.v/3.6/(2.1*(50/11)^((s.ge-1)/23))*60
   local e=88+4*sin(s.et/20)-gc
   s.dt=mid(30,s.dt+e*.02,ftp()*1.4)
   local tw=mid(0,s.dt+e*10,ftp()*1.6)
   if Z.wk>0 then
    local i=wint(s)
    if not i then fin(s) return end
    tw=ftp()*s.wb[i+1]/100
   end
   -- measured power from the host, else demo data
   local rl=br.real()
   if rl then s.w=br.pw() else s.w+=(tw-s.w)*.05+rnd(4)-2 end
   -- smoothed watts for the readout
   s.sw=s.sw or s.w s.sw+=(s.w-s.sw)*.1
   -- ride log: <128 samples, halved in resolution when full
   if s.et>=s.nx then
    add(s.rw,s.sw) add(s.rh,s.hr) s.nx+=s.iv
    if #s.rw>127 then
     local a,b={},{}
     for i=1,#s.rw,2 do add(a,s.rw[i]) add(b,s.rh[i]) end
     s.rw=a s.rh=b s.iv*=2
    end
   end
   -- readouts refresh once per second
   if flr(s.et)!=s.dq then
    s.dq=flr(s.et)
    s.dw=flr(s.sw) s.dv=flr(dk(s.v)) s.dh=flr(s.hr) s.de=flr(s.el)
    s.lb=board(s)
    s.da={s.dh,flr(s.av),flr(s.bl)}
    s.db={s.dv,flr(s.av*1.06),flr(s.kj)}
   end
   s.hr+=(ZK.hr0+s.w/ftp()*(ZK.hrm-ZK.hr0)*.8-s.hr)*.01
   if br.has(8) then s.hr=br.hr() end
   -- cadence: sensor; coasting 0; else from gear
   s.cad=rl and br.cad()>0 and br.cad() or rl and s.w<5 and 0 or mid(0,gc,140)
   -- crank angle, one turn = 4 frames
   s.ph=(s.ph+s.cad/3600)%1
   local gr=grade(s)
   -- erg only in workouts with trainer mode erg, else sim
   br.ride(gr,Z.wk>0 and ui.get"mode"==0 and 2 or 1,tw,1,s.ge,max(s.w))
   -- speed: host physics, else a rough stand-in
   local v=br.on() and br.spd() or max(8,20+s.w/ftp()*15-gr*1.5)
   s.v=v
   s.d+=v/3600/60
   if gr>0 then s.el+=gr/100*v/3.6/60 end
   s.av+=(s.w-s.av)/(s.wn+1) s.wn=min(s.wn+1,30000) s.mx=max(s.mx,s.w) s.kj+=s.w/60/1000
   -- w'bal: drains above ftp, recovers below
   s.bl=mid(s.bl-(s.w-ftp())/ftp()*.4,0,100)
   local z=zr(s.w/ftp())
   s.zt[z]+=1/60
   -- zone change: bounce the power number
   if s.zl and z!=s.zl then s.zb=8 end
   s.zl=z s.zb=max((s.zb or 0)-1,0)
   if Z.wk==0 and not s.gc and s.d>=s.r.k then fin(s) end
  end,
  draw=function(s)
   cls(BG)
   road(s)
   if s.hud<2 then hud_top(s,grade(s)) end
   -- group: room code, riders, slipstream
   if s.gc then
    local n=br.net or {1}
    A.shade(0,14,25,17)
    A.text(s.gc,2,16,SUB)
    A.text(n[1]==2 and 1+peek(0x5f9b).." IN" or n[1]==3 and "ERROR" or "...",2,23,n[1]==2 and TXT or RED)
    if br.has(128) then A.text("DRAFT",30,27,GRN) end
   end
   if s.hud==0 then hud_bottom(s) end
  end},
 pause={
  modal=true,dark=true,
  init=function(s,a) s.m=ui.menu(4) s.ride=a end,
  update=function(s)
   ui.nav(s.m)
   br.ride(0,1,0,2)
   if btnp(4) then ui.back() end
   if btnp(5) then
    local c=s.m.s
    if c==1 then ui.back()
    elseif c==2 then ui.open("settings")
    elseif c==3 then fin(s.ride)
    else ui.load"zwoft.p8" end
   end
  end,
  draw=function(s)
   T.dialog(22,26,84,80,"PAUSED")
   O.buttons({"RESUME","SETTINGS","FINISH","DISCARD"},s.m,28,42,72,12,3)
  end}}}
