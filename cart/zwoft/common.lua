-- zwoft shared (in every cart): constants,
-- data, helpers and the settings defs
Z={rs=1,tab=1,wk=0}
-- tunables: xp per level, weekly goal km, hr rest/max,
-- secs per workout minute, km->mi
ZK={xpl=500,goal=120,hr0=95,hrm=190,wm=60,mi=.621}
local routes={
 {n="PIXEL PARK LOOP",k=12.3,a=1,f=.9},
 {n="HARBOR FLATS",k=20,a=.25,f=.5},
 {n="SUMMIT STEPS",k=6.5,a=2.2,f=.35},
 {n="CRIT CIRCUIT",k=1.6,a=.6,f=2,c=1}}
-- workouts: name,"minutes,%ftp,..."
local wks={
 {"4X10 SWEETSPOT","10,55,10,90,5,50,10,90,5,50,10,90,5,50,10,90,5,50"},
 {"Z2 ENDURANCE","10,55,60,65,10,50"},
 {"RAMP TEST","5,50,2,60,2,70,2,80,2,90,2,100,2,110,2,120"}}
-- zwift power zones: grey, blue, green, yellow, orange, red
local zc={SUB2,BLU,GRN,YEL,ACC,RED}

local function ftp() return ui.get"ftp" end
local function lvl() return 1+flr(dget(16)/ZK.xpl) end
local function xpf() return (dget(16)%ZK.xpl)/ZK.xpl end
-- distance units (setting UNIT: 0 km, 1 mi)
local function dk(km) return ui.get"unit"==1 and km*ZK.mi or km end
local function du() return ui.get"unit"==1 and "MI" or "KM" end
local function dd(km) return flr(dk(km)*10)/10 ..du() end
local function zr(r)
 return r<.55 and 1 or r<.76 and 2 or r<.91 and 3 or r<1.06 and 4 or r<1.21 and 5 or 6
end
local function tm(s)
 s=flr(s)
 return flr(s/60)..":"..(s%60<10 and "0" or "")..s%60
end
local function prof(r,p)
 return .5+.2*sin(p*r.f)+.05*sin(p*r.f*3)*r.a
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
  line(x+i,y+h-1,x+i,y+h-1-e[1]*h*.9,c)
 end
end

ui.use{
 cfg={
  {"ftp","FTP",2,50,600,5,250,nil,"bolt"},
  {"kg","WEIGHT",1,40,150,1,75,nil,"user"},
  {"cm","HEIGHT CM",3,140,210,1,178,nil,"user"},
  {"bike","BIKE KG",4,5,20,1,8,nil,"gear"},
  {"diff","DIFFICULTY %",8,0,100,10,50,nil,"gear"},
  {"hud","HUD",6,0,2,1,0,{"FULL","MIN","CLEAN"},"screen"},
  {"snap","SNAPSHOT",15,0,3,1,2,{"OFF","10S","30S","60S"},"screen"},
  {"bots","COMPANIONS",10,0,1,1,1,{"OFF","ON"},"user"},
  {"ifx","ITEM FX",0,0,1,1,1,{"OFF","ON"},"bolt"},
  {"fair","CRIT FAIR",12,0,1,1,0,{"ARCADE","REAL"},"bolt"},
  {"blv","BOT LEVEL",17,0,2,1,1,{"EASY","NORMAL","HARD"},"user"},
  {"jer","JERSEY",9,0,6,1,0,{"ORANGE","BLUE","RED","GREEN","YELLOW","PINK","WHITE"},"user"},
  {"unit","UNIT",5,0,1,1,0,{"KM","MI"},"ruler"},
  {"mode","TRAINER",11,0,1,1,0,{"ERG","SIM"},"gear"},
  {"autop","AUTOPAUSE",13,0,1,1,1,{"OFF","ON"},"pause"},
  {"music","SOUND",14,0,1,1,1,{"OFF","ON"},"note"}}}
