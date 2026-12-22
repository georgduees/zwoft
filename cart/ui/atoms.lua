-- atoms: smallest drawable parts
-- sprite sheet slots: 1-12 icons (drawn
-- in colour 7, recoloured by pal),
-- 13 = rounded corner base shape
-- icon names -> sprite (gaps: no icon)
for i,n in ipairs(split"gear,heart,bolt,home,chart,cal,user,,back,check,pin,,,,,note,screen,pause,sun,ruler") do ui.ico[n]=i end
sset(105,0,7) sset(104,1,7) sset(105,1,7)

-- rounded box: 2 rects + 4 mirrored
-- corner sprites
function A.box(x,y,w,h,c)
 rectfill(x+2,y,x+w-3,y+h-1,c)
 rectfill(x,y+2,x+w-1,y+h-3,c)
 pal(7,c)
 for i=0,3 do
  sspr(104,0,2,2,x+i%2*(w-2),y+flr(i/2)*(h-2),2,2,i%2==1,i>1)
 end
 pal(7,7)
end
function A.icon(n,x,y,c,sc)
 pal(7,c or TXT)
 n=ui.ico[n] or n
 if sc then
  -- scaled around the icon centre
  local z=flr(8*sc)
  sspr(n%16*8,n\16*8,8,8,x+4-z/2,y+4-z/2,z,z)
 else
  spr(n,x,y)
 end
 pal(7,7)
end
-- al: 0 left, 1 center, 2 right
function A.text(s,x,y,c,al)
 s=""..s
 local w=#s*4-1
 if al==1 then x-=w/2 elseif al==2 then x-=w end
 print(s,flr(x),y,c or TXT)
end
-- 2x text: print into the top rows, scale them with sspr from the
-- screen, then restore those rows (screen is the sspr source via 0x5f54)
function A.big(s,x,y,c)
 s=""..s
 local w=#s*4-1
 memcpy(0x4300,0x6000,448)
 rectfill(0,0,w,5,0)
 print(s,0,0,c)
 poke(0x5f54,0x60)
 palt(0,true)
 sspr(0,0,w,5,x-w,y,w*2,10)
 palt()
 poke(0x5f54,0)
 memcpy(0x6000,0x4300,448)
end
function A.bar(x,y,w,p,c)
 A.box(x,y,w,3,SEL)
 if p>0 then A.box(x,y,max(3,flr(w*min(p,1))),3,c or ACC) end
end
function A.chip(s,x,y,c)
 A.box(x,y,#s*4+3,7,c)
 A.text(s,x+2,y+1,DARK)
end
-- translucent light panel: lightens whatever is behind it
local lt=split"5,13,13,6,15,6,7,7,14,15,7,7,7,7,15,7"
-- remap the pixels behind a rect: draw palette + sspr from the screen
local function remap(x,y,w,h,m)
 for i=0,15 do pal(i,m[i+1]) end
 palt(0,false)
 poke(0x5f54,0x60)
 sspr(x,y,w,h,x,y)
 poke(0x5f54,0)
 palt()
 for i=0,15 do pal(i,i) end
end
function A.glass(x,y,w,h) remap(x,y,w,h,lt) end
-- translucent dark panel (darkens what is behind it)
local dk=split"0,0,1,1,2,1,5,5,2,4,9,3,1,1,2,5"
function A.shade(x,y,w,h) remap(x,y,w,h,dk) end
function A.dot(x,y,r,c,ring)
 circfill(x,y,r,c)
 if ring then circ(x,y,r,ring) end
end
