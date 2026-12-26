-- zwoft ride cart: solo rides, workouts and
-- group rides (AUSFAHRT) on the engine
-- (zwoft/engine.lua). a room that turns out
-- to be a race (link joins) hands over to
-- the race cart.
local function wint(s)
 local a=0
 for i=1,#s.wb,2 do
  if s.et<a+s.wb[i] then return i,a,a+s.wb[i] end
  a+=s.wb[i]
 end
end

X={
 init=function(s)
  s.ap=0
  -- item fx setting for race rooms
  br.send(8,{4,ui.get"ifx"})
  if Z.wk>0 then
   s.wb=split(wks[Z.wk][2])
   for i=1,#s.wb,2 do s.wb[i]*=ZK.wm end
  end
 end,
 update=function(s)
  -- ramp test: the best minute (host stats),
  -- 75% of it the new ftp; only past the
  -- warm-up and 3 steps of the ramp
  if Z.wk==#wks and s.et>s.wb[1]+3*s.wb[3] then s.rf=s.bm end
  -- a race room: on to the race cart; a
  -- group: the room's route wins (link joins)
  local n=br.net
  if s.gc and n and n[1]==2 and routes[n[2]] then
   if routes[n[2]].c then
    ui.load("zwoft-race.p8",n[2]..",0,"..s.gc..","..(s.ar[4] or 0)..",0")
    return true
   end
   if n[2]!=Z.rs and s.d<.05 then Z.rs=n[2] s.r=routes[Z.rs] s.hk=nil end
  end
  -- autopause (alone, with a trainer or power
  -- meter): 3 s without watts once you stand; a
  -- workout waits at once, rolling or not. the
  -- first watts go on. a sensor that falls asleep
  -- meanwhile keeps the pause
  s.ap=not s.gc and ui.get"autop"==1 and br.pw()<1
   and (s.ap>180 or br.real() and (Z.wk>0 or br.spd()<1))
   and min(s.ap+1,181) or 0
  if s.ap>180 then br.ride(0,1,0,2) return true end
 end,
 -- a workout names the ride
 nm=function() return Z.wk>0 and wks[Z.wk][1] end,
 -- workouts set the watts; nil when done
 power=function(s,tw)
  if Z.wk==0 then return tw end
  local i=wint(s)
  return i and ftp()*s.wb[i+1]/100
 end,
 -- erg only in workouts with trainer mode erg, else sim
 mode=function(s) return Z.wk>0 and ui.get"mode"==0 and 2 or 1 end,
 -- a solo ride ends at the end of the route
 done=function(s) return Z.wk==0 and not s.gc and s.d>=s.r.k end,
 -- workout panel left
 hud=function(s)
  if Z.wk==0 then return end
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
 end,
 draw=function(s)
  if s.ap>180 then
   rectfill(14,60,113,70,CARD) rect(14,60,113,70,ACC)
   print("AUTOPAUSE: PEDAL TO GO",20,63,TXT)
  end
 end}
