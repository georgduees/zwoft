-- zwoft ride cart: road, hud, pause.
-- gets "route,workout" via stat(6) and
-- hands the result to the summary cart
local slots={{"HR","UP"},{"AVG","NP"},{"W'BAL","KCAL"}}
-- jersey colours (setting JERSEY)
local jc={ACC,BLU,RED,GRN,YEL,ONACC,TXT}
-- pedal stroke: left down, mid, right down, mid
local pf={36,32,38,32}
-- roadside per route (sprites from pzwift):
-- 0 tree 1 house 2 rock 6 bush 7 flowers 8 fence
-- crit: items, effects {bit,text,colour}
local inm=split"TURBO,TACKS,SHIELD,DRAFT,WIND"
local fxn={{1,"TURBO!",ACC},{2,"FLAT!",RED},{4,"SHIELD",BLU},{8,"DRAFT!",GRN},{16,"HEADWIND",SUB2},{32,"BOOST!",GRN}}
local sc={split"0,0,6,7,0,1,6",split"1,8,1,6,8,7,1",split"2,0,2,6,0,2,7",split"0,6,7,8,0,6,8"}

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
-- zwift-style hud (pico_8 hud spec, pzwift):
-- route bar, power / climb / ride tiles on
-- top, rider ticker + data slot at the bottom
local function tile(x,y,w,h,c)
 rectfill(x,y,x+w-1,y+h-1,CARD)
 rect(x,y,x+w-1,y+h-1,c or SUB2)
end
local function hud_top(s,gr)
 local r,d,w=s.r,s.d,s.w
 local pr=d/r.k%1
 -- whole course: ridden blue, you orange
 rectfill(0,0,127,3,SUB)
 chart(r,0,0,128,4,pr)
 rectfill(pr*127,0,pr*127+1,3,ACC)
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
 local h,lo,hi={},9,-9
 for i=0,40 do
  local v=prof(r,(d+i*.025)/r.k%1)
  h[i]=v lo=min(lo,v) hi=max(hi,v)
 end
 hi=max(hi-lo,.05)
 for i=0,39 do
  line(44+i,24,44+i,24-(h[i]-lo)/hi*9,gc((h[i+1]-h[i])*120*r.k*r.a))
 end
 if t()%1<.7 then line(46,14,46,24,TXT) end
 -- ride: speed, distance, time
 tile(86,4,42,22)
 A.text(s.dv..(ui.get"unit"==1 and "MPH" or "KMH"),88,6,TXT)
 A.text(dd(d),88,13,TXT)
 A.text(tm(s.et),88,20,SUB2)
end
-- everybody on the road, by distance: the
-- companions in solo rides, the room in groups
local function board(s)
 local lb={{"YOU",s.d}}
 for o in all(br.riders()) do add(lb,{br.nm[o.id] or "...",s.d+o.r/1000}) end
 for i=1,#lb do for j=1,#lb-i do
  if lb[j][2]<lb[j+1][2] then lb[j],lb[j+1]=lb[j+1],lb[j] end
 end end
 return lb
end
-- workout panel left; rider ticker (ahead,
-- you, behind) and data slot at the bottom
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
 A.text(sl[2].." "..s.db[s.pg],85,119,TXT)
 if s.pg==1 then
  -- lub-dub: strong pulse, then a weaker one, at the real hr
  local p=(t()*s.hr/60)%1
  A.icon("heart",115,109,RED,.8+.3*max(p<.14 and 1-p/.14 or 0,p>=.2 and p<.34 and .6*(1-(p-.2)/.14) or 0))
 end
