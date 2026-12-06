-- gpio bridge v1 (docs/gpio.md): live
-- sensors from the host, ride state to
-- the host, mailbox messages both ways.
-- twin of src/bridge/mailbox.ts
-- br.dev[kind+1]={state,name}: kind 0
-- trainer,1 power,2 cadence,3 hr,4-5 click;
-- state 0 none,1 connecting,2 ok,3 error
br={dev={{0},{0},{0},{0},{0},{0}},tt=0,inp={},nm={},lob={}}
local g=0x5f80

function br.init(id)
 poke(g+2,id)
 -- resync after load(): the host's
 -- current frame counts as seen + acked
 br.ls=peek(g+96) poke(g+65,br.ls)
 br.q={} br.pt={}
 br.send(1,{id})
 br.ride(0,0,0,0)
end
-- host present?
function br.on() return peek(g)>0 end
-- host flag bits: 1 trainer,2 power
-- meter,4 cadence,8 hr,16 mock,64 click
function br.has(b) return peek(g+3)&b>0 end
-- measured power available?
function br.real() return br.has(3) end
function br.pw() return peek2(g+4) end
function br.cad() return peek(g+6) end
function br.hr() return peek(g+7) end
-- ride state: grade %, mode (0 off,
-- 1 sim,2 erg), erg watts, scene (0 menu,
-- 1 riding,2 paused,3 summary)
-- ge: virtual gear 1-24 (nil = off)
-- pw: watts the rider rides with
function br.ride(gr,m,w,sc,ge,pw)
 poke2(g+16,mid(gr,-300,300)*100)
 poke(g+18,m) poke2(g+19,w) poke(g+21,sc) poke(g+22,ge or 0)
 poke2(g+24,pw or 0)
end
-- physics speed from the host, km/h
function br.spd() return %(g+10)/100
end
-- screenshot request: br.send(4)
-- queue a message (payload <=28 bytes)
function br.send(t,b) add(br.q,{t,b or {}}) end
-- call once per frame
function br.update()
 br.tt=max(br.tt-1,0)
 -- controller events live for one frame
 br.inp={}
 local s=peek(g+96)
 if s>0 and s!=br.ls then
  br.ls=s
  local t=peek(g+98)
  for i=0,min(peek(g+99),28)-1 do add(br.pt,peek(g+100+i)) end
  poke(g+65,s)
  if t<128 then br.msg(t,br.pt) br.pt={} end
 end
 local m,q=peek(g+64),br.q[1]
 if q and (m==0 or peek(g+97)==m) then
  deli(br.q,1)
  poke(g+66,q[1]) poke(g+67,#q[2])
  for i,v in ipairs(q[2]) do poke(g+67+i,v) end
  poke(g+64,m%255+1)
 end
end
local function txt(b,i,j)
 local s=""
 for k=i,j or #b do s..=chr(b[k]) end
 return s
end
-- host messages: 1 hello (b[2]=1: first
-- boot of this visit -> br.first), 2 device (kinds 4-5 =
-- click pods), 3 toast, 4 controller
-- event (1/2 shift up/down, 3/4 lane
-- right/left, 5 y, 6 z), 5 room
-- {status 0 off,1 connecting,2 in,3 error,
-- 4 invite -> br.inv; route, id, code},
-- 6 lobby {route,riders,code}, 7 rider name,
-- 8 crit {phase,left,lap,laps,place,field,
-- item,fx}, 9 result (the host shows it as a panel),
-- 10 tacks, 11 events, 12 pull {bank %,towing},
-- 13 repair {flat % (255 none),tubes,can throw},
-- 14 panel {top y,lines; '*' first = highlight}
function br.msg(t,b)
 if t==1 then br.first=b[2]==1
 elseif t==2 then br.dev[b[1]+1]={b[2],txt(b,3)}
 elseif t==3 then br.toast=txt(b,1) br.tt=120
 elseif t==4 then add(br.inp,b[1])
 elseif t==5 then
  if b[1]==4 then br.inv=txt(b,4) else br.net={b[1],b[2],txt(b,4)} end
 elseif t==6 then
  br.lob={}
  for i=0,b[1]-1 do
   local k=2+i*8
   add(br.lob,{b[k],b[k+1],txt(b,k+2,k+7)})
  end
 elseif t==7 then br.nm[b[1]]=sub(txt(b,3),1,7)
 elseif t==8 then br.race=b
 elseif t==10 then br.tk=b
 elseif t==12 then br.pl=b
 elseif t==13 then br.rp=b
 elseif t==14 then br.pn=#b>0 and {b[1],split(txt(b,2),"\n",false)} or nil
 elseif t==11 then
  -- events: route, minutes, code, name
  br.ev={}
  for i=0,b[1]-1 do
   local k=2+i*24
   add(br.ev,{b[k],b[k+1],txt(b,k+2,k+7),txt(b,k+8,k+23)})
  end
 end
end
-- nearest other riders (group ride):
-- id, jersey, r = metres ahead (- behind),
-- w = w/kg, c = cadence, p = paused
function br.riders()
 local l={}
 for i=0,5 do
  local a=g+28+i*6
  local f=peek(a+5)
  if peek(a)>0 then add(l,{id=peek(a),j=peek(a+1),r=%(a+2)/10,w=peek(a+4)/10,c=(f&127)*2,p=f>127}) end
 end
 return l
end
-- true if controller event e arrived this frame
function br.key(e) return count(br.inp,e)>0 end
-- toast banner, call at the end of _draw
function br.draw()
 if br.tt>0 then
  rectfill(0,0,127,8,1)
  print(br.toast,64-#br.toast*2,2,7)
 end
end
