-- molecules: atoms combined
function M.tile(x,y,w,h) A.box(x,y,w,h,CARD) end
function M.card(x,y,w,h,f)
 A.box(x,y,w,h,f and SEL or CARD)
 if f then rectfill(x,y+2,x+1,y+h-3,ACC) end
end
function M.button(s,x,y,w,h,f,i)
 local c=f and ONACC or SUB2
 if f and btn(5) then y+=1 end
 A.box(x,y,w,h,f and ACC or SEL)
 A.text(s,x+w/2+(i and 5 or 0),y+flr((h-5)/2),c,1)
 if i then A.icon(i,x+w/2-#s*2-4,y+flr((h-8)/2),f and ONACC or SUB) end
end
-- list row: card + icon + label + value
function M.row(x,y,w,h,f,i,l,v,vc,lc)
 M.card(x,y,w,h,f)
 local ty=y+flr((h-5)/2+.5)
 if i then A.icon(i,x+3,y+flr((h-8)/2),f and ACC or SUB) end
 A.text(l,x+(i and 14 or 5),ty,lc)
 if v then A.text(v,x+w-4,ty,vc or SUB2,2) end
end
-- label over value
function M.stat(l,v,x,y,w,h)
 M.card(x,y,w,h)
 A.text(l,x+5,y+4,SUB)
 A.text(v,x+5,y+12)
end
function M.tab(l,i,x,on)
 local c=on and ACC or SUB
 if on then rectfill(x+8,110,x+23,111,ACC) end
 A.icon(i,x+12,113,c)
 A.text(l,x+16,122,c,1)
end