end
-- crit: place + lap (or warm-up), countdown,
-- held item, effects, result list
local function crit_hud(s)
 local rc=br.race
 if not rc then return end
 local ph,l=rc[1],rc[2]
 tile(0,27,40,16)
 if ph>2 then
  A.text("P"..rc[5].."/"..rc[6],2,29,ACC)
  A.text("LAP "..rc[3].."/"..rc[4],2,36)
 else
  A.text(ph==1 and "WARM-UP" or "START",2,29,SUB)
  A.text(l>200 and l-200 .."M" or l.."S",2,36)
 end
 if ph==2 then A.big(l,64,70,ACC) end
 -- pull bank: slipstream you gave
 local pl=br.pl
 if ph==3 and pl then
  rectfill(2,94,38,95,SUB2) rectfill(2,94,2+pl[1]*.36,95,GRN)
  if pl[2]>0 then A.text("TOW "..pl[2],2,87,GRN) end
 end
 -- flat: pump timing; passing one: tube throw
 local rp=br.rp
 s.tq=0
 if ph==3 and rp and (rp[1]<101 or rp[3]>0) then
  local x,f=64+sin(t()*.6)*28,rp[1]<101
  tile(32,44,64,20)
  rectfill(36,55,92,59,SUB2) rectfill(57,55,71,59,GRN) rectfill(62,55,66,59,ACC)
  line(x,53,x,61,TXT)
  A.text(f and "PUMP V "..rp[1].."%" or "TUBE! V",36,47,f and RED or GRN)
  s.tq=abs(x-64)<3 and 2 or abs(x-64)<7 and 1 or 0
 end
 if rc[7]>0 then A.chip(inm[rc[7]].." V",2,99,ACC)
 elseif pl and pl[1]>16 and ph==3 then A.chip("BOOST V",2,99,GRN) end
 local y=64
 for f in all(fxn) do
  if rc[8]&f[1]>0 then A.text(f[2],64,y,f[3],1) y+=7 end
 end
