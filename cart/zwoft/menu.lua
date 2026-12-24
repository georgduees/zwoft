-- zwoft menu cart: tabs, pairing, route,
-- ride history. rides start via load()
local tbs={{"HOME","home"},{"TRAIN","chart"},{"GROUP","user"},{"ME","user"}}
-- menu messages: 1 hello (b[2]=1: first
-- boot of this visit), 5 room status 4: an
-- invite {4,route,id,code}, 6 lobby {route,
-- riders,code}, 11 events {route,minutes,
-- code,name}
function br.h(t,b)
 if t==1 then br.first=b[2]==1
 elseif t==5 then br.inv=txt(b,4)
 elseif t==6 then
  br.lob={}
  for i=0,b[1]-1 do
   local k=2+i*8
   add(br.lob,{b[k],b[k+1],txt(b,k+2,k+7)})
  end
 elseif t==11 then
  br.ev={}
  for i=0,b[1]-1 do
   local k=2+i*24
   add(br.ev,{b[k],b[k+1],txt(b,k+2,k+7),txt(b,k+8,k+23)})
  end
 end
end

-- training stress: minutes * IF^2 / 60 * 100
local function tss(s)
 local d,t=split(s),0
 for i=1,#d,2 do t+=d[i]*(d[i+1]/100)^2*100/60 end
 return flr(t+.5)
end
local function wchart(s,x,y,w,h)
 local d=split(s)
 local tot=0
 for i=1,#d,2 do tot+=d[i] end
 local cx=x
 for i=1,#d,2 do
  local bw=d[i]/tot*w
  local bh=d[i+1]/130*h
  rectfill(cx,y+h-bh,cx+bw-1,y+h,zc[zr(d[i+1]/100)])
  cx+=bw
 end
end

-- a little rider rolls over the profile
-- (overworld map), bobbing as it pedals
local function rider(r,x,y,w,h)
 -- behind it the land drifts by (parallax):
 -- far hills dithered, near hills dark
 clip(x,y-4,w,h+4)
 for i=0,w-1 do
  fillp(0x5a5a.8)
  line(x+i,y+h,x+i,y+h-20+sin((i+t()*2)/64)*5,BG)
  fillp()
  line(x+i,y+h,x+i,y+h-10+sin((i+t()*5)/40)*3,BG)
 end
 clip()
 chart(r,x,y,w,h)
 local i=flr(t()*12)%w
 sspr(0,16,16,16,x+i-4,y+h-10-r["c"..w][i][1]*h*.9+t()*8%2\1,8,8)
end

-- ## home tabs ##
local function tab_home()
 local r=routes[Z.rs]
 local km=dk(dget(21)/10)
 M.card(3,15,122,52)
 A.text("CONTINUE",9,19,SUB)
 A.text(r.n,9,26)
 A.text(dd(r.k),119,19,SUB2,2)
 rider(r,8,37,112,26)
 M.button("RIDE",3,71,122,16,true,"bolt")
 M.card(3,91,122,17)
 A.text("WEEKLY GOAL",9,94,SUB)
 A.text(flr(km).."/"..flr(dk(ZK.goal))..du(),119,94,TXT,2)
 A.bar(9,102,110,km/dk(ZK.goal))
end
local function tab_train(s)
 O.list(wks,s.ts,3,16,122,13,2,function(w,x,y,ww,h,f)
  M.row(x,y,ww,h,f,"chart",w[1],tss(w[2]).."TSS")
 end)
 M.card(3,63,122,44)
 A.text("X START",119,66,ACC,2)
 wchart(wks[s.ts.s][2],8,74,112,28)
