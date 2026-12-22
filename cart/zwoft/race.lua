-- zwoft race cart: crit against bots and
-- race rooms on the engine (zwoft/engine.lua).
-- the host referees; this cart shows the
-- race, the panels and the timing games.

-- race messages, kept as br[type]: 8 race
-- {phase,left,lap,
-- laps,place,field,item,fx}, 10 tacks,
-- 12 pull {bank %,towing}, 13 repair {flat %
-- (255 none),tubes,can throw; 2 feed zone}, 14 panel {top
-- y,lines; '*' first = highlight}, 15 track
-- {route; 0 = the cup is over}, 16 energy
-- {%,bottles,bars,flags: 1 cracked}, 21 hud:
-- the host's text (src/host/racehud.ts),
-- blocks tile|effects|chip
function br.h(t,b)
 br[t]=b
 if t==14 then br.pn=#b>0 and {b[1],split(txt(b,2),"\n",false)} end
 if t==21 then br.hu=split(txt(b,1),"|",false) end
end
-- hud lines from x,y down, 7 px apart (an
-- empty one keeps its row); the first
-- character is the colour (48+n)
local function ls(t,x,y,a)
 for l in all(split(t,"\n",false)) do
  if #l>0 then A.text(sub(l,2),x,y,ord(l)-48,a) end
  y+=7
 end
end

-- a button tapped (1, on release) or held
-- .5 s (2, once); counts in s[button]
local function hold(s,b)
 local n,d=s[b] or 0,btn(b)
 s[b]=d and n+1 or 0
 return d and n==29 and 2 or not d and n>0 and n<30 and 1
end
-- a bar under the race tile (0-100)
-- a bar in the race kit panel (0-100); its
-- name left of it comes from the host
local function bar(y,v,c)
 rectfill(22,y+2,39,y+3,SUB2) rectfill(22,y+2,22+v*.17,y+3,c)
end
-- down/click z: at a flat pump, passing
-- one throw your tube, else item/boost
local function act(s)
 local rp=br[13]
 br.send(8,rp and rp[1]<101 and {5,s.tq} or rp and rp[3]>0 and {6,s.tq} or {2})
end