end
-- a text panel from the host (results,
-- standings): '*' first = highlight
local function panel()
 local p=br.pn
 if not p then return end
 tile(30,p[1],68,4+#p[2]*6)
 for i,l in ipairs(p[2]) do
  local h=sub(l,1,1)=="*"
  A.text(h and sub(l,2) or l,34,p[1]-3+i*6,h and ACC or TXT)
 end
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
 -- clouds drift by as you ride
 for i=0,4 do
  local x,y=(i*37-d*60-t()*.5)%170-20,30+i*7%13
  circfill(x,y,3,TXT) circfill(x+5,y-2,4,TXT) circfill(x+10,y,3,TXT)
 end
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
 -- roadside things every 10 m, far first,
 -- left and right in turn, in the road's view
 for k=12,1,-1 do
  local y=60+416/(k*10-d%.01*1000+8)
  local p=(y-60)/67
  local i=flr(d*100)+k
  local id=sc[Z.rs][i*3%7+1]
  local sm=id>6
  local h=p*(sm and 30 or 36)
  local w=h*18/(sm and 14 or 18)
  pal(2,0)
  sspr(sm and (id-7)*18 or id*18,sm and 50 or 32,18,sm and 14 or 18,64+sin(d*3+(1-p)*.1)*20*(1-p)+(i%2*2-1)*((3+p*55)*1.2+w/2+2)-w/2,y-h,w,h,i%2==0)
  pal(2,2)
 end
 -- crit: start/finish gantry, item boxes
 if s.cr then
  for b in all(split"0,.2,.6,1,1.4") do
   local z=(b-d%s.r.k)%s.r.k*1000
   if z<150 then
    local y=60+416/(z+8)
    local p=(y-60)/67
    local cx,wd=64+sin(d*3+(1-p)*.1)*20*(1-p),3+p*55
    if b==0 then
     local h=p*40
     rectfill(cx-wd-2,y-h,cx-wd,y,SUB2)
     rectfill(cx+wd,y-h,cx+wd+2,y,SUB2)
     rectfill(cx-wd,y-h,cx+wd,y-h+p*6,ACC)
     for x=cx-wd,cx+wd,max(p*6,2) do rectfill(x,y-1,x+max(p*3,1),y,TXT) end
    else
     local r=p*4+1
     for k=-1,1 do
      local x=cx+k*wd*.55
      rectfill(x-r,y-2*r,x+r,y,ACC)
      if r>3 then print("?",x-1,y-r-2,TXT) end
     end
    end
   end
  end
  -- tacks someone dropped: a dark strip
  -- of spikes across the road
  local tk=br.tk or {0}
  for i=2,#tk,2 do
   local z=tk[i]+tk[i+1]*256-d*1000
   if z>0 and z<60 then
    local y=60+416/(z+8)
    local p=(y-60)/67
    local cx,wd=64+sin(d*3+(1-p)*.1)*20*(1-p),3+p*55
    local h=max(1,p*5)
    rectfill(cx-wd*.85,y,cx+wd*.85,y+h/2,0)
    for x=-.8,.8,.16 do
     local sx=cx+x*wd
     line(sx-h/2,y,sx,y-h,TXT) line(sx,y-h,sx+h/2,y,TXT)
    end
   end
  end
 end
 -- other riders ahead, far ones first:
 -- y and size from 8/(8+metres)
 local l=br.riders()
 for i=1,#l do for j=i+1,#l do
  if l[j].r>l[i].r then l[i],l[j]=l[j],l[i] end
 end end
 for o in all(l) do
  local r=o.r
  if r>-2 and r<150 then
   local k=8/(8+max(r,.4))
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
   -- names for riders just ahead
   if r>2 and r<15 then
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
   -- route,workout,room code,public,crit
   local p=split(stat(6),",",false)
   s.cr=p[5]=="1" br.race=nil br.pn=nil br.tk=nil
   Z.rs=tonum(p[1]) or 1 Z.wk=tonum(p[2]) or 0
   s.gc=p[3]!="" and p[3] or nil
   if s.gc then
    -- flags: public, fairness REAL (crit)
    local m={1,Z.rs,(tonum(p[4]) or 0)+ui.get"fair"*2,ui.get"jer"}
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
   local pf={ui.get"kg",ui.get"cm"-100,ui.get"bike",ui.get"diff",ui.get"ftp"\5,ui.get"snap",ui.get"bots"}
   local nm=Z.wk>0 and wks[Z.wk][1] or s.r.n
   for i=1,min(#nm,21) do add(pf,ord(nm,i)) end
   br.send(5,pf)
   -- crit: start against bots, else just
   -- the item fx setting (race rooms)
   br.send(8,{s.cr and 1 or 4,ui.get"ifx",ui.get"fair",ui.get"blv"})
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
   -- a race room sends race state too
   if br.race then s.cr=true end
   -- crit: down or click z fires the item
   if s.cr and (btnp(3) or br.key(6)) then
    -- at a flat: pump; passing one: throw your tube; else item/boost
    local rp=br.rp
    br.send(8,rp and rp[1]<101 and {5,s.tq} or rp and rp[3]>0 and {6,s.tq} or {2})
   end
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
   if rl then s.w=br.pw() else s.w=max(0,s.w+(tw-s.w)*.05+rnd(4)-2) end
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
    s.db={s.de.."M",flr(s.av*1.06),flr(s.kj)}
   end
   s.hr+=(min(ZK.hr0+s.w/ftp()*(ZK.hrm-ZK.hr0)*.8,ZK.hrm)-s.hr)*.01
   if br.has(8) then s.hr=br.hr() end
   -- cadence: sensor; coasting 0; else from gear
   s.cad=rl and br.cad()>0 and br.cad() or s.w<5 and 0 or mid(0,gc,140)
   -- crank angle, one turn = 4 frames
   s.ph=(s.ph+s.cad/3600)%1
   local gr=grade(s)
   -- erg only in workouts with trainer mode erg, else sim
   br.ride(gr,Z.wk>0 and ui.get"mode"==0 and 2 or 1,tw,1,s.ge,max(s.w))
   -- speed: host physics, else a rough stand-in
   local v=br.on() and br.spd() or max(8,20+s.w/ftp()*15-gr*1.5)
   s.v=v
   s.d+=v/3600/60
   -- crit countdown: on the start line
   if s.cr and br.race and br.race[1]==2 then s.d=0 end
   if gr>0 then s.el+=gr/100*v/3.6/60 end
   s.av+=(s.w-s.av)/(s.wn+1) s.wn=min(s.wn+1,30000) s.mx=max(s.mx,s.w) s.kj+=s.w/60/1000
   -- w'bal: drains above ftp, recovers below
   s.bl=mid(s.bl-(s.w-ftp())/ftp()*.4,0,100)
   local z=zr(s.w/ftp())
   s.zt[z]+=1/60
   -- zone change: bounce the power number
   if s.zl and z!=s.zl then s.zb=8 end
   s.zl=z s.zb=max((s.zb or 0)-1,0)
   if Z.wk==0 and not s.gc and not s.cr and s.d>=s.r.k then fin(s) end
  end,
  draw=function(s)
   cls(BG)
   road(s)
   if s.hud<2 then hud_top(s,grade(s)) end
   -- group: room code, riders, slipstream
   if s.gc then
    local n=br.net or {1}
    tile(101,27,27,16)
    A.text(s.gc,103,29,SUB)
    A.text(n[1]==2 and 1+peek(0x5f9b).." IN" or n[1]==3 and "ERROR" or "...",103,36,n[1]==2 and TXT or RED)
   end
   if s.hud==0 then hud_bottom(s) end
   if s.cr then crit_hud(s) end
   panel()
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
