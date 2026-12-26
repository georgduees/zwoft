-- zwoft shared (in every cart): constants,
-- data, helpers and the settings defs
Z={rs=1,tab=1,wk=0}
-- tunables: xp per level, weekly goal km, hr rest/max,
-- secs per workout minute, km->mi
ZK={xpl=500,goal=120,hrm=190,wm=60,mi=.621}
-- routes (server/tracks.mjs): name, km,
-- hilliness, waviness, rise over the route
-- (climbs, stages), raced (in the race
-- cart), roadside every 10 m as letters
-- (a tree, b house, c rock, g bush, h flowers,
-- i fence: sprites from pzwift)
local routes,rd={},split"PIXEL PARK LOOP,12.3,1,.9,0,0,aaghabg,HARBOR FLATS,20,.25,.5,0,0,bibgihb,SUMMIT STEPS,6.5,2.2,.35,0,0,cacgach,CRIT CIRCUIT,1.6,.6,2,0,1,aghiagi,LAKESIDE LOOP,1.2,.2,1,0,1,bihbgib,FOREST RING,1.3,.56,2,0,1,agaahag,QUARRY HILL,1.1,1,1,0,1,ccgcacg,CANAL RING,1.3,.2,2,0,1,bibhbig,AIRFIELD LOOP,1.4,.3,1,0,1,gihgihg,BEACH ROAD,.9,.4,1,0,1,hghbhgh,VINEYARD LANES,1.3,.35,2,0,1,iaiaiha,RIVER BEND,1.2,.25,3,0,1,ahgahbg,PARK HILLS,.8,.7,1,0,1,ahbaghi,MILL ROAD,1.25,.45,2,0,1,bacbagc,CASTLE CLIMB,1,.9,1,0,1,cacbcai,COAST STAGE,3,.25,1.5,.3,1,hghbhgh,DIKE CLIMB,1.2,.5,.5,2,1,gigigig,VALLEY STAGE,3,.4,1.5,.5,1,agahgag,PINE CLIMB,1.5,.6,.5,2.8,1,aaacaaa,MOUNTAIN STAGE,3,.55,1.5,.9,1,cacgcac,SKY SUMMIT,1.5,.75,.5,3.1,1,ccacccg"
for i=1,#rd,7 do add(routes,{n=rd[i],k=rd[i+1],a=rd[i+2],f=rd[i+3],u=rd[i+4],c=rd[i+5]>0,s=rd[i+6]}) end
-- workouts: name,"minutes,%ftp,..."
local wks={
 {"4X10 SWEETSPOT","10,55,10,90,5,50,10,90,5,50,10,90,5,50,10,90,5,50"},
 {"Z2 ENDURANCE","10,55,60,65,10,50"},
 {"RAMP TEST","5,50,1,60,1,66,1,72,1,78,1,84,1,90,1,96,1,102,1,108,1,114,1,120,1,126,1,132,1,138,1,144,1,150,1,156,1,162,1,168,1,174,1,180"}}
-- zwift power zones: grey, blue, green, yellow, orange, red
local zc={SUB2,BLU,GRN,YEL,ACC,RED}

local function ftp() return ui.get"ftp" end
local function lvl() return 1+flr(dget(16)/ZK.xpl) end
local function xpf() return (dget(16)%ZK.xpl)/ZK.xpl end
-- distance units (setting UNIT: 0 km, 1 mi)
local function dk(km) return ui.get"unit"==1 and km*ZK.mi or km end
local function du() return ui.get"unit"==1 and "MI" or "KM" end
local function dd(km) return flr(dk(km)*10+.5)/10 ..du() end
-- km/10 ridden this week (slot 21): a new week
-- (monday, local date) starts at 0. slot 20: the
-- week it belongs to
local function week()
 local y,m=stat(90)-2000,stat(91)
 if m<3 then y-=1 m+=12 end
 local w=(y*365+y\4+(m*153-457)\5+stat(92)+1)\7
 if w!=dget(20) then dset(20,w) dset(21,0) end
 return dget(21)
end
local function zr(r)
 return r<.55 and 1 or r<.76 and 2 or r<.91 and 3 or r<1.06 and 4 or r<1.21 and 5 or 6
end
local function tm(s)
 s=flr(s)
 return flr(s/60)..":"..(s%60<10 and "0" or "")..s%60
end
local function prof(r,p)
 return .5+.2*sin(p*r.f)+.05*sin(p*r.f*3)*r.a+p*r.u
end
-- gradient colour
local function gc(g)
 g=abs(g)
 return g<3 and GRN or g<6 and YEL or g<9 and ACC or RED
end
-- profile columns are computed once per route and width
local function chart(r,x,y,w,h,pos)
 local k="c"..w
 if not r[k] then
  local t={}
  for i=0,w-1 do
   local p=i/(w-1)
   local v=prof(r,p)
   t[i]={v,gc((prof(r,min(p+.01,1))-v)*300*r.a)}
  end
  r[k]=t
 end
 for i=0,w-1 do
  local e=r[k][i]
  local c=e[2]
  if pos then c=i/(w-1)<pos and BLU or SEL end
  local t=y+h-1-e[1]/(1+r.u)*h*.9
  line(x+i,y+h-1,x+i,t,c)
  -- a bright rim on top, like ground
  if not pos then pset(x+i,t,TXT) end
 end
end

-- settings: key,name,save slot,lo,hi,step,
-- default,labels (| between, none: empty),
-- icon; one string, one def per ';'
local cf={}
for l in all(split("ftp,FTP,2,50,600,5,250,,bolt,PROFILE;kg,WEIGHT,1,40,150,1,75,,user,PROFILE;cm,HEIGHT CM,3,140,210,1,178,,user,PROFILE;bike,BIKE KG,4,5,20,1,8,,gear,PROFILE;jer,JERSEY,9,0,6,1,0,ORANGE|BLUE|RED|GREEN|YELLOW|PINK|WHITE,user,PROFILE;unit,UNIT,5,0,1,1,0,KM|MI,ruler,PROFILE;mode,TRAINER,11,0,1,1,0,ERG|SIM,gear,RIDE;diff,DIFFICULTY %,8,0,100,10,50,,gear,RIDE;autop,AUTOPAUSE,13,0,1,1,1,OFF|ON,pause,RIDE;bots,COMPANIONS,10,0,1,1,1,OFF|ON,user,RIDE;blv,BOT LEVEL,17,0,2,1,1,EASY|NORMAL|HARD,user,RIDE;fair,CRIT FAIR,12,0,1,1,0,ARCADE|REAL,bolt,RIDE;ifx,ITEM FX,0,0,1,1,1,OFF|ON,bolt,RIDE;hud,HUD,6,0,2,1,0,FULL|MIN|CLEAN,screen,DISPLAY;light,LIGHT,18,0,5,1,0,AUTO|NOON|GOLDEN|DUSK|CLOUDY|NIGHT,sun,DISPLAY;look,LOOK,19,0,1,1,1,REAL|ARCADE,screen,DISPLAY;snap,SNAPSHOT,15,0,3,1,2,OFF|10S|30S|60S,screen,DISPLAY;music,SOUND,14,0,1,1,1,OFF|ON,note,DISPLAY",";")) do
 local d=split(l)
 d[8]=d[8]!="" and split(d[8],"|") or nil
 add(cf,d)
end
ui.use{cfg=cf}
