-- zwoft race cart: crit against bots and
-- race rooms on the engine (zwoft/engine.lua).
-- the host referees; this cart shows the
-- race, the panels and the timing games.
-- crit: items, effects {bit,text,colour}
local inm=split"TURBO,TACKS,SHIELD,DRAFT,WIND"
local fxn={{1,"TURBO!",ACC},{2,"FLAT!",RED},{4,"SHIELD",BLU},{8,"DRAFT!",GRN},{16,"HEADWIND",SUB2},{32,"BOOST!",GRN}}

-- race messages: 8 race {phase,left,lap,
-- laps,place,field,item,fx}, 10 tacks,
-- 12 pull {bank %,towing}, 13 repair {flat %
-- (255 none),tubes,can throw}, 14 panel {top
-- y,lines; '*' first = highlight}
function br.h(t,b)
 if t==8 then br.race=b
 elseif t==10 then br.tk=b
 elseif t==12 then br.pl=b
 elseif t==13 then br.rp=b
 elseif t==14 then br.pn=#b>0 and {b[1],split(txt(b,2),"\n",false)} or nil
 end
end

X={
 init=function(s)
  -- against bots: start the race; a race
  -- room: just the item fx setting
  br.send(8,{s.ar[5]=="1" and 1 or 4,ui.get"ifx",ui.get"fair",ui.get"blv"})
 end,
 update=function(s)
  -- down or click z: at a flat pump, passing
  -- one throw your tube, else item/boost
  if btnp(3) or br.key(6) then
   local rp=br.rp
   br.send(8,rp and rp[1]<101 and {5,s.tq} or rp and rp[3]>0 and {6,s.tq} or {2})
  end
 end,
 power=function(s,tw) return tw end,
 mode=function() return 1 end,
 -- countdown: on the start line
 hold=function() return br.race and br.race[1]==2 end,
 -- start/finish gantry, item boxes, tacks
 road=function(s,d)
  for b in all(split"0,.2,.6,1,1.4") do
   local z=(b-d%s.r.k)%s.r.k*1000
   if z<150 then
    local y,p,cx,wd=at(d,z)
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
    local y,p,cx,wd=at(d,z)
    local h=max(1,p*5)
    rectfill(cx-wd*.85,y,cx+wd*.85,y+h/2,0)
    for x=-.8,.8,.16 do
     local sx=cx+x*wd
     line(sx-h/2,y,sx,y-h,TXT) line(sx,y-h,sx+h/2,y,TXT)
    end
   end
  end
 end,
 -- place + lap (or warm-up), countdown, pull
 -- bank, timing games, item, effects; panels
 draw=function(s)
  local rc=br.race
  if rc then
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
  local p=br.pn
  if p then
   tile(30,p[1],68,4+#p[2]*6)
   for i,l in ipairs(p[2]) do
    local h=sub(l,1,1)=="*"
    A.text(h and sub(l,2) or l,34,p[1]-3+i*6,h and ACC or TXT)
   end
  end
 end}
