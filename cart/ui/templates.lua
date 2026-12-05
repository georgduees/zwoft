-- templates: page layouts
function T.screen(t,back,hint)
 O.header(t,back)
 if hint then A.text(hint,64,121,SUB,1) end
end
function T.tabs(name,tag,p,items,sel)
 O.topbar(name,tag,p)
 O.tabbar(items,sel)
end
-- dimmed backdrop + centred panel
function T.dialog(x,y,w,h,t)
 fillp(0b1010111110101111.1)
 rectfill(0,0,127,127,BG)
 fillp()
 A.box(x,y,w,h,CARD)
 A.text(t,x+w/2,y+5,TXT,1)
end