end
-- group rides: invite from the link, new
-- public/private room, public rooms (lobby)
-- row: label,value,public,code,route,
-- crit vs bots, minutes to an event
local function glist(s)
 local l={}
 if br.inv then add(l,{"JOIN #"..br.inv,"LINK",0,br.inv,0}) end
 -- quick race (flags 1 public + 32 quick):
 -- the server picks an open race or opens one
 add(l,{"QUICK RACE","PLAY NOW",33,nil,4})
 add(l,{"NEW PUBLIC RIDE","",1})
 add(l,{"NEW PRIVATE RIDE","LINK",0})
 -- crit against bots on the circuit
 add(l,{"CRIT VS BOTS","8 RIDERS",0,nil,4,1})
 add(l,{"NEW CRIT RACE","PUBLIC",1,nil,4})
 -- the cups: crit, climb, stage, crit, ~20
 -- min, harder from cup to cup (crit 2-4,
 -- the first circuit; server cup.mjs CUPS)
 for i,c in ipairs(split"FLAT CUP,ROLLING CUP,HILL CUP") do
  add(l,{c,split"MAX 4%,MAX 7%,MAX 9%"[i],0,nil,split"5,11,15"[i],i+1})
 end
 -- a cup race room (flags: 1 public + 8 cup)
 add(l,{"NEW CUP RACE","PUBLIC",9,nil,4})
 -- scheduled events: join from 30 min before
 for e in all(br.ev or {}) do
  local m=e[2]
  add(l,{e[4],m==0 and "NOW" or m<60 and "IN "..m.."M" or "IN "..(m>180 and m-180 or m\60).."H",1,e[3],e[1],nil,m})
 end
 for r in all(br.lob) do
  if #l<13 then add(l,{routes[r[1]] and routes[r[1]].n or "RIDE",r[2].." IN",1,r[3],r[1]}) end
 end
 s.gl=l s.gs.n=#l s.gs.s=min(s.gs.s,#l)
