-- ui framework core (atomic design)
-- layers: a atoms, m molecules,
-- o organisms, t templates, p pages
-- plugins extend layers with ui.use{}
ui={a={},m={},o={},t={},p={},ico={},
 cfg={},cd={},stack={},hk={},
 -- fi: fade-in steps left, ld: pending cart load {file,param,step}
 fi=16,
 -- 1 dark (demake look: deep navy, navy
 -- cards, blue select, orange accent,
 -- dark grey for road and chip text)
 themes={
  {129,1,5,3,141,140,6,7,8,137,135,139,12,13,7,15},
  {6,7,129,3,4,15,5,129,8,137,135,139,12,134,7,15}}}
A,M,O,T=ui.a,ui.m,ui.o,ui.t

-- colour roles: the only colours the
-- ui code uses. themes map role->colour
-- (0-15 std, 128-143 secret palette)
BG=0 CARD=1 DARK=2 GRASS=3 HILL=4 SEL=5
SUB2=6 TXT=7 RED=8 ACC=9 YEL=10
GRN=11 BLU=12 SUB=13 ONACC=14 SKIN=15

-- ## plugins ##
function ui.use(p)
 for l in all(split"a,m,o,t,p,ico") do
  for k,v in pairs(p[l] or {}) do ui[l][k]=v end
 end
 for d in all(p.cfg or {}) do
  ui.cd[d[1]]=d add(ui.cfg,d)
 end
end

-- ## events (host <-> ui) ##
function ui.on(e,f)
 ui.hk[e]=ui.hk[e] or {}
 add(ui.hk[e],f)
end
function ui.emit(e,...)
 for f in all(ui.hk[e]) do f(...) end
end

-- ## settings store ##
-- def: key,name,slot,lo,hi,step,def,labels,icon
function ui.get(k)
 local d=ui.cd[k]
 if dget(40+d[3])==0 then return d[7] end
 return dget(d[3])
end
function ui.set(k,v)
 local d=ui.cd[k]
 dset(d[3],v) dset(40+d[3],1)
 ui.emit("cfg",k,v)
end
function ui.lbl(k)
 local d=ui.cd[k]
 local v=ui.get(k)
 return d[8] and d[8][v+1] or v
end

-- ## theme ##
function ui.skin(i)
 local t=ui.themes[i or ui.get"theme"+1]
 for k=1,16 do pal(k-1,t[k],1) end
end

-- ## router (page stack) ##
-- page: {init(s,a),update(s),draw(s),
--  modal=draw over page below,
--  dark=force dark theme,raw=own bg,
--  fps=60 to redraw every frame, default 30}
function ui.open(n,a)
 local s={p=ui.p[n],n=n}
 ui.sl=24
 add(ui.stack,s)
 ui.dirty=true
 if s.p.init then s.p.init(s,a) end
 ui.emit("open",n)
end
function ui.go(n,a)
 ui.stack={}
 ui.open(n,a)
end
function ui.back()
 if #ui.stack>1 then deli(ui.stack) ui.sl=-24 end
end
function ui.active() return #ui.stack>0 end
-- fade out, then load another cart
function ui.load(c,p) ui.ld={c,p,0} end
-- returns true while ui owns input
function ui.update()
 -- enter/p is the carts' own pause, not
 -- pico-8's menu
 poke(0x5f30,1)
 ui.fr=(ui.fr or 0)+1
 local l=ui.ld
 if l then
  if l[3]>16 then load(l[1],nil,l[2]) end
  return true
 end
 local s=ui.stack[#ui.stack]
 if s then s.p.update(s) end
 return s!=nil
end
function ui.draw()
 local n=#ui.stack
 if n==0 then return end
 -- render tiers: skipped frames keep the screen as is
 local l=ui.ld
 if l then l[3]+=1 else ui.fi=max(ui.fi-1,0) end
 local f=l and l[3] or ui.fi
 -- a new page slides in (snes menus): every
 -- frame until it sits
 local sl=ui.sl or 0
 ui.sl=abs(sl)<1 and 0 or sl*.6
 if f==0 and sl==0 and not ui.dirty and ui.fr%(ui.stack[n].p.fps==60 and 1 or 2)!=0 then return end
 ui.dirty=false
 ui.skin(ui.stack[n].p.dark and 1)
 local i=n
 while i>1 and ui.stack[i].p.modal do i-=1 end
 for j=i,n do
  local s=ui.stack[j]
  if not s.p.modal and not s.p.raw then
   rectfill(0,0,127,127,BG)
  end
  if j==n and not s.p.raw then camera(-sl\1) end
  s.p.draw(s)
  camera()
 end
 clip() fillp()
 -- dithered fade to BG (level f of 16)
 if f>0 then
  -- the 4x4 bayer patterns, level 1-17
  fillp(split"32767,32735,24543,24415,23391,23390,23134,23130,6746,6730,2634,2570,522,520,8,0,0"[f]+.5)
  rectfill(0,0,127,127,BG)
  fillp()
 end
end

-- ## list menu helper ##
function ui.menu(n) return {n=n,s=1} end
function ui.nav(m)
 if btnp(2) then m.s=(m.s-2)%m.n+1 end
 if btnp(3) then m.s=m.s%m.n+1 end
end
