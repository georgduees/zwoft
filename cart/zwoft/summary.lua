-- zwoft summary cart: result pages + share
-- card. reads the ride result from stat(6)
local function pchart(a,x,y,w,h)
 local n=#a.rw
 if n<2 then return end
 local f,e=ftp()*1.5,y+h-1
 for i=0,w-1 do
  local k=flr(i/w*n)+1
  local v,r=a.rw[k],a.rh[k]
  line(x+i,e,x+i,e-mid(v/f,0,1)*(h-1),zc[zr(v/ftp())])
  if r>0 then pset(x+i,e-mid((r-60)/(ZK.hrm-60),0,1)*(h-1),RED) end
 end
 for i=0,w-1,3 do pset(x+i,e-(h-1)/1.5,TXT) end
end

-- fit, strava, done: up/down picks, x does it
local function bts(s)
 for i,l in ipairs(split"FIT,STRAVA,DONE") do
  M.button(l,3+(i-1)*42,107,38,14,s.b==i)
 end
end

-- confetti falls, flutters and is gone
local function confetti(s)
 for c in all(s.cf) do
  c[1]+=c[3]+sin(c[2]/30)*.3 c[2]+=c[4]
  rectfill(c[1],c[2],c[1]+(c[2]\4%2),c[2]+1,c[5])
  if c[2]>130 then del(s.cf,c) end
 end
end