end
local function tab_group(s)
 -- 7 rows fit: scroll with the selection
 local o=max(0,min(s.gs.s,#s.gl)-7)
 for i=1,min(7,#s.gl) do
  local e=s.gl[i+o]
  M.row(3,3+i*13,122,11,s.gs.s==i+o,e[7] and "cal" or e[4] and "user" or "bolt",e[1],e[2])
 end
 -- above the tab bar (y 110); the rows say what x does
 if not br.on() then A.text("NO HOST: SOLO ONLY",64,104,SUB,1) end
end
local function tab_me()
 M.card(3,16,122,40)
 A.dot(20,36,12,ACC,TXT)
 A.icon("user",16,32,ONACC)
 A.text("ZWOFTER",38,22)
 A.text("LEVEL "..lvl(),38,30,ACC)
 A.bar(38,38,80,xpf())
 A.text("FTP "..ftp().."W",38,46,SUB)
 M.stat("W/KG",flr(ftp()/ui.get"kg"*10)/10,3,60,59,24)
 M.stat("TOTAL "..du(),flr(dk(dget(16)/10)),66,60,59,24)
 M.button("SETTINGS",3,88,122,14,true,"gear")
 A.text("V RECENT RIDES",64,104,SUB,1)
end
local tabs={tab_home,tab_train,tab_group,tab_me}

ui.use{p={
 home={
  init=function(s)
   s.ts=ui.menu(#wks) s.gs=ui.menu(2) s.gl={} s.lq=0
   -- restore last selection (slots 59 route,
   -- 60 tab, 61 workout: 40+ are the "set"
   -- flags of settings 0-18, so these are free)
   Z.rs=mid(dget(63),1,#routes) Z.tab=mid(dget(60),1,4)
   s.ts.s=mid(dget(61),1,#wks)
   -- up to 0.12 these sat in the slots of
   -- height, bike and difficulty: a setting
   -- off its range or step goes back to its
   -- default
   for d in all(ui.cfg) do
    local v=dget(d[3])
    if v<d[4] or v>d[5] or (v-d[4])%d[6]>0 then dset(40+d[3],0) end
   end
  end,
  update=function(s)
   -- first boot of a visit with nothing paired: devices first
   if br.first then
    br.first=false
    -- the very first start (weight and ftp still
    -- default, slot 62 the done flag): rider profile
    -- first, then devices, like zwift's onboarding
    if dget(62)==0 and ftp()==250 and ui.get"kg"==75 then ui.open("profile",not br.has(79)) return end
    if not br.has(79) then ui.open("pairing",1) return end
   end
   if btnp(0) then Z.tab=(Z.tab-2)%4+1 end
   if btnp(1) then Z.tab=Z.tab%4+1 end
   -- a room link: show the group tab once
   if br.inv and not s.iv then s.iv=1 Z.tab=3 end
   if Z.tab==2 then ui.nav(s.ts) end
   if Z.tab==3 then
    glist(s) ui.nav(s.gs)
    -- refresh the lobby every 4 s
    s.lq-=1
    if s.lq<=0 then br.send(7,{3}) s.lq=240 end
   end
   if Z.tab==4 and btnp(3) then ui.open("history") end
   local ge=Z.tab==3 and s.gl[s.gs.s]
   if btnp(5) and ge and (ge[7] or 0)>30 then
    br.toast="opens 30 min before" br.tt=60
   elseif btnp(5) then
    dset(60,Z.tab) dset(61,s.ts.s)
    Z.wk=Z.tab==2 and s.ts.s or 0
    Z.gc=nil Z.gj=nil Z.cr=nil Z.li=nil
    if Z.tab==3 then
     -- join a room or make a new code
     local e=s.gl[s.gs.s]
     -- crit vs bots: pick the circuit (route
     -- page); a quick race: a random one of
     -- the 12 (an open race keeps its own)
     Z.li=e[5]==0 Z.gc=e[4] Z.gp=e[3] Z.cr=e[6] Z.gj=e[4] or Z.cr!=1 and e[5]
     if not Z.gc and not Z.cr then
      Z.gc=""
      for i=1,5 do
       local k=1+rnd(31)\1
       Z.gc..=sub("abcdefghjkmnpqrstuvwxyz23456789",k,k)
      end
     end
     if (e[5] or 0)>0 then Z.rs=e[3]==33 and 4+rnd(12)\1 or e[5] end
    end
    ui.open(Z.tab==4 and "settings" or "pairing")
   end
  end,
  draw=function(s)
   T.tabs("ZWOFTER","LV"..lvl(),xpf(),tbs,Z.tab)
   tabs[Z.tab](s)
  end},
 profile={
  -- a: the devices page follows
  init=function(s,a) s.m=ui.menu(6) s.pa=a s.k=split"kg,cm,ftp,jer,unit" end,
  update=function(s)
   ui.nav(s.m)
   local k=s.k[s.m.s]
   if k then
    local d,v=ui.cd[k],ui.get(k)
    if btnp(0) then ui.set(k,max(d[4],v-d[6])) end
    if btnp(1) then ui.set(k,min(d[5],v+d[6])) end
   end
   -- o anywhere skips, x on continue
   if btnp(4) or btnp(5) and not k then
    dset(62,1) ui.back()
    if s.pa then ui.open("pairing",1) end
   end
  end,
  draw=function(s)
   T.screen("YOUR RIDER",1,"\139\145 CHANGE  X CONTINUE")
   A.text("WEIGHT AND FTP SET YOUR SPEED",64,16,SUB,1)
   for i,k in ipairs(s.k) do
    local d=ui.cd[k]
    M.row(3,12+i*13,122,11,s.m.s==i,d[9],d[2],"< "..ui.lbl(k).." >",ACC)
   end
   M.button("CONTINUE",3,94,122,14,s.m.s==6,"bolt")
  end},
 pairing={
  -- a: opened automatically, continue returns home
  init=function(s,a) s.m=ui.menu(7) s.au=a end,
  update=function(s)
   ui.nav(s.m)
   local c=s.m.s
   if btnp(4) then ui.back() end
   if c==6 and (btnp(0) or btnp(1)) then ui.set("mode",1-ui.get"mode") end
   if btnp(5) then
    -- the host opens the browser device chooser
    -- (kind 4 = next zwift click pod)
    if c<6 then br.send(2,{c-1}) elseif c==7 then if s.au then ui.back() else ui.open("route") end end
   end
  end,
  draw=function(s)
   T.screen("DEVICES",1,br.on() and "X PAIR  O BACK" or "NO HOST: DEMO DATA")
   O.list(split"TRAINER,POWER,CADENCE,HEART RATE,CLICK",s.m,3,15,122,11,2,function(v,x,y,w,h,f,i)
    local d=br.dev[i]
    local st=d[1]+1
    local tx=({"X PAIR","...",sub(d[2],1,14),"ERROR"})[st]
    if i==5 then
     -- both click pods: dev 5 and 6
     local n,c=0,0
     for k=5,6 do
      local e=br.dev[k][1]
      if e==2 then n+=1 elseif e==1 then c+=1 end
     end
     st=n>0 and 3 or c>0 and 2 or 1
     tx=n>0 and "OK "..n.."/2" or c>0 and "..." or "X PAIR"
    end
    M.row(x,y,w,h,f,split"bolt,bolt,gear,heart,gear"[i],v,tx,({SUB,SUB,GRN,RED})[st])
   end)
   M.row(3,80,122,11,s.m.s==6,"gear","TRAINER MODE","< "..ui.lbl"mode".." >",ACC)
   M.button(s.au and "DONE" or "CONTINUE",3,94,122,14,s.m.s==7,"bolt")
  end},
 route={
  update=function(s)
   -- joining a room: its route is fixed
   -- (crit vs bots: the circuits only)
   if not Z.gj then
    local d=btnp(2) and -1 or btnp(3) and 1 or 0
    if d!=0 then repeat Z.rs=(Z.rs+d-1)%#routes+1 until Z.cr!=1 or routes[Z.rs].c end
   end
   if btnp(4) then ui.back() end
   if btnp(5) then
    dset(63,Z.rs)
    -- hand route, workout, room code and
    -- public flag to the ride cart. circuits
    -- go to the race cart, but not workouts (it
    -- has none) nor a link's room: its route is
    -- not known yet, the ride cart hands over
    ui.load((Z.cr==1 or routes[Z.rs].c and Z.wk<1 and not Z.li) and "zwoft-race.p8" or "zwoft-ride.p8",Z.rs..","..Z.wk..","..(Z.gc or "")..","..(Z.gp or 0)..","..(Z.cr or 0))
   end
  end,
  draw=function(s)
   T.screen(Z.gc and "ROOM #"..Z.gc or Z.cr and Z.cr>1 and split"FLAT CUP,ROLLING CUP,HILL CUP"[Z.cr-1] or Z.cr and "CRIT VS BOTS" or "CHOOSE ROUTE",1,"O BACK")
   -- 4 rows fit: scroll with the selection;
   -- crit tracks (races) with a bolt
   local o=mid(0,Z.rs-4,#routes-4)
   for i=1,4 do
    local r=routes[i+o]
    M.row(3,4+i*11,122,10,i+o==Z.rs,r.c and "bolt" or "pin",r.n,dd(r.k))
   end
   M.card(3,59,122,41)
   rider(routes[Z.rs],8,64,112,32)
   M.button("START",3,103,122,14,true)
  end},
 history={
  update=function()
   if btnp(4) then ui.back() end
  end,
  draw=function()
   T.screen("RECENT RIDES",1,"O BACK")
   for i=0,5 do
    local g=dget(22+i*3)
    if g>0 then M.row(3,16+i*17,122,15,i==0,"pin",tm(dget(23+i*3)).." "..dd(g/10),flr(dget(24+i*3)).."W") end
   end
  end}}}
