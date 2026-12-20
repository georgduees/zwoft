-- zwoft summary cart: result pages + share
-- card. reads the ride result from stat(6)
local function pchart(a,x,y,w,h)
 local n=#a.rw
 if n<2 then return end
 local f,e=ftp()*1.5,y+h-1
 for i=0,w-1 do
  local k=flr(i/w*n)+1
  local v=a.rw[k]
  line(x+i,e,x+i,e-mid(v/f,0,1)*(h-1),zc[zr(v/ftp())])
  pset(x+i,e-mid((a.rh[k]-60)/(ZK.hrm-60),0,1)*(h-1),RED)
 end
 for i=0,w-1,3 do pset(x+i,e-(h-1)/1.5,TXT) end
end

ui.use{p={
 summary={
  init=function(s)
   -- route,d,t,avg,max,kj,el,6 zone secs,"w"+power,"h"+hr
   local p=split(stat(6))
   if #p<15 then p=split"1,2.5,900,180,320,160,60,60,300,200,100,50,20,w,h" end
   local a={rt=routes[p[1]],d=p[2],t=p[3],aw=p[4],mx=p[5],kj=p[6],el=p[7],
    zt={unpack(p,8,13)},rw={},rh={}}
   for i=2,#p[14],2 do
    add(a.rw,tonum(sub(p[14],i,i+1))/99*ftp()*1.5)
    add(a.rh,60+tonum(sub(p[15],i,i+1))/99*(ZK.hrm-60))
   end
   -- ramp test: ftp suggestion (5 w steps)
   s.nf=p[16] and p[16]>0 and mid(50,flr(p[16]*.75/5+.5)*5,600)
   s.r=a s.g=flr(a.d*10) s.x=0 s.pg=1 s.cap=0 s.sv=0
   dset(16,min(dget(16)+s.g,30000))
   -- history: 6 rides x (dist, secs, avg w) in slots 22-39
   for i=39,25,-1 do dset(i,dget(i-3)) end
   dset(22,s.g) dset(23,flr(a.t)) dset(24,flr(a.aw))
   dset(21,min(dget(21)+s.g,30000))
  end,
  update=function(s)
   s.x=min(s.x+1,s.g)
   if btnp(0) then s.pg=(s.pg-2)%3+1 end
   if btnp(1) then s.pg=s.pg%3+1 end
   if btnp(5) then ui.load"zwoft.p8" end
   -- up: host downloads the recorded ride (fit)
   if btnp(2) and br.on() then br.send(6,{1}) end
   -- down: take the ramp test ftp
   if btnp(3) and s.nf then ui.set("ftp",s.nf) s.nf=nil s.fs=90 end
   s.fs=max((s.fs or 0)-1,0)
   if btnp(4) and s.cap==0 then s.pg=3 s.cap=24 end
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
   if s.pg<3 then
    T.screen(s.pg==1 and "RIDE COMPLETE" or "RIDE ANALYSIS")
    for i=1,3 do circfill(58+i*6,125,1,i==s.pg and ACC or SEL) end
   end
   if s.pg==1 then
    local t={
     {"TIME",tm(r.t)},{"DISTANCE",dd(r.d)},
     {"AVG POWER",flr(r.aw).."W"},{"MAX POWER",flr(r.mx).."W"},
     {"ENERGY",flr(r.kj).."KJ"},{"ELEVATION",flr(r.el).."M"}}
    for i,v in ipairs(t) do
     M.stat(v[1],v[2],3+(i-1)%2*63,16+flr((i-1)/2)*24,59,22)
    end
    M.card(3,89,122,15)
    A.icon("bolt",7,92,ACC)
    if s.nf then
     A.text("FTP "..ftp().."\-f>"..s.nf.."W  \131 SET",18,93,ACC)
    elseif s.fs>0 then
     A.text("FTP SET: "..ftp().."W",18,93,GRN)
    else
     A.text("+"..s.x.." XP",18,93,ACC)
     A.bar(60,94,60,xpf())
    end
    M.button("DONE",3,107,122,14,true,"check")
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
    M.button("DONE",3,107,122,14,true,"check")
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