ui.use{p={
 summary={
  init=function(s)
   -- route,km,secs,ramp w,race place*256+
   -- field (0: none), then STATS bytes:
   -- avg,max,np,kj,climb (u16 le),w'bal,best
   -- minute (u16), 6 zone shares, rpe, load
   -- (rpe-minutes, u16; its mean is the
   -- ride's rpe) (engine.lua fin)
   -- missing stats (no host, or no ridden second
   -- yet): zeros, all time in zone 1; route, km
   -- and time stay the real ones
   local p,d=split(stat(6)),split"1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,100,0,0,0,0,0,1,0,0"
   for i=1,27 do if type(p[i])!="number" then p[i]=d[i] end end
   local function u(i) return p[i]+p[i+1]*256 end
   local a={rt=routes[p[1]],d=p[2],t=p[3],aw=u(6),mx=u(8),kj=u(12),el=u(14),
    zt={unpack(p,19,24)},ld=u(26),rw={},rh={}}
   -- a race: the podium comes first, with a
   -- fanfare when you are on it (sound on)
   s.pl,s.fd=p[5]\256,p[5]%256
   if s.pl>0 and s.pl<4 and ui.get"music"==1 then sfx(0) end
   -- the charts: 64 power (/4) + 64 hr bytes
   -- from the host (H2C.CHART)
   function br.h(t,b)
    if t==19 then
     for i=1,64 do a.rw[i]=b[i]*4 a.rh[i]=b[i+64] end
    end
    -- 20: the podium's names (a race)
    if t==20 then a.nm=split(txt(b,1),",",false) end
   end
   -- ramp test: ftp suggestion (5 w steps)
   s.nf=p[4]>0 and mid(50,flr(p[4]*.75/5+.5)*5,600)
   s.r=a s.g=flr(a.d*10) s.x=0 s.pg=1 s.cap=0 s.sv=0 s.b=3
   -- confetti for a ridden km (mario kart
   -- finish): x,y,drift,fall,colour
   s.cf={}
   for i=1,(s.g>9 or s.pl>0 and s.pl<4) and 48 or 0 do
    add(s.cf,{rnd(128),-rnd(80),rnd(1)-.5,.6+rnd(.8),split"9,10,11,12,8,14"[i%6+1]})
   end
   -- a level crossed: LEVEL UP! (bouncing)
   s.lu=lvl()<1+flr(min(dget(16)+s.g,30000)/ZK.xpl)
   dset(16,min(dget(16)+s.g,30000))
   -- history: 6 rides x (dist, secs, avg w) in slots 22-39
   -- (under 100 m: no ride, it would push one out)
   if s.g>0 then
    for i=39,25,-1 do dset(i,dget(i-3)) end
    dset(22,s.g) dset(23,flr(a.t)) dset(24,flr(a.aw))
   end
   dset(21,min(dget(21)+s.g,30000))
  end,
  update=function(s)
   -- the podium: any button goes on
   if s.pl>0 then
    if btnp(4) or btnp(5) then s.pl=0 end
    return
   end
   s.x=min(s.x+1,s.g)
   if btnp(0) then s.pg=(s.pg-2)%3+1 end
   if btnp(1) then s.pg=s.pg%3+1 end
   -- the button row: fit, strava (the host
   -- downloads or uploads the recorded ride), done
   if btnp(2) then s.b=(s.b-2)%3+1 end
   if btnp(3) then s.b=s.b%3+1 end
   if btnp(5) then
    if s.b==3 then ui.load"zwoft.p8" elseif br.on() then br.send(6,{s.b}) end
   end
   s.fs=max((s.fs or 0)-1,0)
   -- o: take the ramp test ftp, else the share card
   if btnp(4) then
    if s.nf then ui.set("ftp",s.nf) s.nf=nil s.fs=90
    elseif s.cap==0 then s.pg=3 s.cap=24 end
   end
   s.sv=max(s.sv-1,0)
   if s.cap>0 then
    s.cap-=1
    -- card is on screen without hints: web hook (gpio) or png
    if s.cap==12 then
     if br.on() then br.send(4) else extcmd("screen") end
     s.sv=90
    end
   end
  end,
  draw=function(s)
   local r=s.r
   if s.pl>0 then
    T.screen("RACE RESULT")
    -- 2nd, 1st, 3rd on their steps; you
    -- in your jersey, jumping, if you made it
    for i,q in ipairs(split"2,1,3") do
     local x,h,me=14+(i-1)*34,split"36,26,18"[q],q==s.pl
     rectfill(x,100-h,x+31,100,q==1 and ACC or SEL)
     A.text(q,x+16,104-h,ONACC,1)
     pal(9,me and split"9,12,8,11,10,14,7"[ui.get"jer"+1] or split"12,8,11"[q])
     spr(32,x+8,84-h-(me and abs(sin(t()))*6 or 0),2,2)
     pal(9,9)
     A.text(me and "YOU" or (r.nm or {})[q] or "",x+16,72-h,me and YEL or SUB2,1)
    end
    A.text("P"..s.pl.." OF "..s.fd,64,106,s.pl<4 and YEL or TXT,1)
    A.text("\142/\151 CONTINUE",64,118,SUB,1)
    confetti(s)
    return
   end
   if s.pg<3 then
    T.screen(s.pg==1 and "RIDE COMPLETE" or "RIDE ANALYSIS")
    for i=1,3 do circfill(58+i*6,125,1,i==s.pg and ACC or SEL) end
   end
   if s.pg==1 then
    local t={
     {"TIME",tm(r.t)},{"DISTANCE",dd(r.d)},
     {"AVG POWER",flr(r.aw).."W"},{"EFFORT","RPE "..min(10,flr(r.ld/max(r.t/60,1)+.5)).." L"..r.ld},
     {"ENERGY",flr(r.kj).."KJ"},{"ELEVATION",flr(r.el).."M"}}
    for i,v in ipairs(t) do
     M.stat(v[1],v[2],3+(i-1)%2*63,16+flr((i-1)/2)*24,59,22)
    end
    M.card(3,89,122,15)
    A.icon("bolt",7,92,ACC)
    if s.nf then
     A.text("FTP "..ftp().."\-f>"..s.nf.."W  \142 SET",18,93,ACC)
    elseif s.fs>0 then
     A.text("FTP SET: "..ftp().."W",18,93,GRN)
    else
     A.text("+"..s.x.." XP",18,93,ACC)
     if s.lu then
      for i=1,9 do print(sub("LEVEL UP!",i,i),62+i*5,93+sin(t()+i/9)*2.5,i%2>0 and YEL or ACC) end
     else A.bar(60,94,60,xpf()) end
    end
    bts(s)
    confetti(s)
   elseif s.pg==2 then
    M.card(3,16,122,44)
    A.text("POWER",8,19,SUB)
    A.text("HR",119,19,RED,2)
    pchart(r,8,26,112,30)
    M.card(3,63,122,26)
    A.text("ZONES",8,66,SUB)
    local tot,x=0,8
    for z in all(r.zt) do tot+=z end
    for i=1,6 do
     local w=r.zt[i]/tot*112
     rectfill(x,74,x+w-1,80,zc[i])
     A.text(flr(r.zt[i]/tot*100).."%",8+(i-1)*19,83,SUB)
     x+=w
    end
    M.card(3,91,122,14)
    chart(r.rt,8,93,112,10,min(r.d/r.rt.k,1))
    bts(s)
   else
    local rt,ds=r.rt,flr(dk(r.d)*10)/10
    rectfill(0,0,127,15,ACC)
    A.text("ZWOFT",6,5,ONACC)
    A.text(stat(92).."."..stat(91).."."..stat(90)%100,121,5,ONACC,2)
    A.text(rt.n,6,21)
    for k=0,47 do
     local a=k/48
     local rr=(8+3*sin(a*3+rt.f))*1.2
     pset(104+cos(a)*rr*1.3,36+sin(a)*rr,ACC)
    end
    local bw=#(ds.."")*4-1
    A.big(ds,6+bw,32,ACC)
    A.text(du(),9+bw*2,39,SUB)
    M.stat("TIME",tm(r.t),3,52,39,22)
    M.stat("AVG W",flr(r.aw).."W",45,52,39,22)
    M.stat("ENERGY",flr(r.kj).."KJ",87,52,38,22)
    M.card(3,77,122,34)
    pchart(r,8,81,112,26)
    if s.cap>0 then A.text("ZWOFT.PICO8",64,117,SUB,1)
    elseif s.sv>0 then A.text("SAVED",64,117,GRN,1)
    else A.text("O SAVE   X DONE",64,117,SUB,1) end
   end
  end}}}