X={
 -- arrows switch lanes (engine: o+arrows shift)
 ln=true,
 init=function(s)
  s.ln=1
  -- against bots: start the race (1) or
  -- the cup (2); a race room: just the
  -- item fx setting
  -- (crit 1: the race, 2-4: cup 1-3)
  local c=tonum(s.ar[5]) or 0
  br.send(8,{c==1 and 1 or c>1 and 8 or 4,ui.get"ifx",ui.get"fair",ui.get"blv",c-2})
 end,
 update=function(s)
  -- the cup's next track: a new road; 0:
  -- the cup is over, on to the summary
  local n=br[15] and br[15][1]
  if n then
   if n<1 then fin(s) return true end
   Z.rs=n s.r=routes[n] s.hk=nil br[15]=nil
  end
  -- lanes 0-2: left/right, click +/- held;
  -- locked while pushing or pushed
  if (br[8] and br[8][8] or 0)&192==0 and not btn(4) then
   s.ln=mid(0,s.ln+((btnp(1) or br.key(3)) and 1 or (btnp(0) or br.key(4)) and -1 or 0),2)
  end
  poke(0x5f97,s.ln+1)
  -- a new effect or item: jolt + hitstop
  local rc=br[8]
  if rc then
   -- the place for the podium (summary)
   if rc[1]>2 then s.pl=rc[5]*256+rc[6] end
   local f=rc[8]|rc[7]<<8
   if f&~(s.lf or 0)>0 then s.sk=6 s.hs=2 end
   s.lf=f
  end
  s.lx+=((s.ln-1)*21-s.lx)*.2
  -- down: tap = act, hold .5 s = push
  -- the rider alongside (on/off); click z
  -- likewise (host sends 6 tap, 7 hold)
  local h=hold(s,3)
  if h==1 or br.key(6) then act(s) elseif h or br.key(7) then br.send(8,{7}) end
  -- x: tap = a bottle, hold .5 s = a bar
  h=hold(s,5)
  if h then br.send(8,{9,h-1}) end
 end,
 -- the last 100 m: the camera rushes in (a
 -- copy of the screen, scaled up to 1.5x)
 post=function(s)
  local rc,k=br[8],s.r.k
  local z=(k-s.d%k)*10
  if lk>1 and rc and rc[1]==3 and rc[3]==rc[4] and z<1 then
   memcpy(0xa000,0x6000,8192) poke(0x5f54,0xa0)
   z=84+z*44 sspr(64-z/2,80-z*.62,z,z,0,0,128,128)
   poke(0x5f54,0)
  end
 end,
 power=function(s,tw) return tw end,
 mode=function() return 1 end,
 -- countdown: on the start line
 hold=function() return br[8] and br[8][1]==2 end,
 -- start/finish gantry, item boxes, tacks
 road=function(s,d)
  local rc,k=br[8],s.r.k
  -- (boxes at 1/8, 3/8, 5/8, 7/8 of a lap)
  for b in all(split"0,.125,.375,.625,.875") do
   local z=(b*k-d%k)%k*1000
   if z<150 then
    local y,p,cx,wd=at(d,z)
    if b==0 then
     -- the gantry: roadside sprite 4
     sspr(72,32,18,18,cx-wd-2,y-p*40,wd*2+4,p*40)
     for x=cx-wd,cx+wd,max(p*6,2) do rectfill(x,y-1,x+max(p*3,1),y,TXT) end
     -- a crowd on both sides of the line
     local cw=p*32
     for m=-1,1,2 do sspr(40,8,16,8,cx+m*(wd+4+cw/2)-cw/2,y-cw/2,cw,cw/2,m>0) end
    else
     -- item boxes (sprite 23), bobbing
     local r=p*8+2
     for k=-1,1 do
      sspr(56,8,8,8,cx+k*wd*.55-r/2,y-r-(sin(t()+k/3)+1)*p*3,r,r)
     end
    end
   end
  end
  -- tacks someone dropped: spikes across
  -- their lane (metres, lane in the top
  -- bits; the host warns of those on yours)
  local tk=br[10] or {0}
  for i=2,#tk,2 do
   local l,z=tk[i+1]\64,tk[i]+(tk[i+1]&63)*256-d*1000
   if z>0 and z<60 then
    local y,p,cx,wd=at(d,z)
    -- a strip of spikes (sprite)
    sspr(64,50,16,4,cx+(l-1)*wd*.55-wd*.27,y-p*5,wd*.54,max(2,p*8))
   end
  end
  -- boost or turbo: two ghosts trail you
  if lk>1 and rc and rc[1]==3 and rc[8]&33>0 then
   pal(split"12,12,12,12,12,12,12,12,12,12,12,12,12,12,12")
   for i=12,6,-6 do spr(32,56+s.lx,92-i,2,2) end
   pal(split"1,2,3,4,5,6,7,8,9,10,11,12,13,14,15")
  end
 end,
 -- place + lap (or warm-up), countdown, pull
 -- bank, timing games, item, effects; panels
 draw=function(s)
  local rc,h,pv=br[8],br.hu
  if rc then
   local ph,l=rc[1],rc[2]
   if ph==2 then A.big(l,64,70,ACC) end
   -- race kit in one panel bottom left (tow,
   -- kit, pull and energy bars, item chip)
   -- pull bank: slipstream you gave; energy
   -- (red: cracked)
   if ph==3 then
    local e=br[16] or {0,0,0,0}
    tile(0,84,42,23) bar(86,(br[12] or {0})[1],GRN) bar(93,e[1],e[4]&1>0 and RED or YEL)
   end
   -- flat: pump timing; passing one: tube throw
   -- one action key, one prompt: pump or
   -- tube first, then the item, then BOOST
   local rp=br[13]
   s.tq=0
   if ph==3 and rp and (rp[1]<101 or rp[3]>0) then
    pv=1
    local x=64+sin(t()*.6)*28
    tile(32,44,64,20)
    rectfill(36,55,92,59,SUB2) rectfill(57,55,71,59,GRN) rectfill(62,55,66,59,ACC)
    line(x,53,x,61,TXT)
    s.tq=abs(x-64)<3 and 2 or abs(x-64)<7 and 1 or 0
   end
  end
  -- the host's text: place, lap or count-
  -- down (+ kit), effects, the action chip
  -- (not while the pump or tube asks)
  if h then
   tile(0,27,40,#split(h[1],"\n")*7+2)
   -- (4: the pump or tube prompt, 5: the
   -- kit bars' names)
   ls(h[1],2,29) ls(h[2],64,64,1) ls(h[4],36,47) ls(h[5],2,86)
   if not pv and #h[3]>0 then A.chip(sub(h[3],2),2,99,ord(h[3])-48) end
  end
  -- a text panel from the host (results,
  -- standings): '*' first = highlight
  local p=br.pn
  if p then
   tile(30,p[1],68,4+#p[2]*6)
   for i,l in ipairs(p[2]) do
    local h=ord(l)==42
    A.text(h and sub(l,2) or l,34,p[1]-3+i*6,h and ACC or TXT)
   end
  end
 end}
